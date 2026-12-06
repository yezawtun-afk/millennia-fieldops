import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  Keyboard,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../context/AuthContext";
import { useSync } from "../context/SyncContext";
import { deleteRecord, fetchMyRecords } from "../lib/api";
import { listOutbox, removeOutbox } from "../lib/sqlite";
import { deletePhoto } from "../lib/photos";
import { useI18n } from "../i18n";
import {
  Banner,
  Button,
  Card,
  ListRow,
  Pill,
  SearchInput,
  SectionTitle,
} from "../components/ui";
import {
  RecordFilterSheet,
  type CompletionFilter,
  type StatusFilter,
  type TypeFilter,
} from "../components/RecordFilterSheet";
import { radius, spacing, tapSlop, type ThemeScale } from "../theme";
import { useTheme, useThemedStyles } from "../lib/useTheme";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  daysUntilDue,
  formatDate,
  formatDueDate,
  isOverdue,
} from "../lib/format";
import type { FieldRecord, OutboxRow } from "../lib/types";
import type { TabScreenProps } from "../navigation/types";

type Props = TabScreenProps<"Records">;
type Translate = ReturnType<typeof useI18n>["t"];

// Case-insensitive "contains" across any of the given fields.
function matchesQuery(
  needle: string,
  ...parts: (string | null | undefined)[]
): boolean {
  if (!needle) return true;
  return parts.some((part) => part?.toLowerCase().includes(needle));
}

// A job the worker still has to do: an approved record that is not finished and
// is theirs to finish. The assignee holds it; when nobody was assigned, the
// reporter does. Work a supervisor gave to someone else is not this worker's
// problem even though they reported it.
function holdsJob(record: FieldRecord, userId: string | null): boolean {
  if (!userId) return false;
  if (record.status !== "approved") return false;
  if (record.completed_at || record.closed_at) return false;
  return (record.assigned_to ?? record.submitted_by) === userId;
}

// A job line carries the facts the worker needs before walking out there.
function jobMeta(record: FieldRecord, t: Translate): string {
  const parts = [record.zone?.name ?? t("No zone")];
  if (record.priority) parts.push(t(PRIORITY_LABELS[record.priority]));
  if (record.due_on) {
    const days = daysUntilDue(record.due_on);
    parts.push(
      isOverdue(record)
        ? t("{count}d overdue", { count: Math.abs(days ?? 0) })
        : days === 0
          ? t("Due today")
          : days === 1
            ? t("Due tomorrow")
            : t("Due {date}", { date: formatDueDate(record.due_on) })
    );
  }
  return parts.join(" · ");
}

// One flat run of rows. The screen used to render every section inside a single
// ScrollView, which means a worker with a few hundred records paid for all of
// them on every keystroke in search. A FlatList only builds what is on screen,
// and each row below is memoized on its record, so a surviving row does not
// re-render when the query changes.
type ListItem =
  | { kind: "section"; key: string; title: string }
  | {
      kind: "job";
      key: string;
      record: FieldRecord;
      assigned: boolean;
      first: boolean;
      last: boolean;
    }
  | {
      kind: "local";
      key: string;
      row: OutboxRow;
      draft: boolean;
      first: boolean;
      last: boolean;
    }
  | {
      kind: "submitted";
      key: string;
      record: FieldRecord;
      first: boolean;
      last: boolean;
    }
  | {
      kind: "empty";
      key: string;
      icon: React.ComponentProps<typeof Ionicons>["name"] | null;
      title: string;
      hint: string;
      clear: boolean;
    }
  | { kind: "sync"; key: string }
  | { kind: "footnote"; key: string; text: string }
  | { kind: "spacer"; key: string };

// A row inside a grouped card: white surface, corners only at the two ends of
// the group, hairline between neighbours. Same pixels as the old <Card>, one
// row at a time.
function rowChrome(
  styles: ReturnType<typeof makeStyles>,
  first: boolean,
  last: boolean
): StyleProp<ViewStyle> {
  return [
    styles.rowCard,
    first ? styles.rowCardFirst : null,
    last ? styles.rowCardLast : null,
  ];
}

function StatusPill({ status }: { status: FieldRecord["status"] }) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const palette =
    status === "pending"
      ? { fg: colors.pendingInk, bg: colors.pendingSoft }
      : status === "approved"
        ? { fg: colors.approvedInk, bg: colors.approvedSoft }
        : { fg: colors.rejectedInk, bg: colors.rejectedSoft };
  return <Pill label={t(STATUS_LABELS[status])} color={palette.fg} background={palette.bg} />;
}

const TrashButton = memo(function TrashButton({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={tapSlop(30)}
      onPress={onPress}
      style={({ pressed }) => [
        styles.trash,
        pressed && { opacity: 0.5, transform: [{ scale: 0.9 }] },
      ]}
    >
      <Ionicons name="trash-outline" size={17} color={colors.muted} />
    </Pressable>
  );
});

const JobRow = memo(function JobRow({
  record,
  assigned,
  first,
  last,
  onOpen,
}: {
  record: FieldRecord;
  assigned: boolean;
  first: boolean;
  last: boolean;
  onOpen: (id: string) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { tones } = useTheme();
  return (
    <View style={rowChrome(styles, first, last)}>
      <ListRow
        title={record.title}
        meta={
          assigned
            ? jobMeta(record, t)
            : `${record.zone?.name ?? t("No zone")} · ${t("Approved")} ${formatDate(
                record.reviewed_at ?? record.observed_date
              )}`
        }
        right={
          assigned && record.priority ? (
            <Pill
              label={t(PRIORITY_LABELS[record.priority])}
              color={tones.priority[record.priority].fg}
              background={tones.priority[record.priority].bg}
            />
          ) : undefined
        }
        last={last}
        onPress={() => onOpen(record.id)}
      />
    </View>
  );
});

const LocalRow = memo(function LocalRow({
  row,
  draft,
  first,
  last,
  onOpenDraft,
  onDelete,
}: {
  row: OutboxRow;
  draft: boolean;
  first: boolean;
  last: boolean;
  onOpenDraft: (localId: string) => void;
  onDelete: (row: OutboxRow, kind: "draft" | "queued") => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const remove = (
    <TrashButton
      label={
        draft
          ? t("Delete draft {title}", { title: row.payload.title })
          : t("Remove {title} from the queue", { title: row.payload.title })
      }
      onPress={() => onDelete(row, draft ? "draft" : "queued")}
    />
  );

  return (
    <View style={rowChrome(styles, first, last)}>
      <ListRow
        title={row.payload.title}
        meta={
          draft
            ? t("Not finished · started {date}", { date: formatDate(row.createdAt) })
            : row.status === "error" && row.error
              ? row.error
              : t("Queued · {date}", { date: formatDate(row.payload.observed_date) })
        }
        last={last}
        onPress={draft ? () => onOpenDraft(row.localId) : undefined}
        right={
          draft ? (
            remove
          ) : (
            <View style={styles.rowRight}>
              <Pill
                label={row.status === "error" ? t("Failed") : t("Queued")}
                color={row.status === "error" ? colors.rejectedInk : colors.pendingInk}
                background={row.status === "error" ? colors.rejectedSoft : colors.pendingSoft}
              />
              {remove}
            </View>
          )
        }
      />
    </View>
  );
});

const SubmittedRow = memo(function SubmittedRow({
  record,
  first,
  last,
  onOpen,
  onDelete,
}: {
  record: FieldRecord;
  first: boolean;
  last: boolean;
  onOpen: (id: string) => void;
  onDelete: (record: FieldRecord) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  return (
    <View style={rowChrome(styles, first, last)}>
      <ListRow
        title={record.title}
        meta={`${record.zone?.name ?? t("No zone")} · ${formatDate(record.observed_date)}`}
        last={last}
        onPress={() => onOpen(record.id)}
        right={
          <View style={styles.rowRight}>
            {record.completed_at ? (
              <Pill
                label={t("Completed")}
                color={colors.approvedInk}
                background={colors.approvedSoft}
                icon={
                  <Ionicons name="checkmark-circle" size={12} color={colors.approvedInk} />
                }
              />
            ) : (
              <StatusPill status={record.status} />
            )}
            {record.status === "pending" ? (
              <TrashButton
                label={t("Delete {title}", { title: record.title })}
                onPress={() => onDelete(record)}
              />
            ) : null}
          </View>
        }
      />
    </View>
  );
});

function EmptyCard({
  icon,
  title,
  hint,
  clear,
  onClear,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"] | null;
  title: string;
  hint: string;
  clear: boolean;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  return (
    <Card>
      <View style={styles.empty}>
        {icon ? <Ionicons name={icon} size={22} color={colors.muted} /> : null}
        <Text style={styles.emptyTitle}>{title}</Text>
        <Text style={styles.emptyHint}>{hint}</Text>
        {clear ? (
          <Button
            title={t("Clear filters")}
            variant="secondary"
            onPress={onClear}
            style={{ marginTop: spacing.md }}
          />
        ) : null}
      </View>
    </Card>
  );
}

function SyncRow({ syncing, onSync }: { syncing: boolean; onSync: () => void }) {
  const { t } = useI18n();
  return (
    <Button
      title={syncing ? t("Syncing") : t("Sync now")}
      variant="secondary"
      onPress={onSync}
      loading={syncing}
      style={{ marginTop: spacing.md }}
    />
  );
}

export function MyRecordsScreen({ navigation, route }: Props) {
  const { profile, session } = useAuth();
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const { syncing, syncNow } = useSync();
  const userId = session?.user.id ?? profile?.id ?? null;
  const [records, setRecords] = useState<FieldRecord[]>([]);
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [completionFilter, setCompletionFilter] = useState<CompletionFilter>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);

  // The Home stat strip opens this tab already filtered: tapping "Rejected"
  // should show the rejected records, not the whole history. The search box and
  // type filter are cleared so the figure is not hidden behind an old query.
  // `at` changes on every tap, so choosing the same figure twice still works.
  const filterRequest = route.params?.at;
  useEffect(() => {
    if (filterRequest === undefined) return;
    setQuery("");
    setTypeFilter("all");
    setStatusFilter(route.params?.status ?? "all");
    setCompletionFilter(route.params?.completion ?? "all");
  }, [filterRequest, route.params?.status, route.params?.completion]);

  const needle = query.trim().toLowerCase();
  const filtersActive =
    needle.length > 0 ||
    statusFilter !== "all" ||
    typeFilter !== "all" ||
    completionFilter !== "all";
  const activeFilterCount = [statusFilter, typeFilter, completionFilter].filter(
    (value) => value !== "all"
  ).length;

  // A review status only exists after upload, and a completion only exists once
  // a job is done, so either filter hides the local drafts and queue rather than
  // pretending a draft is "approved" or "complete". Drafts are the exception:
  // they are local by definition, so that filter shows only them.
  const showLocal = statusFilter === "all" && completionFilter === "all";
  const showDrafts =
    statusFilter === "all" &&
    (completionFilter === "all" || completionFilter === "drafts");

  // The type and search filters apply to every group below, so they are worked
  // out once.
  const base = useMemo(
    () =>
      records.filter(
        (record) =>
          (typeFilter === "all" || record.type === typeFilter) &&
          matchesQuery(needle, record.title, record.species_name, record.notes)
      ),
    [records, typeFilter, needle]
  );

  const localRows = useMemo(
    () =>
      outbox.filter(
        (row) =>
          (typeFilter === "all" || row.payload.type === typeFilter) &&
          matchesQuery(
            needle,
            row.payload.title,
            row.payload.species_name,
            row.payload.notes
          )
      ),
    [outbox, typeFilter, needle]
  );

  // "Incomplete" removes the finished jobs from Submitted; "Completed" keeps
  // only them. In both cases the review-status filter is ignored because the
  // sheet locks it to "All statuses".
  const submitted = useMemo(() => {
    if (completionFilter === "open" || completionFilter === "drafts") return [];
    return base.filter((record) => {
      if (holdsJob(record, userId)) return false;
      if (completionFilter === "done") return Boolean(record.completed_at);
      return statusFilter === "all" || record.status === statusFilter;
    });
  }, [base, completionFilter, statusFilter, userId]);

  // All and Approved include jobs that still need doing. Pending and Rejected
  // are about review decisions, so open jobs (which are always approved) would
  // be out of place there.
  const openJobs = useMemo(() => {
    if (completionFilter === "done" || completionFilter === "drafts") return [];
    if (
      completionFilter === "all" &&
      statusFilter !== "all" &&
      statusFilter !== "approved"
    ) {
      return [];
    }
    return base.filter((record) => holdsJob(record, userId));
  }, [base, completionFilter, statusFilter, userId]);

  // Work a supervisor handed over is listed separately: it is not the worker's
  // own report, so it reads better under its own heading.
  const assignedJobs = useMemo(
    () => openJobs.filter((record) => record.assigned_to === userId),
    [openJobs, userId]
  );
  const ownJobs = useMemo(
    () => openJobs.filter((record) => !record.assigned_to),
    [openJobs]
  );

  const drafts = useMemo(
    () => (showDrafts ? localRows.filter((row) => row.status === "draft") : []),
    [showDrafts, localRows]
  );
  const queued = useMemo(
    () => (showLocal ? localRows.filter((row) => row.status !== "draft") : []),
    [showLocal, localRows]
  );

  const anyMatch =
    drafts.length + queued.length + openJobs.length + submitted.length > 0;
  // What "Showing X of Y" counts. With a status or completion filter the local
  // rows are deliberately out of scope, so they should not inflate the total.
  const visibleTotal = useMemo(() => {
    const inTypeScope = records.filter(
      (record) => typeFilter === "all" || record.type === typeFilter
    );
    const localInTypeScope = outbox.filter(
      (row) => typeFilter === "all" || row.payload.type === typeFilter
    );
    if (completionFilter === "drafts")
      return localInTypeScope.filter((row) => row.status === "draft").length;
    if (completionFilter === "open")
      return inTypeScope.filter((record) => holdsJob(record, userId)).length;
    if (completionFilter === "done")
      return inTypeScope.filter((record) => Boolean(record.completed_at)).length;
    if (!showLocal) return inTypeScope.length;
    return inTypeScope.length + localInTypeScope.length;
  }, [records, outbox, typeFilter, completionFilter, showLocal, userId]);
  const visibleShown = drafts.length + queued.length + openJobs.length + submitted.length;

  const load = useCallback(async () => {
    setOutbox(await listOutbox());
    if (!userId) return;
    try {
      setRecords(await fetchMyRecords(userId));
    } catch {
      // Offline: keep what is already on screen.
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const openRecord = useCallback(
    (id: string) => navigation.navigate("RecordDetails", { id }),
    [navigation]
  );

  const openDraft = useCallback(
    (draftId: string) => navigation.navigate("New", { draftId }),
    [navigation]
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  // A discarded draft never reached the server, so its local photos go too.
  const discard = useCallback(
    async (row: OutboxRow) => {
      await removeOutbox(row.localId);
      for (const uri of row.payload.photos) {
        await deletePhoto(uri);
      }
      await load();
    },
    [load]
  );

  const confirmDeleteOutbox = useCallback(
    (row: OutboxRow, kind: "draft" | "queued") => {
      Alert.alert(
        kind === "draft" ? t("Delete draft") : t("Cancel upload"),
        kind === "draft"
          ? t('Discard the draft "{title}" and its photos?', { title: row.payload.title })
          : t('Remove "{title}" from the upload queue? It has not reached the server yet.', {
              title: row.payload.title,
            }),
        [
          { text: t("Keep"), style: "cancel" },
          { text: t("Delete"), style: "destructive", onPress: () => void discard(row) },
        ]
      );
    },
    [t, discard]
  );

  // A record that already reached the server can still be taken back while it is
  // pending. The database enforces the same rule, so a reviewed record is safe.
  const confirmDeleteRecord = useCallback(
    (record: FieldRecord) => {
      Alert.alert(
        t("Delete record"),
        t('Delete "{title}"? This cannot be undone. The record and its photos are removed for everyone.', {
          title: record.title,
        }),
        [
          { text: t("Cancel"), style: "cancel" },
          {
            text: t("Delete"),
            style: "destructive",
            onPress: async () => {
              try {
                await deleteRecord(record.id, record.photos ?? []);
                await load();
              } catch {
                Alert.alert(
                  t("Could not delete"),
                  t(
                    "Check your connection. Only your own records that are still pending can be deleted."
                  )
                );
              }
            },
          },
        ]
      );
    },
    [t, load]
  );

  const runSync = useCallback(async () => {
    const result = await syncNow();
    setMessage(
      !result
        ? t("Could not start the upload. Check your connection.")
        : result.uploaded > 0
          ? t("Uploaded {count} records.", { count: result.uploaded })
          : result.failed > 0
            ? t("{count} records still waiting. Check the connection.", { count: result.failed })
            : t("Nothing to upload.")
    );
    await load();
  }, [syncNow, t, load]);

  const clearFilters = useCallback(() => {
    setQuery("");
    setStatusFilter("all");
    setTypeFilter("all");
    setCompletionFilter("all");
    Keyboard.dismiss();
  }, []);

  // The rows in reading order: each group is its own card, with the heading
  // above it and a gap after. Sections that have nothing to say are omitted.
  const items = useMemo<ListItem[]>(() => {
    const out: ListItem[] = [];

    if (filtersActive && !anyMatch) {
      out.push({
        kind: "empty",
        key: "empty",
        icon:
          completionFilter === "drafts"
            ? "document-text-outline"
            : completionFilter === "done"
              ? "checkmark-done-outline"
              : completionFilter === "open"
                ? "construct-outline"
                : "search",
        title:
          completionFilter === "drafts"
            ? t("No drafts on this phone")
            : completionFilter === "open"
              ? t("No jobs to do")
              : completionFilter === "done"
                ? t("No completed jobs yet")
                : t("No records match"),
        hint:
          completionFilter === "drafts"
            ? t(
                "A draft is a record you started and kept on this phone. Open it here to finish and submit it."
              )
            : completionFilter === "open"
              ? t("Approved hazards you still need to finish appear here.")
              : completionFilter === "done"
                ? t("Finished jobs appear here with their notes and after photos.")
                : t("Try a different word or clear the filters."),
        clear: true,
      });
    } else {
      if (assignedJobs.length > 0) {
        out.push({ kind: "section", key: "s-assigned", title: t("Assigned tasks") });
        assignedJobs.forEach((record, index) =>
          out.push({
            kind: "job",
            key: `a-${record.id}`,
            record,
            assigned: true,
            first: index === 0,
            last: index === assignedJobs.length - 1,
          })
        );
        out.push({ kind: "spacer", key: "sp-assigned" });
      }

      if (ownJobs.length > 0) {
        out.push({ kind: "section", key: "s-own", title: t("To do") });
        ownJobs.forEach((record, index) =>
          out.push({
            kind: "job",
            key: `o-${record.id}`,
            record,
            assigned: false,
            first: index === 0,
            last: index === ownJobs.length - 1,
          })
        );
        out.push({ kind: "spacer", key: "sp-own" });
      }

      if (drafts.length > 0) {
        out.push({ kind: "section", key: "s-drafts", title: t("Drafts") });
        drafts.forEach((row, index) =>
          out.push({
            kind: "local",
            key: `d-${row.localId}`,
            row,
            draft: true,
            first: index === 0,
            last: index === drafts.length - 1,
          })
        );
        out.push({ kind: "spacer", key: "sp-drafts" });
      }

      if (queued.length > 0) {
        out.push({ kind: "section", key: "s-queued", title: t("Waiting to upload") });
        queued.forEach((row, index) =>
          out.push({
            kind: "local",
            key: `q-${row.localId}`,
            row,
            draft: false,
            first: index === 0,
            last: index === queued.length - 1,
          })
        );
        out.push({ kind: "sync", key: "sync" });
        out.push({ kind: "spacer", key: "sp-queued" });
      }

      if (submitted.length > 0 || (!filtersActive && records.length === 0)) {
        out.push({ kind: "section", key: "s-submitted", title: t("Submitted") });
        if (submitted.length === 0) {
          out.push({
            kind: "empty",
            key: "empty-submitted",
            icon: null,
            title: t("No records submitted yet"),
            hint: t("Records you capture appear here once they upload."),
            clear: false,
          });
        } else {
          submitted.forEach((record, index) =>
            out.push({
              kind: "submitted",
              key: `s-${record.id}`,
              record,
              first: index === 0,
              last: index === submitted.length - 1,
            })
          );
        }
      }
    }

    if (records.some((record) => record.supervisor_feedback)) {
      out.push({
        kind: "footnote",
        key: "footnote",
        text: t("A supervisor left a comment on a record. Open it to read the note."),
      });
    }

    return out;
  }, [
    filtersActive,
    anyMatch,
    completionFilter,
    assignedJobs,
    ownJobs,
    drafts,
    queued,
    submitted,
    records,
    t,
  ]);

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      switch (item.kind) {
        case "section":
          return <SectionTitle>{item.title}</SectionTitle>;
        case "spacer":
          return <View style={{ height: spacing.xl }} />;
        case "job":
          return (
            <JobRow
              record={item.record}
              assigned={item.assigned}
              first={item.first}
              last={item.last}
              onOpen={openRecord}
            />
          );
        case "local":
          return (
            <LocalRow
              row={item.row}
              draft={item.draft}
              first={item.first}
              last={item.last}
              onOpenDraft={openDraft}
              onDelete={confirmDeleteOutbox}
            />
          );
        case "submitted":
          return (
            <SubmittedRow
              record={item.record}
              first={item.first}
              last={item.last}
              onOpen={openRecord}
              onDelete={confirmDeleteRecord}
            />
          );
        case "empty":
          return (
            <EmptyCard
              icon={item.icon}
              title={item.title}
              hint={item.hint}
              clear={item.clear}
              onClear={clearFilters}
            />
          );
        case "sync":
          return <SyncRow syncing={syncing} onSync={runSync} />;
        case "footnote":
          return <Text style={styles.footnote}>{item.text}</Text>;
        default:
          return null;
      }
    },
    [
      openRecord,
      openDraft,
      confirmDeleteOutbox,
      confirmDeleteRecord,
      clearFilters,
      syncing,
      runSync,
      styles.footnote,
    ]
  );

  const header = (
    <>
      <View style={styles.header}>
        <Text style={styles.title}>{t("My records")}</Text>
        <Text style={styles.subhead}>
          {t("{submitted} submitted · {local} on this phone", {
            submitted: records.length,
            local: outbox.length,
          })}
        </Text>
      </View>

      {/* Nothing to search before the first record exists. */}
      {records.length > 0 || outbox.length > 0 ? (
        <View style={styles.filters}>
          <View style={styles.searchRow}>
            <View style={styles.searchBox}>
              <SearchInput
                value={query}
                onChangeText={setQuery}
                placeholder={t("Search title, species, notes")}
                accessibilityLabel={t("Search records")}
              />
            </View>
            <Pressable
              onPress={() => setFiltersOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={t("Filters")}
              style={({ pressed }) => [
                styles.filterButton,
                activeFilterCount > 0 ? styles.filterButtonActive : null,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <Ionicons
                name="options-outline"
                size={17}
                color={activeFilterCount > 0 ? colors.primaryDark : colors.ink}
              />
              <Text
                style={[
                  styles.filterButtonText,
                  activeFilterCount > 0 ? styles.filterButtonTextActive : null,
                ]}
              >
                {t("Filters")}
              </Text>
              {activeFilterCount > 0 ? (
                <View style={styles.filterBadge}>
                  <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
                </View>
              ) : null}
            </Pressable>
          </View>
          {filtersActive ? (
            <View style={styles.filterFooter}>
              <Text style={styles.filterCount}>
                {t("Showing {shown} of {total}", {
                  shown: visibleShown,
                  total: visibleTotal,
                })}
              </Text>
              <Pressable
                onPress={clearFilters}
                hitSlop={tapSlop(24)}
                accessibilityRole="button"
                accessibilityLabel={t("Clear filters")}
                style={({ pressed }) => [styles.clear, pressed && { opacity: 0.6 }]}
              >
                <Ionicons name="close" size={13} color={colors.muted} />
                <Text style={styles.clearText}>{t("Clear filters")}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {message ? <Banner kind="info">{message}</Banner> : null}
    </>
  );

  return (
    <View style={styles.screen}>
      <FlatList<ListItem>
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        extraData={syncing}
        ListHeaderComponent={header}
        ListFooterComponent={<View style={{ height: spacing.xxl }} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            // iOS takes tintColor, Android the spinner colours plus the disc
            // behind them, which is white by default and glaring at night.
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.card}
          />
        }
      />

      <RecordFilterSheet
        visible={filtersOpen}
        status={statusFilter}
        type={typeFilter}
        completion={completionFilter}
        onClose={() => setFiltersOpen(false)}
        onApply={(next) => {
          setStatusFilter(next.status);
          setTypeFilter(next.type);
          setCompletionFilter(next.completion);
          setFiltersOpen(false);
          Keyboard.dismiss();
        }}
      />
    </View>
  );
}

const makeStyles = ({ colors, type }: ThemeScale) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.page },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl },
    header: { paddingTop: spacing.sm, paddingBottom: spacing.lg },
    title: { ...type.title },
    subhead: { ...type.subhead, marginTop: 2 },
    filters: { gap: spacing.sm, marginBottom: spacing.lg },
    searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    searchBox: { flex: 1 },
    filterButton: {
      height: 46,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.control,
      backgroundColor: colors.card,
    },
    filterButtonActive: {
      borderColor: colors.primary,
      backgroundColor: colors.primarySoft,
    },
    filterButtonText: { fontSize: 14, fontWeight: "500", color: colors.ink },
    filterButtonTextActive: { color: colors.primaryDark, fontWeight: "600" },
    filterBadge: {
      minWidth: 18,
      height: 18,
      paddingHorizontal: 5,
      borderRadius: radius.full,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.primary,
    },
    filterBadgeText: { fontSize: 11, fontWeight: "600", color: colors.onTint },
    filterFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 2,
    },
    filterCount: { ...type.caption },
    clear: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
    clearText: { fontSize: 12, fontWeight: "600", color: colors.muted },
    rowCard: { backgroundColor: colors.card, borderCurve: "continuous", overflow: "hidden" },
    rowCardFirst: { borderTopLeftRadius: radius.md, borderTopRightRadius: radius.md },
    rowCardLast: { borderBottomLeftRadius: radius.md, borderBottomRightRadius: radius.md },
    rowRight: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    trash: {
      width: 30,
      height: 30,
      borderRadius: radius.sm,
      alignItems: "center",
      justifyContent: "center",
    },
    empty: { paddingVertical: spacing.lg, alignItems: "center", gap: 2 },
    emptyTitle: { fontSize: 15, fontWeight: "500", color: colors.ink },
    emptyHint: { ...type.caption, textAlign: "center" },
    footnote: { ...type.caption, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  });
