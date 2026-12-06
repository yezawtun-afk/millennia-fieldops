import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../context/AuthContext";
import { useSync } from "../context/SyncContext";
import { useI18n } from "../i18n";
import { Banner, Button, Card, ChipGroup, Field, Input, SectionTitle } from "../components/ui";
import { SpeciesPicker } from "../components/SpeciesPicker";
import { SpeciesStatusPill } from "../components/SpeciesStatusPill";
import { AIAnalyzingPulse } from "../components/AIAnalyzingPulse";
import { AiSuggestionSheet } from "../components/AiSuggestionSheet";
import {
  analyzePhoto as analyzeRecordPhoto,
  hasAnyAiSuggestion,
  unclearPhotoMessage,
  type AiSuggestion,
} from "../lib/ai";
import { radius, spacing, tapSlop, type ThemeScale } from "../theme";
import { useTheme, useThemedStyles } from "../lib/useTheme";
import {
  enqueueRecord,
  getLastObservation,
  getOutbox,
  markPending,
  rememberObservation,
  saveDraft,
} from "../lib/sqlite";
import { fetchZones } from "../lib/api";
import { useOnlineStatus } from "../lib/network";
import {
  GPS_ACCURACY_LIMIT_M,
  getCurrentCoordinates,
  isGpsAccuracyGood,
  type Coordinates,
} from "../lib/location";
import {
  defaultUnitFor,
  getReadingDefinition,
  validateReading,
} from "../lib/measurements";
import {
  captureFromCamera,
  deletePhoto,
  pickFromLibrary,
  type CapturedPhoto,
} from "../lib/photos";
import { findZoneForPoint } from "../lib/zones";
import {
  error as errorHaptic,
  success as successHaptic,
  tap as tapHaptic,
  warning as warningHaptic,
} from "../lib/haptics";
import { formatBytes, holdPhotos } from "../lib/storage";
import { GROWTH_STAGES, HAZARD_TYPES, HEALTH_CONDITIONS, READING_TYPES } from "../lib/format";
import type { HazardSeverity, OutboxRecord, RecordType, Zone } from "../lib/types";
import { showRecords } from "../navigation/records";
import type { TabScreenProps } from "../navigation/types";

type Props = TabScreenProps<"New">;

const TYPE_OPTIONS: { label: string; value: RecordType }[] = [
  { label: "Flora", value: "flora" },
  { label: "Soil & Water", value: "soil_water" },
  { label: "Hazard", value: "hazard" },
];

const SEVERITIES: { label: string; value: HazardSeverity }[] = [
  { label: "Low", value: "low" },
  { label: "Medium", value: "medium" },
  { label: "Critical", value: "critical" },
];

const NO_ZONE = "No zone";

// Which field a validation message belongs to. The order is the order the
// fields appear in, so "the first problem" is the one nearest the top.
type FieldKey =
  | "title"
  | "species"
  | "hazardType"
  | "severity"
  | "readingType"
  | "readingValue"
  | "gps";

const FIELD_ORDER: FieldKey[] = [
  "title",
  "species",
  "hazardType",
  "severity",
  "readingType",
  "readingValue",
  "gps",
];

// What "repeat last" copies: a submitted record without its local queue id.
type Observation = Omit<OutboxRecord, "localId">;

export function NewRecordScreen({ navigation, route }: Props) {
  const { profile, session } = useAuth();
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { syncNow } = useSync();
  const online = useOnlineStatus();
  // The session survives restarts on the phone, so it is available offline even
  // when the profile row could not be fetched (the cached profile covers that).
  const userId = session?.user.id ?? profile?.id ?? null;
  const [type, setType] = useState<RecordType>(route.params?.type ?? "flora");
  const [zones, setZones] = useState<Zone[]>([]);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const [coords, setCoords] = useState<Coordinates | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [speciesPickerOpen, setSpeciesPickerOpen] = useState(false);

  // The form holds photos that belong to no record yet. Tell the storage
  // cleaner they are spoken for, so "clear leftover photos" cannot take one
  // out from under the worker.
  useEffect(() => {
    holdPhotos("new-record", photos);
    return () => holdPhotos("new-record", []);
  }, [photos]);

  // AI photo assist
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<AiSuggestion | null>(null);
  const [aiPhotoUri, setAiPhotoUri] = useState<string | null>(null);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const aiRequestRef = useRef(0);
  const scrollRef = useRef<ScrollViewInstance | null>(null);

  // Flora fields
  const [species, setSpecies] = useState("");
  const [growthStage, setGrowthStage] = useState<string | null>(null);
  const [healthCondition, setHealthCondition] = useState<string | null>(null);
  const [estimatedCount, setEstimatedCount] = useState("");

  // Hazard fields
  const [hazardType, setHazardType] = useState<string | null>(null);
  const [severity, setSeverity] = useState<HazardSeverity | null>(null);

  // Soil / water fields
  const [readingType, setReadingType] = useState<string | null>(null);
  const [readingValue, setReadingValue] = useState("");
  const [readingUnit, setReadingUnit] = useState("");

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    kind: "info" | "success" | "error" | "warning";
    text: string;
  } | null>(null);
  // Problems found on the last save attempt, each pinned to its own field.
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  // Where each field sits, so a failed save can scroll to the first one. A save
  // press happens at the bottom of a long form; the field it complains about is
  // usually off-screen, and a message nobody scrolls back to is a silent failure.
  const fieldRefs = useRef<
    Partial<Record<FieldKey, React.ComponentRef<typeof View> | null>>
  >({});
  const scrollY = useRef(0);
  // Set when the form is editing an unfinished draft (opened from My records).
  const [draftId, setDraftId] = useState<string | null>(null);
  // Set when the form was opened from a rejection. The comment is what the last
  // supervisor asked for, and it stays at the top of the form until save.
  const [sentBack, setSentBack] = useState<{ comment: string | null } | null>(null);
  // Kept so a draft remembers when the observation was actually made.
  const [observedDate, setObservedDate] = useState(() => new Date().toISOString());
  // The last record submitted from this phone, for "Repeat last observation".
  const [lastObservation, setLastObservation] = useState<Observation | null>(null);

  const draftParam = route.params?.draftId;
  const prefillParam = route.params?.prefill;

  // Invalidate an in-flight AI request and drop any suggestion on screen.
  function clearAi() {
    aiRequestRef.current += 1;
    setAiBusy(false);
    setAiSuggestion(null);
    setAiPhotoUri(null);
    setAiSheetOpen(false);
  }

  useEffect(() => {
    if (!route.params?.draftId && route.params?.type) setType(route.params.type);
  }, [route.params?.type, route.params?.draftId]);

  // A rejected report comes back through "Resubmit": the answers travel, the
  // photos do not (a retake is usually the whole point), and the supervisor's
  // comment rides along so the worker can see what to fix while shooting.
  useEffect(() => {
    if (!prefillParam) return;

    const apply = () => {
      clearAi();
      setType(prefillParam.type);
      setTitle(prefillParam.title ?? "");
      setNotes(prefillParam.notes ?? "");
      setPhotos([]);
      setPhotoNote(null);
      setCoords(
        prefillParam.latitude !== null &&
          prefillParam.latitude !== undefined &&
          prefillParam.longitude !== null &&
          prefillParam.longitude !== undefined
          ? {
              latitude: prefillParam.latitude,
              longitude: prefillParam.longitude,
              accuracy: null,
            }
          : null
      );
      setSpecies(prefillParam.speciesName ?? "");
      setGrowthStage(prefillParam.growthStage ?? null);
      setHealthCondition(prefillParam.healthCondition ?? null);
      setEstimatedCount(
        prefillParam.estimatedCount === null || prefillParam.estimatedCount === undefined
          ? ""
          : String(prefillParam.estimatedCount)
      );
      setHazardType(prefillParam.hazardType ?? null);
      setSeverity(prefillParam.severity ?? null);
      setReadingType(prefillParam.readingType ?? null);
      setReadingValue(
        prefillParam.readingValue === null || prefillParam.readingValue === undefined
          ? ""
          : String(prefillParam.readingValue)
      );
      setReadingUnit(prefillParam.readingUnit ?? defaultUnitFor(prefillParam.readingType ?? null));
      setZoneId(prefillParam.zoneId ?? null);
      setDraftId(null);
      setErrors({});
      setObservedDate(new Date().toISOString());
      setSentBack({ comment: prefillParam.feedback?.trim() || null });
      // Clear the parameter so coming back to the tab starts a blank record.
      navigation.setParams({ prefill: undefined });
    };

    // The New tab keeps whatever was half-typed when the worker wandered off to
    // check alerts. Starting a resubmit would silently replace that work, so ask
    // first when the form is not empty.
    const hasWork =
      title.trim().length > 0 ||
      notes.trim().length > 0 ||
      photos.length > 0 ||
      coords !== null ||
      species.trim().length > 0 ||
      estimatedCount.trim().length > 0 ||
      readingValue.trim().length > 0 ||
      growthStage !== null ||
      healthCondition !== null ||
      hazardType !== null ||
      severity !== null ||
      readingType !== null;

    if (!hasWork) {
      apply();
      return;
    }

    Alert.alert(
      t("Replace the unfinished record?"),
      t("The rejected report will replace what is on the form now."),
      [
        {
          text: t("Cancel"),
          style: "cancel",
          onPress: () => navigation.setParams({ prefill: undefined }),
        },
        { text: t("Replace"), style: "destructive", onPress: apply },
      ]
    );
  }, [prefillParam, navigation, t]);

  // Open a draft chosen in "My records" and fill the form with what was saved.
  useEffect(() => {
    let active = true;
    if (!draftParam) return;
    (async () => {
      const row = await getOutbox(draftParam).catch(() => null);
      if (!active || !row) return;
      clearAi();
      const p = row.payload;

      setType(p.type);
      setTitle(p.title);
      setNotes(p.notes ?? "");
      setPhotos(p.photos);
      setCoords(
        p.latitude !== null && p.longitude !== null
          ? {
              latitude: p.latitude,
              longitude: p.longitude,
              accuracy: p.gps_accuracy ?? null,
            }
          : null
      );
      setSpecies(p.species_name ?? "");
      setGrowthStage(p.growth_stage);
      setHealthCondition(p.health_condition);
      setEstimatedCount(p.estimated_count === null ? "" : String(p.estimated_count));
      setHazardType(p.hazard_type);
      setSeverity(p.severity);
      setReadingType(p.reading_type);
      setReadingValue(p.reading_value === null ? "" : String(p.reading_value));
      setReadingUnit(p.reading_unit ?? defaultUnitFor(p.reading_type));
      setZoneId(p.zone_id);
      setObservedDate(p.observed_date);
      setDraftId(row.localId);
      setErrors({});
      setMessage({
        kind: "info",
        text: t("Draft loaded - finish the details, then tap Save record."),
      });
      // Clear the parameter so re-opening the tab starts a blank record.
      navigation.setParams({ draftId: undefined });
    })();

    return () => {
      active = false;
    };
  }, [draftParam, navigation, t]);

  // Load zones when the screen gains focus (works from cache-free start too).
  useFocusEffect(
    useCallback(() => {
      fetchZones()
        .then(setZones)
        .catch(() => setZones([]));
      // Local storage: available offline, which is when a repeat is most useful.
      getLastObservation()
        .then(setLastObservation)
        .catch(() => setLastObservation(null));
    }, [])
  );

  function reset() {
    clearAi();
    setTitle("");
    setNotes("");
    setPhotos([]);
    setPhotoNote(null);
    setCoords(null);
    setSpeciesPickerOpen(false);
    setSpecies("");
    setGrowthStage(null);
    setHealthCondition(null);
    setEstimatedCount("");
    setHazardType(null);
    setSeverity(null);
    setReadingType(null);
    setReadingValue("");
    setReadingUnit("");
    setZoneId(null);
    setDraftId(null);
    setSentBack(null);
    setErrors({});
    setObservedDate(new Date().toISOString());
  }

  async function addPhoto(source: "camera" | "library") {
    const captured: CapturedPhoto | null =
      source === "camera" ? await captureFromCamera() : await pickFromLibrary();
    if (!captured) return;

    tapHaptic();
    clearAi();
    setPhotos((prev) => [...prev, captured.uri]);
    setPhotoNote(
      captured.originalBytes > 0
        ? t("Photo compressed: {from} → {to}", {
            from: formatBytes(captured.originalBytes),
            to: formatBytes(captured.bytes),
          })
        : t("Photo compressed for upload ({size})", { size: formatBytes(captured.bytes) })
    );
  }

  // Removing a photo from the form should also remove the copy on the phone;
  // otherwise every discarded shot stays in the app folder for good.
  function removePhoto(uri: string) {
    clearAi();
    setPhotos((prev) => prev.filter((item) => item !== uri));
    void deletePhoto(uri);
  }

  async function captureGps() {
    setGpsBusy(true);
    setMessage(null);
    const result = await getCurrentCoordinates();
    setGpsBusy(false);
    if (!result) {
      Alert.alert(
        t("Location unavailable"),
        t("Allow location access to record GPS coordinates.")
      );
      return;
    }
    setCoords(result);
    // The Location card prints the accuracy (and its quality) in place, so a
    // weak fix is not repeated as a banner at the top of the form.
    clearError("gps");

    // A fix inside a circle fills the zone for you. Outside every circle the
    // field goes back to No zone: a zone carried over from an earlier record
    // would otherwise attach a spot that is nowhere near it.
    const match = findZoneForPoint(zones, result);
    if (match?.inside) {
      setZoneId(match.zone.id);
      setMessage({ kind: "info", text: t("Zone set to {zone}.", { zone: match.zone.name }) });
    } else {
      setZoneId(null);
      setMessage({ kind: "info", text: t("Outside every zone - left as No zone.") });
    }
  }

  function chooseReadingType(next: string) {
    if (next === readingType) return;
    setReadingType(next);
    setReadingUnit(defaultUnitFor(next));
    setReadingValue("");
    clearError("readingType");
  }

  async function runPhotoAnalysis() {
    // Soil and water records have no AI assist: the reading must come from the
    // instrument, not from a guess about the photo.
    if (type === "soil_water") return;

    const photo = photos[0];
    if (!photo) {
      setMessage({ kind: "warning", text: t("Add a photo first.") });
      return;
    }
    if (!online) {
      setMessage({
        kind: "warning",
        text: t("AI needs a connection. Fill the form manually or save a draft."),
      });
      return;
    }

    const requestId = aiRequestRef.current + 1;
    aiRequestRef.current = requestId;
    setAiBusy(true);
    setAiPhotoUri(photo);
    setAiSuggestion(null);
    setMessage(null);

    const result = await analyzeRecordPhoto(photo, type);
    if (aiRequestRef.current !== requestId) return;

    setAiBusy(false);

    if (!result.ok) {
      errorHaptic();
      setAiPhotoUri(null);
      setMessage({ kind: "error", text: t(result.message) });
      return;
    }

    const suggestion = result.suggestion;
    if (!hasAnyAiSuggestion(suggestion)) {
      warningHaptic();
      setAiPhotoUri(null);
      setMessage({
        kind: "warning",
        text: t(unclearPhotoMessage(type)),
      });
      return;
    }

    successHaptic();
    setAiSuggestion(suggestion);
    setAiSheetOpen(true);
  }

  function applyAiSuggestion(suggestion: AiSuggestion) {
    let keptExisting = false;

    if (suggestion.recordType === "hazard") {
      if (!title.trim() && suggestion.title) {
        setTitle(suggestion.title);
      } else if (title.trim() && suggestion.title) {
        keptExisting = true;
      }

      if (!hazardType && suggestion.hazard_type) {
        setHazardType(suggestion.hazard_type);
      } else if (hazardType && suggestion.hazard_type) {
        keptExisting = true;
      }

      if (!severity && suggestion.severity) {
        setSeverity(suggestion.severity);
      } else if (severity && suggestion.severity) {
        keptExisting = true;
      }
    } else if (suggestion.recordType === "flora") {
      if (!title.trim() && suggestion.title) {
        setTitle(suggestion.title);
      } else if (title.trim() && suggestion.title) {
        keptExisting = true;
      }

      if (!species.trim() && suggestion.species_name) {
        setSpecies(suggestion.species_name);
      } else if (species.trim() && suggestion.species_name) {
        keptExisting = true;
      }

      if (!growthStage && suggestion.growth_stage) {
        setGrowthStage(suggestion.growth_stage);
      } else if (growthStage && suggestion.growth_stage) {
        keptExisting = true;
      }

      if (!healthCondition && suggestion.health_condition) {
        setHealthCondition(suggestion.health_condition);
      } else if (healthCondition && suggestion.health_condition) {
        keptExisting = true;
      }

      if (!estimatedCount.trim() && suggestion.estimated_count) {
        setEstimatedCount(String(suggestion.estimated_count));
      } else if (estimatedCount.trim() && suggestion.estimated_count) {
        keptExisting = true;
      }
    }

    if (!notes.trim() && suggestion.notes) {
      setNotes(suggestion.notes);
    } else if (notes.trim() && suggestion.notes) {
      keptExisting = true;
    }

    setAiSuggestion(null);
    setAiPhotoUri(null);
    setAiSheetOpen(false);
    setMessage({
      kind: "success",
      text: keptExisting
        ? t("AI suggestions applied. Fields you already filled were kept.")
        : t("AI suggestions applied. Check every field before saving."),
    });
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  // Everything the form holds right now, ready to be stored on the phone.
  function buildPayload(): Omit<OutboxRecord, "localId"> {
    return {
      type,
      title: title.trim() || t("Untitled draft"),
      zone_id: zoneId,
      observed_date: observedDate,
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
      gps_accuracy: coords?.accuracy ?? null,
      notes: notes.trim() || null,
      photos,
      species_name: type === "flora" ? species.trim() || null : null,
      growth_stage: type === "flora" ? growthStage : null,
      health_condition: type === "flora" ? healthCondition : null,
      estimated_count:
        type === "flora" && estimatedCount.trim() ? Number(estimatedCount) : null,
      hazard_type: type === "hazard" ? hazardType : null,
      severity: type === "hazard" ? severity : null,
      reading_type: type === "soil_water" ? readingType : null,
      reading_value:
        type === "soil_water" && readingValue.trim() ? Number(readingValue) : null,
      reading_unit: type === "soil_water" ? readingUnit.trim() || null : null,
    };
  }

  // What still has to be filled in before a record counts as complete, keyed by
  // the field that owns each problem. Drafts skip this entirely: an unfinished
  // record is exactly what a draft is for.
  function validateForm(): Partial<Record<FieldKey, string>> {
    const found: Partial<Record<FieldKey, string>> = {};

    if (!title.trim())
      found.title = t("Give the record a short title - or save it as a draft.");
    if (type === "flora" && !species.trim())
      found.species = t("Add the species name - or save it as a draft.");
    if (type === "hazard" && !hazardType)
      found.hazardType = t("Choose a hazard type - or save it as a draft.");
    if (type === "hazard" && !severity)
      found.severity = t("Choose a severity - or save it as a draft.");
    if (type === "soil_water" && !readingType)
      found.readingType = t("Choose a reading type - or save it as a draft.");
    if (type === "soil_water" && !readingValue.trim())
      found.readingValue = t("Add the reading value - or save it as a draft.");
    if (type === "soil_water") {
      const readingProblem = validateReading(readingType, readingValue, readingUnit);
      // An empty value already has the sentence above; this one is for a value
      // that is there but unusable, such as a pH of 40.
      if (readingProblem && !found.readingValue)
        found.readingValue = t(readingProblem.key, readingProblem.params);
    }
    if (!coords) {
      found.gps = t("Capture a GPS location before submitting.");
    } else if (coords.accuracy == null) {
      found.gps = t("GPS accuracy is unknown. Capture the location again before submitting.");
    } else if (!isGpsAccuracyGood(coords.accuracy)) {
      // The Location card already prints this live, in red, the moment the fix
      // is captured; the map still carries it so a save is blocked and revealed.
      found.gps = t(
        "GPS accuracy is ±{accuracy} m. Move to open sky and capture again. Records need ±{limit} m or better.",
        { accuracy: Math.round(coords.accuracy), limit: GPS_ACCURACY_LIMIT_M }
      );
    }
    return found;
  }

  function clearError(key: FieldKey) {
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  }

  // Bring a field into view, about a thumb's width below the header.
  function revealField(key: FieldKey) {
    const node = fieldRefs.current[key];
    if (!node) return;
    node.measureInWindow((_x, y) => {
      scrollRef.current?.scrollTo({
        y: Math.max(0, scrollY.current + y - 150),
        animated: true,
      });
    });
  }

  // What "repeat" would copy, said in one line so the worker knows before they
  // tap: the type, the one field that defines it, and the zone.
  function repeatSummary(record: Observation): string {
    const parts: string[] = [];
    const typeLabel = TYPE_OPTIONS.find((option) => option.value === record.type)?.label;
    if (typeLabel) parts.push(t(typeLabel));
    if (record.type === "flora" && record.species_name) parts.push(record.species_name);
    if (record.type === "hazard" && record.hazard_type) parts.push(t(record.hazard_type));
    if (record.type === "soil_water" && record.reading_type) parts.push(t(record.reading_type));
    const zoneName = zones.find((zone) => zone.id === record.zone_id)?.name;
    if (zoneName) parts.push(zoneName);
    return parts.join(" · ");
  }

  // Start the next observation from the last one. Deliberately NOT copied:
  // title, notes, photos, GPS and the numbers (count, reading, severity). Those
  // describe one particular sighting, and a stale value is worse than an empty
  // field when a supervisor has to trust the record.
  function repeatLast() {
    const last = lastObservation;
    if (!last) return;
    clearAi();
    setType(last.type);
    setSpecies(last.species_name ?? "");
    setGrowthStage(last.growth_stage);
    setHealthCondition(last.health_condition);
    setHazardType(last.hazard_type);
    setReadingType(last.reading_type);
    setReadingValue("");
    setReadingUnit(last.reading_unit ?? defaultUnitFor(last.reading_type));
    // A zone deleted since the last record must not be carried over.
    setZoneId(zones.some((zone) => zone.id === last.zone_id) ? last.zone_id : null);
    setMessage({
      kind: "info",
      text: t(
        "Copied the set-up from your last record. Add a new photo and check the details before saving."
      ),
    });
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  // Park an unfinished record. This is pure local storage, so it works with no
  // connection at all and needs no account details.
  async function saveAsDraft() {
    setBusy(true);
    setMessage(null);

    try {
      await saveDraft(buildPayload(), draftId ?? undefined);
      tapHaptic();
      reset();
      setBusy(false);
      Alert.alert(
        t("Draft saved"),
        t(
          "This record is kept as a draft on this phone. Open My records to finish it and submit it when you have signal."
        )
      );
      navigation.navigate("Records", showRecords());
    } catch (error) {
      setBusy(false);
      setMessage({
        kind: "error",
        text: error instanceof Error ? error.message : t("Could not save the draft."),
      });
    }
  }

  async function save() {
    const problems = validateForm();
    const first = FIELD_ORDER.find((key) => problems[key]);
    if (first) {
      // A reading outside its safe range is the one problem worth feeling: the
      // worker may not read the red hint in time to stop and re-measure.
      if (first === "readingValue") warningHaptic();
      setErrors(problems);
      setMessage(null);
      revealField(first);
      return;
    }
    setErrors({});

    // Submitting needs the server. Offline the button is disabled, and this is
    // the backstop in case the connection dropped in the meantime.
    if (!online) {
      setMessage({
        kind: "warning",
        text: t(
          "You are offline. Tap Save as draft instead - open it from My records and submit it once you have signal."
        ),
      });
      return;
    }

    if (!userId) {
      setMessage({
        kind: "error",
        text: t("Your account could not be read. Log out and sign in again."),
      });
      return;
    }

    setBusy(true);
    setMessage(null);

    try {
      const payload = buildPayload();
      if (draftId) {
        // Finishing a draft moves it from the drafts list into the upload queue.
        await saveDraft(payload, draftId);
        await markPending(draftId);
      } else {
        await enqueueRecord(payload);
      }

      // The record is on the phone now, which is the promise this button makes.
      // Buzzing here (not after the upload) keeps it to one buzz per save.
      successHaptic();

      // Remember it for "Repeat last observation". A local storage failure must
      // not cost the worker the record they just filed.
      await rememberObservation(payload).catch(() => undefined);

      reset();

      // Try to upload right away; if the connection drops it stays queued.
      const result = await syncNow();
      setBusy(false);

      if (result && result.uploaded > 0) {
        Alert.alert(t("Saved"), t("The record was uploaded for review."));
      } else {
        Alert.alert(
          t("Saved on the phone"),
          t(
            "The record is stored on this phone and will upload automatically when you have a connection."
          )
        );
      }
      navigation.navigate("Records", showRecords());
    } catch (error) {
      setBusy(false);
      errorHaptic();
      setMessage({
        kind: "error",
        text: error instanceof Error ? error.message : t("Could not save the record."),
      });
    }
  }

  const readingDefinition = getReadingDefinition(readingType);
  const unitOptions = readingDefinition
    ? readingUnit && !readingDefinition.units.includes(readingUnit)
      ? [...readingDefinition.units, readingUnit]
      : readingDefinition.units
    : [];
  const readingError =
    readingType && readingValue.trim()
      ? validateReading(readingType, readingValue, readingUnit)
      : null;
  const aiHint = !online
    ? t("AI needs a connection. Fill the form manually or save a draft.")
    : photos.length === 0
      ? t("Add a photo first.")
      : type === "flora"
        ? t(
            "Sends the first photo for AI analysis. Best when leaves and stems are clear. AI can be wrong - review before saving."
          )
        : t("Sends the first photo for AI analysis. AI can be wrong - review before saving.");

  // Where the phone thinks it is, offered only while no zone is chosen: the
  // suggestion exists to save a scroll, not to argue with a worker who has
  // already picked a zone.
  const zoneSuggestion = useMemo(() => {
    if (!coords || zones.length === 0 || zoneId !== null) return null;
    return findZoneForPoint(zones, coords);
  }, [coords, zones, zoneId]);

  // Repeat is only offered on an untouched form, so it can never overwrite
  // something the worker has already typed.
  const formTouched =
    title.trim().length > 0 ||
    notes.trim().length > 0 ||
    photos.length > 0 ||
    coords !== null ||
    species.trim().length > 0 ||
    estimatedCount.trim().length > 0 ||
    readingValue.trim().length > 0 ||
    growthStage !== null ||
    healthCondition !== null ||
    hazardType !== null ||
    severity !== null ||
    readingType !== null;
  const canRepeat = !draftId && !formTouched;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        ref={scrollRef}
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
      >
        <View style={styles.header}>
          <Text style={styles.title}>{draftId ? t("Finish the draft") : t("New record")}</Text>
          <Text style={styles.subhead}>
            {t("Saved on the phone first. It uploads by itself when there is signal.")}
          </Text>
        </View>

        {sentBack ? (
          <View style={styles.sentBack}>
            <View style={styles.sentBackHead}>
              <Ionicons name="alert-circle" size={15} color={colors.rejected} />
              <Text style={styles.sentBackTitle}>{t("Sent back for changes")}</Text>
            </View>
            {sentBack.comment ? (
              <Text style={styles.sentBackText}>{sentBack.comment}</Text>
            ) : null}
            <Text style={styles.sentBackHint}>
              {t("Take a new photo, then save this as a new record.")}
            </Text>
          </View>
        ) : null}

        {canRepeat && lastObservation ? (
          <Pressable
            onPress={repeatLast}
            accessibilityRole="button"
            accessibilityLabel={t("Repeat last observation")}
            accessibilityHint={t("Fills the form from your last record.")}
            style={({ pressed }) => [styles.repeatRow, pressed ? { opacity: 0.7 } : null]}
          >
            <Ionicons name="copy-outline" size={17} color={colors.primaryDark} />
            <View style={styles.repeatBody}>
              <Text style={styles.repeatTitle}>{t("Repeat last observation")}</Text>
              <Text style={styles.repeatMeta} numberOfLines={1}>
                {repeatSummary(lastObservation)}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
        ) : null}

        <SectionTitle>{t("Record type")}</SectionTitle>
        <ChipGroup
          options={TYPE_OPTIONS.map((o) => o.label)}
          value={TYPE_OPTIONS.find((o) => o.value === type)?.label ?? null}
          onChange={(label) => {
            const found = TYPE_OPTIONS.find((o) => o.label === label);
            if (found && found.value !== type) {
              clearAi();
              setType(found.value);
              // Each type owns a different set of fields, so the old problems
              // no longer describe anything on screen.
              setErrors({});
            }
          }}
          labelFor={t}
        />

        <View style={{ height: 16 }} />
        {!online ? (
          <Banner kind="warning">
            {t(
              "You are offline. Save this as a draft now - open it from My records and tap Save record once you have signal again."
            )}
          </Banner>
        ) : null}
        {message ? (
          <Banner
            kind={
              message.kind === "error"
                ? "error"
                : message.kind === "success"
                  ? "success"
                  : message.kind === "warning"
                    ? "warning"
                    : "info"
            }
          >
            {message.text}
          </Banner>
        ) : null}

        <Card padded style={{ marginBottom: spacing.lg }}>
          <Field
            label={t("Title")}
            error={errors.title}
            ref={(node) => {
              fieldRefs.current.title = node;
            }}
          >
            <Input
              value={title}
              onChangeText={(value) => {
                setTitle(value);
                if (value.trim()) clearError("title");
              }}
              placeholder={
                type === "flora"
                  ? t("e.g. Resprouting ferns - southern slope")
                  : type === "hazard"
                    ? t("e.g. Blocked culvert near access road")
                    : t("e.g. Wetland water reading")
              }
            />
          </Field>

          <Field label={t("Monitoring zone")}>
            <ChipGroup
              options={[NO_ZONE, ...zones.map((z) => z.name)]}
              value={zoneId ? zones.find((z) => z.id === zoneId)?.name ?? NO_ZONE : NO_ZONE}
              onChange={(name) => {
                if (name === NO_ZONE) setZoneId(null);
                else setZoneId(zones.find((z) => z.name === name)?.id ?? null);
              }}
              labelFor={(option) => (option === NO_ZONE ? t(NO_ZONE) : option)}
            />
            {zones.length === 0 ? (
              <Text style={styles.helper}>
                {t("Zones load when you are online. You can still save offline.")}
              </Text>
            ) : null}
          </Field>

          {type === "flora" ? (
            <>
              <Field
                label={t("Species name")}
                error={errors.species}
                ref={(node) => {
                  fieldRefs.current.species = node;
                }}
              >
                <Input
                  value={species}
                  onChangeText={(value) => {
                    setSpecies(value);
                    if (value.trim()) clearError("species");
                  }}
                  placeholder="e.g. Dicranopteris linearis"
                />
                <Pressable
                  onPress={() => setSpeciesPickerOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={t("Browse species catalog")}
                  style={({ pressed }) => [
                    styles.catalogButton,
                    pressed ? { opacity: 0.7 } : null,
                  ]}
                >
                  <Ionicons name="search" size={15} color={colors.primaryDark} />
                  <Text style={styles.catalogText}>{t("Browse species catalog")}</Text>
                </Pressable>
                <Text style={styles.helper}>
                  {t("Pick from the site catalog or type a name.")}
                </Text>
                <SpeciesStatusPill name={species} style={styles.speciesStatus} />
              </Field>
              <Field label={t("Growth stage")}>
                <ChipGroup
                  options={GROWTH_STAGES}
                  value={growthStage}
                  onChange={setGrowthStage}
                  labelFor={t}
                />
              </Field>
              <Field label={t("Health condition")}>
                <ChipGroup
                  options={HEALTH_CONDITIONS}
                  value={healthCondition}
                  onChange={setHealthCondition}
                  labelFor={t}
                />
              </Field>
              <Field label={t("Estimated count")}>
                <Input
                  value={estimatedCount}
                  onChangeText={setEstimatedCount}
                  keyboardType="number-pad"
                  placeholder="e.g. 12"
                />
              </Field>
            </>
          ) : null}

          {type === "hazard" ? (
            <>
              <Field
                label={t("Hazard type")}
                error={errors.hazardType}
                ref={(node) => {
                  fieldRefs.current.hazardType = node;
                }}
              >
                <ChipGroup
                  options={HAZARD_TYPES}
                  value={hazardType}
                  onChange={(value) => {
                    setHazardType(value);
                    if (value) clearError("hazardType");
                  }}
                  labelFor={t}
                />
              </Field>
              <Field
                label={t("Severity")}
                error={errors.severity}
                ref={(node) => {
                  fieldRefs.current.severity = node;
                }}
              >
                <ChipGroup
                  options={SEVERITIES.map((s) => s.label)}
                  value={SEVERITIES.find((s) => s.value === severity)?.label ?? null}
                  onChange={(label) => {
                    const value = SEVERITIES.find((s) => s.label === label)?.value ?? null;
                    setSeverity(value);
                    if (value) clearError("severity");
                  }}
                  labelFor={t}
                />
              </Field>
            </>
          ) : null}

          {type === "soil_water" ? (
            <>
              <Field
                label={t("Reading type")}
                error={errors.readingType}
                ref={(node) => {
                  fieldRefs.current.readingType = node;
                }}
              >
                <ChipGroup
                  options={READING_TYPES}
                  value={readingType}
                  onChange={chooseReadingType}
                  labelFor={t}
                />
              </Field>
              <Field
                label={t("Value")}
                ref={(node) => {
                  fieldRefs.current.readingValue = node;
                }}
              >
                <Input
                  value={readingValue}
                  onChangeText={(value) => {
                    setReadingValue(value);
                    if (value.trim()) clearError("readingValue");
                  }}
                  keyboardType="decimal-pad"
                  placeholder={
                    readingDefinition
                      ? t("e.g. {value}", { value: readingDefinition.example })
                      : t("Choose a reading type first.")
                  }
                />
                {readingDefinition ? (
                  <Text style={styles.helper}>{t(readingDefinition.hint)}</Text>
                ) : null}
                {readingError ? (
                  <Text style={styles.helperError}>
                    {t(readingError.key, readingError.params)}
                  </Text>
                ) : errors.readingValue ? (
                  // A value that cannot be saved says so once: live while typing
                  // (above), and here only when the field is still empty.
                  <Text style={styles.helperError}>{errors.readingValue}</Text>
                ) : null}
              </Field>
              <Field label={t("Unit")}>
                {readingDefinition ? (
                  <ChipGroup
                    options={unitOptions}
                    value={readingUnit || null}
                    onChange={setReadingUnit}
                  />
                ) : (
                  <Text style={styles.helper}>{t("Choose a reading type first.")}</Text>
                )}
              </Field>
            </>
          ) : null}

          <Field label={t("Notes")}>
            <Input
              value={notes}
              onChangeText={setNotes}
              multiline
              placeholder={t("Anything worth remembering about this observation...")}
            />
          </Field>
        </Card>

        <View
          ref={(node) => {
            fieldRefs.current.gps = node;
          }}
        >
          <Card padded style={{ marginBottom: spacing.lg }}>
            <SectionTitle>{t("Location")}</SectionTitle>
            {coords ? (
              <>
                <Text style={styles.coords}>
                  {coords.latitude.toFixed(5)}, {coords.longitude.toFixed(5)}
                </Text>
                <Text
                  style={[
                    styles.helper,
                    !isGpsAccuracyGood(coords.accuracy) ? styles.helperError : null,
                  ]}
                >
                  {coords.accuracy == null
                    ? t("Accuracy unknown - capture again before submitting.")
                    : t("GPS accuracy ±{accuracy} m · {quality}", {
                        accuracy: Math.round(coords.accuracy),
                        quality: isGpsAccuracyGood(coords.accuracy) ? t("Good") : t("Weak"),
                      })}
                </Text>
                {!isGpsAccuracyGood(coords.accuracy) ? (
                  <Text style={styles.helper}>
                    {t(
                      "Move to open sky and tap Update GPS location. Records need ±{limit} m or better.",
                      { limit: GPS_ACCURACY_LIMIT_M }
                    )}
                  </Text>
                ) : null}
              </>
            ) : (
              <>
                <Text style={styles.helper}>{t("No GPS captured yet.")}</Text>
                {errors.gps ? (
                  <Text style={styles.helperError}>{errors.gps}</Text>
                ) : null}
              </>
            )}
            <View style={{ height: 10 }} />
            {zoneSuggestion ? (
              <Pressable
                onPress={() => {
                  const zone = zoneSuggestion.zone;
                  setZoneId(zone.id);
                  setMessage({
                    kind: "info",
                    text: t("Zone set to {zone}.", { zone: zone.name }),
                  });
                }}
                accessibilityRole="button"
                accessibilityLabel={t("Use {zone}", { zone: zoneSuggestion.zone.name })}
                style={({ pressed }) => [
                  styles.zoneSuggestion,
                  pressed ? { opacity: 0.7 } : null,
                ]}
              >
                <Ionicons name="location" size={16} color={colors.primaryDark} />
                <View style={styles.zoneSuggestionBody}>
                  <Text style={styles.zoneSuggestionTitle}>
                    {zoneSuggestion.inside
                      ? t("You are inside {zone}.", { zone: zoneSuggestion.zone.name })
                      : t("{zone} is about {distance} m away.", {
                          zone: zoneSuggestion.zone.name,
                          distance: Math.round(zoneSuggestion.distance),
                        })}
                  </Text>
                  <Text style={styles.zoneSuggestionAction}>{t("Use this zone")}</Text>
                </View>
              </Pressable>
            ) : null}
            <Button
              title={coords ? t("Update GPS location") : t("Capture GPS location")}
              variant="secondary"
              onPress={captureGps}
              loading={gpsBusy}
            />
          </Card>
        </View>

        <Card padded style={{ marginBottom: spacing.lg }}>
          <SectionTitle>{t("Photos")}</SectionTitle>
          <View style={styles.photoRow}>
            {photos.map((uri) => (
              <View key={uri} style={styles.photoWrap}>
                <Image source={{ uri }} style={styles.photo} />
                <Pressable
                  style={styles.photoRemove}
                  onPress={() => removePhoto(uri)}
                  accessibilityRole="button"
                  accessibilityLabel={t("Remove photo")}
                  hitSlop={tapSlop(28)}
                >
                  <Ionicons name="close" size={14} color={colors.onTint} />
                </Pressable>
              </View>
            ))}
          </View>
          {photoNote ? (
            <Text style={styles.photoNote}>
              {photoNote} · {t("Photos are shrunk on the phone before upload.")}
            </Text>
          ) : (
            <Text style={styles.helper}>{t("Photos are shrunk on the phone before upload.")}</Text>
          )}
          <View style={styles.photoButtons}>
            <Button
              title={t("Take photo")}
              variant="secondary"
              onPress={() => addPhoto("camera")}
              style={styles.flexBtn}
            />
            <View style={{ width: 10 }} />
            <Button
              title={t("From library")}
              variant="secondary"
              onPress={() => addPhoto("library")}
              style={styles.flexBtn}
            />
          </View>

          {type !== "soil_water" ? (
            <View style={styles.aiPanel}>
              <View style={styles.aiHeading}>
                <Ionicons name="sparkles-outline" size={17} color={colors.primaryDark} />
                <Text style={styles.aiTitle}>{t("AI photo assist")}</Text>
              </View>
              <Text style={styles.helper}>{aiHint}</Text>
              <View style={{ height: 10 }} />
              <Button
                title={aiBusy ? t("Analyzing photo...") : t("Auto-fill from photo")}
                variant="secondary"
                onPress={runPhotoAnalysis}
                loading={aiBusy}
                disabled={!online || photos.length === 0 || aiBusy}
              />
              {aiBusy ? (
                <AIAnalyzingPulse
                  label={t(
                    type === "flora" ? "Reading the flora photo..." : "Reading the hazard photo..."
                  )}
                />
              ) : null}
            </View>
          ) : null}
        </Card>

        <Button
          title={
            busy ? t("Saving...") : online ? t("Save record") : t("Save record (needs connection)")
          }
          onPress={save}
          loading={busy}
          disabled={!online}
        />
        <View style={{ height: 10 }} />
        <Button title={t("Save as draft")} variant="secondary" onPress={saveAsDraft} disabled={busy} />
        <Text style={styles.footerHint}>
          {t(
            'Records save on the phone first, then upload automatically - so you can keep working with no signal. Offline? Use "Save as draft", then submit it from My records when you are back online.'
          )}
        </Text>
      </ScrollView>
      <SpeciesPicker
        visible={speciesPickerOpen}
        onClose={() => setSpeciesPickerOpen(false)}
        onSelect={setSpecies}
      />
      <AiSuggestionSheet
        visible={aiSheetOpen}
        photoUri={aiPhotoUri}
        suggestion={aiSuggestion}
        onClose={() => {
          setAiSheetOpen(false);
          setAiSuggestion(null);
          setAiPhotoUri(null);
        }}
        onApply={applyAiSuggestion}
      />
    </KeyboardAvoidingView>
  );
}

const makeStyles = ({ colors, type }: ThemeScale) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.page },
    screen: { flex: 1, backgroundColor: colors.page },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl },
    header: { paddingTop: spacing.sm, paddingBottom: spacing.lg },
    title: { ...type.title },
    subhead: { ...type.subhead, marginTop: 2, maxWidth: 320 },
    helper: { fontSize: 12, color: colors.muted, marginTop: 6 },
    helperError: { fontSize: 12, color: colors.rejectedInk, marginTop: 6, lineHeight: 17 },
    catalogButton: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      alignSelf: "flex-start",
      marginTop: 8,
      paddingHorizontal: 10,
      minHeight: 34,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.control,
      backgroundColor: colors.panel,
    },
    catalogText: { fontSize: 12, fontWeight: "600", color: colors.primaryDark },
    speciesStatus: { marginTop: spacing.sm, alignItems: "flex-start" },
    repeatRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.sm,
      marginBottom: spacing.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.control,
      backgroundColor: colors.card,
    },
    repeatBody: { flex: 1, minWidth: 0 },
    repeatTitle: { fontSize: 13, fontWeight: "600", color: colors.ink },
    repeatMeta: { fontSize: 12, color: colors.muted, marginTop: 2 },
    // The supervisor's reason for sending a record back, at the top of the
    // rebuilt form. It is the one thing the worker needs while retaking the shot.
    sentBack: {
      marginBottom: spacing.lg,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.rejectedSoft,
      backgroundColor: colors.rejectedSoft,
      gap: 4,
    },
    sentBackHead: { flexDirection: "row", alignItems: "center", gap: 6 },
    sentBackTitle: { fontSize: 13, fontWeight: "600", color: colors.rejectedInk },
    sentBackText: { fontSize: 13, lineHeight: 19, color: colors.rejectedInk },
    sentBackHint: { fontSize: 12, lineHeight: 17, color: colors.rejectedInk, opacity: 0.85 },
    zoneSuggestion: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      marginBottom: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: 10,
      borderRadius: radius.sm,
      backgroundColor: colors.primarySoft,
    },
    zoneSuggestionBody: { flex: 1, minWidth: 0 },
    zoneSuggestionTitle: { fontSize: 13, fontWeight: "600", color: colors.primaryDark },
    zoneSuggestionAction: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.primaryDark,
      marginTop: 2,
      textDecorationLine: "underline",
    },
    photoNote: { fontSize: 12, color: colors.primaryDark, marginTop: 6, lineHeight: 17 },
    coords: { fontSize: 15, fontWeight: "500", color: colors.ink },
    photoRow: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    // The wrap is padded and pulled back by the same 14, so the photo sits
    // where it always did but the remove button has room to clear its parent.
    // A child outside the parent bounds does not get touches, and a 22 px
    // button hanging off the corner was really a 16 px target.
    photoWrap: { position: "relative", padding: 14, margin: -14 },
    photo: { width: 84, height: 84, borderRadius: radius.sm, backgroundColor: colors.line },
    photoRemove: {
      position: "absolute",
      top: 8,
      right: 8,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: colors.rejected,
      alignItems: "center",
      justifyContent: "center",
    },
    photoButtons: { flexDirection: "row", marginTop: spacing.md, gap: spacing.sm },
    flexBtn: { flex: 1 },
    aiPanel: {
      marginTop: spacing.lg,
      paddingTop: spacing.md,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    aiHeading: { flexDirection: "row", alignItems: "center", gap: 6 },
    aiTitle: { fontSize: 13, fontWeight: "700", color: colors.primaryDark },
    footerHint: { fontSize: 12, color: colors.muted, marginTop: spacing.md, lineHeight: 18 },
});
