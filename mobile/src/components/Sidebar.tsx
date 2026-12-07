// The side panel: who you are, today's numbers, the work waiting on this phone
// (assigned jobs and the upload queue), the review queue for reviewers,
// preferences, who to call, sync, version and log out.
//
// It deliberately does NOT repeat Home / Map / New / My records /
// Notifications: those are one tap away in the bottom bar, so a second copy
// here would only add noise.
//
// Built from Modal + Animated, not @react-navigation/drawer, so it needs no
// native module and can ship over the air to the installed build.
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Image,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../context/AuthContext";
import { useSync } from "../context/SyncContext";
import {
  countPendingReviews,
  fetchSidebarSummary,
  fetchSiteSupervisors,
  type SidebarSummary,
  type SupervisorContact,
} from "../lib/api";
import {
  EMERGENCY_NUMBER,
  cacheSupervisors,
  readCachedSupervisors,
} from "../lib/contacts";
import { appVersion, applyUpdate, checkForUpdate } from "../lib/updates";
import { LOCALES, useI18n } from "../i18n";
import { ROLE_LABELS } from "../lib/format";
import { useReduceMotion } from "../lib/useReduceMotion";
import { radius, shadow, spacing, type ThemeScale } from "../theme";
import { useTheme, useThemedStyles } from "../lib/useTheme";
import { StatCell } from "./ui";
import { SyncBadge } from "./SyncBadge";
import { BouncyCard } from "./BouncyCard";

export function Sidebar({
  open,
  onClose,
  onOpenLanguage,
  onOpenReview,
  onOpenProfile,
  onOpenDrafts,
  onOpenAssigned,
}: {
  open: boolean;
  onClose: () => void;
  onOpenLanguage: () => void;
  onOpenReview: () => void;
  onOpenProfile: () => void;
  onOpenDrafts: () => void;
  onOpenAssigned: () => void;
}) {
  const { profile, signOut } = useAuth();
  const { locale, t } = useI18n();
  const {
    online,
    syncing,
    queued,
    failed,
    drafts,
    lastSyncedAt,
    status,
    remaining,
    syncNow,
  } = useSync();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduced = useReduceMotion();
  const styles = useThemedStyles(makeStyles);
  const { colors, isDark, setMode } = useTheme();

  const panelWidth = Math.min(320, width * 0.84);
  const progress = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(open);
  const [reviewCount, setReviewCount] = useState(0);
  const [summary, setSummary] = useState<SidebarSummary | null>(null);
  const [supervisors, setSupervisors] = useState<SupervisorContact[]>([]);
  const [checking, setChecking] = useState(false);

  const isReviewer = profile?.role === "supervisor" || profile?.role === "admin";
  const initial = profile?.full_name?.trim().charAt(0).toUpperCase() || "?";
  const role = profile ? t(ROLE_LABELS[profile.role]) : "";
  const contact = profile?.phone?.trim() || profile?.email || "";
  const localeShort = LOCALES.find((item) => item.value === locale)?.short ?? "EN";

  // The counts read as a dash until they are known (first open, or offline).
  // Showing 0 would be a claim the panel cannot back up. The spoken label says
  // why the dash is there, which a lone "—" cannot.
  const unknownLabel = t("Not available offline");
  const capturedToday = summary ? String(summary.capturedToday) : "—";
  const waitingReview = summary ? String(summary.waitingReview) : "—";
  const completedToday = summary ? String(summary.completedToday) : "—";

  // The drafts row covers everything waiting to reach the server: unfinished
  // drafts plus the upload queue, so it answers the same question as the sync
  // card below it.
  const offlineCount = drafts + remaining;

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (reduced) {
        progress.setValue(1);
        return;
      }
      Animated.timing(progress, {
        toValue: 1,
        duration: 230,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
      return;
    }

    if (!mounted) return;

    if (reduced) {
      progress.setValue(0);
      setMounted(false);
      return;
    }

    Animated.timing(progress, {
      toValue: 0,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [open, reduced]);

  // The panel's numbers are asked for when it opens rather than kept in a
  // watcher: nothing changes them while the panel is up, and opening it twice
  // gets fresh values both times. A failed read (usually offline) keeps the
  // last known numbers instead of dropping a real 0 back to a dash.
  useEffect(() => {
    if (!open || !isReviewer) return;
    let active = true;
    countPendingReviews()
      .then((count) => {
        if (active) setReviewCount(count);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, isReviewer]);

  useEffect(() => {
    if (!open || !profile?.id) return;
    const userId = profile.id;
    let active = true;

    fetchSidebarSummary(userId)
      .then((value) => {
        if (active) setSummary(value);
      })
      .catch(() => undefined);

    // The numbers are cached on the phone, because a call is exactly what you
    // need when there is no signal. The cache shows first; the network read
    // quietly replaces it, so a change of supervisor lands without a reinstall.
    readCachedSupervisors()
      .then((cached) => {
        if (active && cached.length > 0) setSupervisors(cached);
      })
      .catch(() => undefined);

    fetchSiteSupervisors()
      .then((list) => {
        if (!active) return;
        setSupervisors(list);
        void cacheSupervisors(list);
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [open, profile?.id]);

  async function checkUpdate() {
    if (checking) return;
    setChecking(true);
    const result = await checkForUpdate();
    setChecking(false);
    if (!result.available) {
      Alert.alert(t("Check for update"), t(result.message));
      return;
    }
    Alert.alert(
      t("Update available"),
      t("A newer version of Millennia FieldOps is ready. Restart the app now to use it?"),
      [
        { text: t("Later"), style: "cancel" },
        {
          text: t("Update now"),
          onPress: () => {
            void applyUpdate();
          },
        },
      ]
    );
  }

  // The dialler belongs to the phone: no permission to ask for and no native
  // module, so this keeps working on the installed build.
  function callNumber(number: string) {
    const url = `tel:${number.replace(/\s+/g, "")}`;
    Linking.openURL(url).catch(() =>
      Alert.alert(t("Call failed"), t("This phone could not open the dialler."))
    );
  }

  // The number is shown before the call, because a mis-dialled emergency line
  // is not a small mistake.
  function callSupervisor(contact: SupervisorContact) {
    Alert.alert(t("Call site supervisor"), `${contact.full_name}\n${contact.phone}`, [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Call"), onPress: () => callNumber(contact.phone) },
    ]);
  }

  function callEmergency() {
    Alert.alert(
      t("Emergency hotline"),
      t(
        "Call {number} now? This dials the national emergency line. Use it only for a real emergency.",
        { number: EMERGENCY_NUMBER }
      ),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Call {number}", { number: EMERGENCY_NUMBER }),
          style: "destructive",
          onPress: () => callNumber(EMERGENCY_NUMBER),
        },
      ]
    );
  }

  function confirmLogout() {
    Alert.alert(t("Log out"), t("Sign out of Millennia FieldOps on this phone?"), [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Log out"),
        style: "destructive",
        onPress: () => {
          onClose();
          void signOut();
        },
      },
    ]);
  }

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-panelWidth, 0],
  });

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.host}>
        <Animated.View style={[styles.backdrop, { opacity: progress }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel={t("Close menu")}
          />
        </Animated.View>

        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.panel,
            {
              width: panelWidth,
              paddingTop: insets.top + 14,
              transform: [{ translateX }],
            },
          ]}
        >
          <View style={styles.top}>
            <View style={styles.brandRow}>
              <Image
                source={require('../assets/icon.png')}
                style={styles.logoImage}
                alt="Millennia Village"
              />
              <Text style={styles.logoText}>Millennia FieldOps</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.brandTitle}>Millennia FieldOps</Text>
                <Text style={styles.brandSub}>Millennia Village</Text>
              </View>
              <Pressable
                onPress={onClose}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={t("Close menu")}
                style={({ pressed }) => [styles.close, pressed && { opacity: 0.55 }]}
              >
                <Ionicons name="close" size={22} color={colors.muted} />
              </Pressable>
            </View>

            <Pressable
              onPress={onOpenProfile}
              accessibilityRole="button"
              accessibilityLabel={t("Profile")}
              style={({ pressed }) => [
                styles.userCard,
                pressed && { opacity: 0.75 },
              ]}
            >
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.userName} numberOfLines={1}>
                  {profile?.full_name ?? ""}
                </Text>
                <Text style={styles.userMeta} numberOfLines={1}>
                  {role}
                  {contact ? ` · ${contact}` : ""}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.faint} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.stats}>
              <Text style={styles.statsTitle}>{t("Today's activity")}</Text>
              <View style={styles.statsRow}>
                <View
                  style={styles.statWrap}
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={`${t("Captured today")}: ${
                    summary ? summary.capturedToday : unknownLabel
                  }`}
                >
                  <StatCell
                    label={t("Captured today")}
                    value={capturedToday}
                    labelHeight={28}
                  />
                </View>
                <View
                  style={styles.statWrap}
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={`${t("Waiting review")}: ${
                    summary ? summary.waitingReview : unknownLabel
                  }`}
                >
                  <StatCell
                    label={t("Waiting review")}
                    value={waitingReview}
                    labelHeight={28}
                    tone={
                      summary && summary.waitingReview > 0 ? colors.pendingInk : colors.ink
                    }
                  />
                </View>
                <View
                  style={styles.statWrap}
                  accessible
                  accessibilityRole="text"
                  accessibilityLabel={`${t("Completed today")}: ${
                    summary ? summary.completedToday : unknownLabel
                  }`}
                >
                  <StatCell
                    label={t("Completed today")}
                    value={completedToday}
                    labelHeight={28}
                    last
                  />
                </View>
              </View>
            </View>

            <Text style={styles.sectionLabel} accessibilityRole="header">
              {t("FIELD OPERATIONS")}
            </Text>
            <View style={styles.card}>
              {isReviewer ? (
                <MenuRow
                  icon="checkmark-done-outline"
                  label={t("Review queue")}
                  value={
                    reviewCount > 0 ? (
                      <View style={styles.countPill}>
                        <Text style={styles.countText}>{reviewCount}</Text>
                      </View>
                    ) : undefined
                  }
                  onPress={onOpenReview}
                />
              ) : null}
              <MenuRow
                icon="clipboard-outline"
                label={t("My assigned tasks")}
                value={
                  summary && summary.assigned > 0 ? (
                    <View style={styles.countPill}>
                      <Text style={styles.countText}>{summary.assigned}</Text>
                    </View>
                  ) : undefined
                }
                onPress={onOpenAssigned}
              />
              <MenuRow
                icon="document-text-outline"
                label={t("Offline drafts & queue")}
                value={
                  offlineCount > 0 ? (
                    <View style={styles.countPill}>
                      <Text style={styles.countText}>{offlineCount}</Text>
                    </View>
                  ) : undefined
                }
                onPress={onOpenDrafts}
                last
              />
            </View>

            <Text style={styles.sectionLabel} accessibilityRole="header">
              {t("PREFERENCES")}
            </Text>
            <View style={styles.card}>
              <MenuRow
                icon="language-outline"
                label={t("Language")}
                value={<Text style={styles.rowValue}>{localeShort}</Text>}
                onPress={onOpenLanguage}
              />
              {/* A switch, not a row that opens a screen: there are two states
                  and both fit in the row. "System" waits for a native build. */}
              <MenuRow
                icon={isDark ? "moon" : "moon-outline"}
                label={t("Dark mode")}
                chevron={false}
                last
                control
                value={
                  <Switch
                    value={isDark}
                    onValueChange={(next) => setMode(next ? "dark" : "light")}
                    accessibilityLabel={t("Dark mode")}
                    trackColor={{ false: colors.control, true: colors.primary }}
                    // The thumb is the light element in both palettes: `card`
                    // would be near-black at night and vanish into the track.
                    thumbColor={isDark ? colors.ink : colors.card}
                    ios_backgroundColor={colors.control}
                  />
                }
              />
            </View>

            {/* Who to call. Kept apart from the rows above: those open screens,
                these start a phone call. */}
            <Text style={styles.sectionLabel} accessibilityRole="header">
              {t("SAFETY & EMERGENCY")}
            </Text>
            <View style={styles.card}>
              {supervisors.length === 0 ? (
                <MenuRow
                  icon="shield-checkmark-outline"
                  label={t("Call site supervisor")}
                  value={<Text style={styles.rowMuted}>{t("No number on file")}</Text>}
                  chevron={false}
                />
              ) : (
                supervisors.slice(0, 3).map((contact) => (
                  <MenuRow
                    key={contact.id}
                    icon="shield-checkmark-outline"
                    label={
                      supervisors.length === 1 ? t("Call site supervisor") : contact.full_name
                    }
                    value={<Text style={styles.rowMuted}>{contact.phone}</Text>}
                    onPress={() => callSupervisor(contact)}
                  />
                ))
              )}
              <MenuRow
                icon="medkit-outline"
                label={t("Emergency hotline")}
                value={
                  <Text style={[styles.rowValue, { color: colors.rejected }]}>
                    {EMERGENCY_NUMBER}
                  </Text>
                }
                onPress={callEmergency}
                danger
                last
              />
            </View>
          </ScrollView>

          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 14) }]}>
            <View style={styles.footerCard}>
              <SyncBadge
                variant="compact"
                status={status}
                remaining={remaining}
                queued={queued}
                failed={failed}
                online={online}
                syncing={syncing}
                lastSyncedAt={lastSyncedAt}
                onSync={() => void syncNow()}
              />
            </View>

            <View style={styles.footerCard}>
              <Pressable
                onPress={() => void checkUpdate()}
                accessibilityRole="button"
                style={({ pressed }) => [styles.footerRow, pressed && { backgroundColor: colors.panel }]}
              >
                <Ionicons name="cloud-download-outline" size={18} color={colors.muted} />
                <Text style={styles.footerLabel}>{t("Version")}</Text>
                <Text style={styles.footerValue}>
                  {checking ? t("Checking") : appVersion()}
                </Text>
                <Ionicons name="chevron-forward" size={15} color={colors.faint} />
              </Pressable>
              <View style={styles.hairline} />
              <Pressable
                onPress={confirmLogout}
                accessibilityRole="button"
                style={({ pressed }) => [styles.footerRow, pressed && { backgroundColor: colors.panel }]}
              >
                <Ionicons name="log-out-outline" size={18} color={colors.rejected} />
                <Text style={[styles.footerLabel, { color: colors.rejected }]}>
                  {t("Log out")}
                </Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

// A row in the panel. Without `onPress` it is information, not a control
// (the phone number on file), so it gets no chevron and nothing to press.
function MenuRow({
  icon,
  label,
  value,
  onPress,
  last,
  chevron = true,
  danger = false,
  control = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value?: React.ReactNode;
  onPress?: () => void;
  last?: boolean;
  chevron?: boolean;
  /** An emergency action: the icon carries the warning colour. */
  danger?: boolean;
  /**
   * A control inside the row (a switch) is its own accessibility element, so the
   * row must not swallow it into one grouped "text" element.
   */
  control?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();
  const content = (
    <>
      <View style={[styles.rowIcon, danger && { backgroundColor: colors.rejectedSoft }]}>
        <Ionicons name={icon} size={17} color={danger ? colors.rejected : colors.primary} />
      </View>
      <Text style={styles.rowLabel}>{label}</Text>
      {value ?? null}
      {chevron ? <Ionicons name="chevron-forward" size={16} color={colors.faint} /> : null}
    </>
  );

  if (!onPress) {
    return (
      <View
        style={[styles.row, !last && styles.rowLine]}
        accessible={!control}
        accessibilityRole={control ? undefined : "text"}
      >
        {content}
      </View>
    );
  }

  return (
    <BouncyCard
      onPress={onPress}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.row,
        !last && styles.rowLine,
        pressed && { backgroundColor: colors.panel },
      ]}
    >
      {content}
    </BouncyCard>
  );
}

// The system's "reduce motion" switch is read once, in lib/useReduceMotion, so
// every animation in the app answers to the same preference.
const makeStyles = ({ colors, type }: ThemeScale) =>
  StyleSheet.create({
    host: { flex: 1 },
    backdrop: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: colors.scrim,
    },
    panel: {
      position: "absolute",
      top: 0,
      bottom: 0,
      left: 0,
      backgroundColor: colors.page,
      boxShadow: shadow.panel,
    },
  
    top: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
    brandRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
    markText: { color: colors.ink, fontSize: 16, fontWeight: "600", fontStyle: "italic", lineHeight: 20 },
    logoImage: { width: 32, height: 32, marginRight: 8 },
    logoText: { color: colors.ink, fontSize: 14, fontWeight: "600" },
    brandTitle: { color: colors.ink, fontSize: 15, fontWeight: "600", lineHeight: 18 },
    brandSub: { color: colors.muted, fontSize: 11, lineHeight: 14 },
    close: { padding: 4 },
  
    userCard: {
      marginTop: spacing.lg,
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      padding: spacing.md,
    },
    avatar: {
      width: 40,
      height: 40,
      borderRadius: radius.full,
      backgroundColor: colors.primarySoft,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarText: { color: colors.primaryDark, fontSize: 16, fontWeight: "700" },
    userName: { fontSize: 15, fontWeight: "600", color: colors.ink },
    userMeta: { ...type.caption, marginTop: 2 },
  
    scroll: { flex: 1 },
    scrollContent: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.lg },
  
    // Today's numbers: the same divided strip as Home, one step smaller.
    stats: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      overflow: "hidden",
      paddingTop: spacing.md,
      marginBottom: 0,
    },
    statsTitle: { ...type.label, fontSize: 12, paddingHorizontal: spacing.md },
    statsRow: { flexDirection: "row", marginTop: 2 },
    statWrap: { flex: 1 },

    // Section label above a group of cards: small, quiet, and marked as a
    // heading so a screen reader can jump between the groups.
    sectionLabel: {
      ...type.label,
      fontSize: 11,
      letterSpacing: 0.8,
      textTransform: "uppercase",
      color: colors.muted,
      marginTop: spacing.lg,
      marginBottom: 6,
      marginLeft: 2,
    },

    card: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: spacing.md,
      minHeight: 52,
    },
    rowLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    rowIcon: {
      width: 28,
      height: 28,
      borderRadius: 8,
      backgroundColor: colors.primarySoft,
      alignItems: "center",
      justifyContent: "center",
    },
    rowLabel: { flex: 1, fontSize: 15, fontWeight: "500", color: colors.ink },
    rowValue: { fontSize: 13, fontWeight: "600", color: colors.primary },
    // A passive readout (a phone number): same weight as a value, no accent.
    rowMuted: { fontSize: 13, color: colors.muted, fontVariant: ["tabular-nums"] },
    countPill: {
      minWidth: 22,
      height: 22,
      paddingHorizontal: 7,
      borderRadius: 11,
      backgroundColor: colors.primarySoft,
      alignItems: "center",
      justifyContent: "center",
    },
    countText: { fontSize: 12, fontWeight: "700", color: colors.primaryDark },
  
    footer: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: 10 },
    footerCard: {
      backgroundColor: colors.card,
      borderRadius: radius.md,
      borderCurve: "continuous",
      overflow: "hidden",
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: spacing.md,
      minHeight: 48,
    },
    footerLabel: { flex: 1, fontSize: 14, color: colors.ink },
    footerValue: { fontSize: 13, color: colors.muted, fontVariant: ["tabular-nums"] },
    hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
});
