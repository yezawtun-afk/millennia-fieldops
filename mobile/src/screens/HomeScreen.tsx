import React, { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../context/AuthContext";
import { useSync } from "../context/SyncContext";
import { countPendingReviews, fetchMyRecords, fetchMyTasks } from "../lib/api";
import { applyUpdate, checkForUpdate } from "../lib/updates";
import {
  fetchSiteWeather,
  isWeatherStale,
  readCachedWeather,
  weatherIcon,
  weatherTimeLabel,
  type SiteWeather,
} from "../lib/weather";
import { useI18n } from "../i18n";
import { Banner, Button, Card, ListRow, Pill, SectionTitle, StatCell } from "../components/ui";
import { SyncBadge } from "../components/SyncBadge";
import { radius, spacing, type ThemeScale } from "../theme";
import { useTheme, useThemedStyles } from "../lib/useTheme";
import { ROLE_LABELS, PRIORITY_LABELS, STATUS_LABELS, formatDate } from "../lib/format";
import type { FieldRecord, FieldTask, RecordType, RemediationPriority } from "../lib/types";
import type { TabScreenProps } from "../navigation/types";

type Props = TabScreenProps<"Home">;

type Summary = { approved: number; pending: number; rejected: number };

function greetingKey(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

const CAPTURE_OPTIONS: {
  type: RecordType;
  label: string;
  meta: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { type: "flora", label: "Flora observation", meta: "Species, health, count", icon: "leaf-outline" },
  { type: "soil_water", label: "Soil & water reading", meta: "pH, moisture, turbidity", icon: "water-outline" },
  { type: "hazard", label: "Hazard report", meta: "Debris, erosion, drainage", icon: "warning-outline" },
];

export function HomeScreen({ navigation }: Props) {
  const { profile } = useAuth();
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors, tones } = useTheme();
  const {
    online,
    syncing,
    queued,
    failed,
    drafts,
    lastSyncedAt,
    status: syncStatus,
    remaining,
    syncNow,
    refresh: refreshSync,
  } = useSync();

  const [records, setRecords] = useState<FieldRecord[]>([]);
  // Standalone tasks assigned to this worker: work with no record behind it.
  const [tasks, setTasks] = useState<FieldTask[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [weather, setWeather] = useState<SiteWeather | null>(null);

  const isReviewer = profile?.role === "supervisor" || profile?.role === "admin";

  // Download the waiting bundle and restart into it. On success the app reloads
  // itself, so nothing after that call runs.
  async function applyNow() {
    const result = await applyUpdate();
    if (!result.ok) Alert.alert(t("Check for update"), t(result.message));
  }

  // Runs by itself when the app opens. Updates can also be checked from the
  // side panel, so this screen only speaks up when there is something to
  // install.
  useEffect(() => {
    let active = true;
    checkForUpdate()
      .then((check) => {
        if (!active || !check.supported || !check.available) return;
        Alert.alert(
          t("Update available"),
          t("A newer version of Millennia FieldOps is ready. Restart the app now to use it?"),
          [
            { text: t("Later"), style: "cancel" },
            { text: t("Update now"), onPress: () => void applyNow() },
          ]
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [t]);

  // The site forecast, fetched at most every half hour and only while the
  // phone is online. The cached reading is shown first so the row is there
  // immediately; when it is old it says so instead of pretending to be live.
  useEffect(() => {
    if (!online) return;
    let active = true;

    (async () => {
      const cached = await readCachedWeather();
      if (!active) return;
      if (cached) setWeather(cached);

      const fetchedAt = cached ? new Date(cached.fetchedAt).getTime() : 0;
      if (Date.now() - fetchedAt < 30 * 60 * 1000) return;

      try {
        const next = await fetchSiteWeather();
        if (active) setWeather(next);
      } catch {
        // Offline, or the service is down: the cached reading stays on screen.
      }
    })();

    return () => {
      active = false;
    };
  }, [online]);

  // Counts come from every record this user has, not from the five shown below.
  const summary = records.reduce<Summary>(
    (acc, record) => {
      if (record.status === "approved") acc.approved += 1;
      else if (record.status === "rejected") acc.rejected += 1;
      else acc.pending += 1;
      return acc;
    },
    { approved: 0, pending: 0, rejected: 0 }
  );

  const recent = records.slice(0, 5);

  // Jobs a supervisor handed over that are still open. They come first on this
  // screen: someone else is waiting on this worker, which outranks their own
  // paperwork. Standalone tasks join the same list, marked as tasks.
  type Held = {
    key: string;
    kind: "record" | "task";
    id: string;
    title: string;
    zone: string | null;
    priority: RemediationPriority | null;
    assignedAt: string | null;
  };

  const heldWork: Held[] = profile
    ? [
        ...records
          .filter(
            (record) =>
              record.assigned_to === profile.id &&
              record.status === "approved" &&
              !record.completed_at &&
              !record.closed_at
          )
          .map((record) => ({
            key: `record-${record.id}`,
            kind: "record" as const,
            id: record.id,
            title: record.title,
            zone: record.zone?.name ?? null,
            priority: record.priority ?? null,
            assignedAt: record.assigned_at ?? null,
          })),
        ...tasks
          .filter((task) => !task.completed_at && !task.closed_at)
          .map((task) => ({
            key: `task-${task.id}`,
            kind: "task" as const,
            id: task.id,
            title: task.title,
            zone: task.zone?.name ?? null,
            priority: task.priority ?? null,
            assignedAt: task.assigned_at ?? null,
          })),
      ].sort((a, b) => (b.assignedAt ?? "").localeCompare(a.assignedAt ?? ""))
    : [];

  const refresh = useCallback(async () => {
    await refreshSync();
    if (!profile) return;
    try {
      setRecords(await fetchMyRecords(profile.id));
    } catch {
      // Offline: keep the records already loaded.
    }
    try {
      setTasks(await fetchMyTasks(profile.id));
    } catch {
      // Offline, or tasks are not set up yet: keep what we have.
    }
    if (profile.role === "supervisor" || profile.role === "admin") {
      try {
        setReviewCount(await countPendingReviews());
      } catch {
        // keep the last number
      }
    }
  }, [profile, refreshSync]);

  const runSync = useCallback(async () => {
    setMessage(null);
    const result = await syncNow();
    await refresh();
    if (!result) {
      setMessage(t("Could not start the upload. Check your connection."));
      return;
    }
    if (result.uploaded > 0 && result.failed === 0) {
      setMessage(t("Uploaded {count} records.", { count: result.uploaded }));
    } else if (result.failed > 0) {
      setMessage(
        online
          ? t("{count} records could not upload yet. They will retry.", { count: result.failed })
          : t("{count} records wait for a connection.", { count: result.failed })
      );
    } else {
      setMessage(t("Everything is already uploaded."));
    }
  }, [syncNow, refresh, online, t]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  async function onRefresh() {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }

  const firstName = profile?.full_name.split(" ")[0] ?? t("field worker");

  // One sentence of site weather. Under a 20% chance there is nothing to plan
  // around, so it says that rather than naming a number nobody acts on.
  const weatherLine = weather
    ? weather.rainChance >= 20
      ? weather.rainFrom
        ? t("{temp}°C · Rain {chance}% from {time}", {
            temp: weather.tempC,
            chance: weather.rainChance,
            time: weather.rainFrom,
          })
        : t("{temp}°C · Rain {chance}% later", {
            temp: weather.tempC,
            chance: weather.rainChance,
          })
      : t("{temp}°C · Rain unlikely", { temp: weather.tempC })
    : null;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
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
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.greeting}>{t(greetingKey())}</Text>
          <Text style={styles.name}>{firstName}</Text>
          <Text style={styles.meta}>
            {profile
              ? `${t(ROLE_LABELS[profile.role])} · Millennia Village`
              : "Millennia Village"}
          </Text>
        </View>
      </View>

      {weatherLine ? (
        <View style={styles.weather}>
          <Ionicons
            name={weatherIcon(weather?.code ?? 0) as keyof typeof Ionicons.glyphMap}
            size={15}
            color={colors.muted}
          />
          <Text style={styles.weatherText}>
            {weatherLine}
            {weather && isWeatherStale(weather)
              ? ` · ${t("last reading {time}", { time: weatherTimeLabel(weather) })}`
              : ""}
          </Text>
        </View>
      ) : null}

      <SyncBadge
        status={syncStatus}
        remaining={remaining}
        queued={queued}
        failed={failed}
        online={online}
        lastSyncedAt={lastSyncedAt}
        syncing={syncing}
        onSync={() => void runSync()}
      />

      {isReviewer && reviewCount > 0 ? (
        <View style={styles.reviewNote}>
          <View style={styles.queueTop}>
            <Ionicons name="checkmark-done-outline" size={18} color={colors.primaryDark} />
            <Text style={styles.reviewText}>
              {t("{count} waiting for review", { count: reviewCount })}
            </Text>
          </View>
          <Button
            title={t("Open review queue")}
            variant="secondary"
            onPress={() => navigation.navigate("ReviewQueue")}
            style={{ marginTop: spacing.sm }}
          />
        </View>
      ) : null}

      <View style={styles.strip}>
        <StatCell label={t("Approved")} value={summary.approved} />
        <StatCell
          label={t("In review")}
          value={summary.pending}
          tone={summary.pending > 0 ? colors.pendingInk : colors.ink}
        />
        <StatCell label={t("Rejected")} value={summary.rejected} />
        <StatCell label={t("Drafts")} value={drafts} last />
      </View>

      {heldWork.length > 0 ? (
        <>
          <SectionTitle>{t("Assigned tasks")}</SectionTitle>
          <Card>
            {heldWork.map((item, index) => (
              <ListRow
                key={item.key}
                title={item.title}
                meta={
                  item.kind === "task"
                    ? `${item.zone ?? t("No zone")} · ${t("Task")}`
                    : item.zone ?? t("No zone")
                }
                last={index === heldWork.length - 1}
                right={
                  item.priority ? (
                    <Pill
                      label={t(PRIORITY_LABELS[item.priority])}
                      color={tones.priority[item.priority].fg}
                      background={tones.priority[item.priority].bg}
                    />
                  ) : undefined
                }
                icon={
                  <View
                    style={[
                      styles.captureIcon,
                      {
                        backgroundColor:
                          item.kind === "task" ? colors.primarySoft : colors.hazardSoft,
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.kind === "task" ? "clipboard-outline" : "construct-outline"}
                      size={18}
                      color={item.kind === "task" ? colors.primaryDark : colors.hazard}
                    />
                  </View>
                }
                onPress={() =>
                  item.kind === "task"
                    ? navigation.navigate("CompleteJob", { id: item.id, kind: "task" })
                    : navigation.navigate("RecordDetails", { id: item.id })
                }
              />
            ))}
          </Card>
        </>
      ) : null}

      {drafts > 0 ? (
        <View style={styles.draftNote}>
          <Text style={styles.draftText}>
            {t("{count} unfinished drafts on this phone.", { count: drafts })}
          </Text>
          <Text style={styles.draftLink} onPress={() => navigation.navigate("Records")}>
            {t("Finish in My records")}
          </Text>
        </View>
      ) : null}

      {message ? <Banner kind="info">{message}</Banner> : null}

      <SectionTitle>{t("Capture")}</SectionTitle>
      <Card>
        {CAPTURE_OPTIONS.map((option, index) => (
          <ListRow
            key={option.type}
            title={t(option.label)}
            meta={t(option.meta)}
            last={index === CAPTURE_OPTIONS.length - 1}
            icon={
              <View
                style={[
                  styles.captureIcon,
                  { backgroundColor: tones.type[option.type].bg },
                ]}
              >
                <Ionicons name={option.icon} size={18} color={tones.type[option.type].fg} />
              </View>
            }
            onPress={() => navigation.navigate("New", { type: option.type })}
          />
        ))}
      </Card>

      <View style={{ height: spacing.xl }} />

      <SectionTitle
        action={
          <Text style={styles.link} onPress={() => navigation.navigate("Records")}>
            {t("See all")}
          </Text>
        }
      >
        {t("Recent records")}
      </SectionTitle>

      {recent.length === 0 ? (
        <Card>
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{t("Nothing captured yet")}</Text>
            <Text style={styles.emptyHint}>
              {t("Pick a record type above to start. It works offline.")}
            </Text>
          </View>
        </Card>
      ) : (
        <Card>
          {recent.map((record, index) => (
            <ListRow
              key={record.id}
              title={record.title}
              meta={`${record.zone?.name ?? t("No zone")} · ${formatDate(record.observed_date)}`}
              last={index === recent.length - 1}
              onPress={() => navigation.navigate("RecordDetails", { id: record.id })}
              right={
                <Pill
                  label={t(STATUS_LABELS[record.status])}
                  color={
                    record.status === "pending"
                      ? colors.pendingInk
                      : record.status === "approved"
                        ? colors.approvedInk
                        : colors.rejectedInk
                  }
                  background={
                    record.status === "pending"
                      ? colors.pendingSoft
                      : record.status === "approved"
                        ? colors.approvedSoft
                        : colors.rejectedSoft
                  }
                />
              }
            />
          ))}
        </Card>
      )}

      <View style={{ height: spacing.xl }} />
    </ScrollView>
  );
}

const makeStyles = ({ colors, type }: ThemeScale) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.page },
    content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.lg,
    },
    greeting: { ...type.caption, fontSize: 13 },
    name: { ...type.title, marginTop: 1 },
    meta: { ...type.subhead, marginTop: 2 },
  
    // Site weather: one muted line under the greeting, not a card. It is context
    // for the day, not a task.
    weather: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: -spacing.sm,
      marginBottom: spacing.md,
    },
    weatherText: { flexShrink: 1, fontSize: 12, color: colors.muted },
  
    reviewNote: {
      marginBottom: spacing.md,
      backgroundColor: colors.primarySoft,
      borderRadius: radius.md,
      borderCurve: "continuous",
      padding: spacing.lg,
    },
    reviewText: { fontSize: 14, fontWeight: "500", color: colors.primaryDark },
    queueTop: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  
    strip: {
      flexDirection: "row",
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      overflow: "hidden",
      paddingHorizontal: spacing.xs,
    },
  
    draftNote: {
      marginTop: spacing.md,
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      padding: spacing.lg,
      gap: 2,
    },
    draftText: { ...type.body, fontSize: 14 },
    draftLink: { fontSize: 13, fontWeight: "500", color: colors.primary },
  
    captureIcon: {
      width: 32,
      height: 32,
      borderRadius: radius.sm,
      alignItems: "center",
      justifyContent: "center",
    },
  
    link: { fontSize: 13, fontWeight: "500", color: colors.primary },
  
    empty: { paddingVertical: spacing.lg, alignItems: "center", gap: 2 },
    emptyTitle: { fontSize: 15, fontWeight: "500", color: colors.ink },
    emptyHint: { ...type.caption, textAlign: "center" },
});
