// Your own account, read-only.
//
// Name, phone, role and status are decided by an administrator or a
// supervisor, so this screen only shows them. The database enforces that:
// protect_columns restores everything a field worker sends to their own row,
// and there is no self-update policy any more. The password is reset from the
// Accounts page on the web dashboard.
import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "../context/AuthContext";
import { useI18n } from "../i18n";
import { formatDate, ROLE_LABELS } from "../lib/format";
import { Card, ListRow, Pill, SectionTitle } from "../components/ui";
import { StorageCard } from "../components/StorageCard";
import { radius, spacing, type ThemeScale } from "../theme";
import { useTheme, useThemedStyles } from "../lib/useTheme";

export function ProfileScreen() {
  const { profile } = useAuth();
  const { t } = useI18n();
  const styles = useThemedStyles(makeStyles);
  const { colors } = useTheme();

  const initial = (profile?.full_name ?? "?").trim().charAt(0).toUpperCase() || "?";
  const role = profile ? t(ROLE_LABELS[profile.role]) : "";
  const status = profile?.status ?? "approved";

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.identity}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <Text style={styles.name}>{profile?.full_name ?? ""}</Text>
        <View style={styles.pills}>
          {role ? (
            <Pill
              label={role}
              color={colors.primaryDark}
              background={colors.primarySoft}
              icon={<Ionicons name="person-outline" size={13} color={colors.primaryDark} />}
            />
          ) : null}
          {status === "approved" ? (
            <Pill
              label={t("Approved")}
              color={colors.approvedInk}
              background={colors.approvedSoft}
              icon={
                <Ionicons name="checkmark-circle" size={13} color={colors.approvedInk} />
              }
            />
          ) : null}
        </View>
      </View>

      <SectionTitle>{t("Account")}</SectionTitle>
      <View style={styles.titleGap} />
      <Card>
        <ListRow title={t("Email")} meta={profile?.email ?? "—"} />
        <ListRow
          title={t("Phone")}
          meta={profile?.phone?.trim() || t("Not set")}
        />
        <ListRow
          title={t("Member since")}
          meta={formatDate(profile?.created_at)}
          last
        />
      </Card>
      <Text style={styles.note}>
        {t("Ask an administrator or supervisor to change your name, phone number or role.")}
      </Text>
      <Text style={styles.note}>
        {t("Your password is reset from the Accounts page on the web dashboard.")}
      </Text>

      <View style={styles.gap} />

      <SectionTitle>{t("On this phone")}</SectionTitle>
      <View style={styles.titleGap} />
      <StorageCard />
    </ScrollView>
  );
}

const makeStyles = ({ colors, type }: ThemeScale) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: colors.page },
    content: {
      padding: spacing.lg,
      paddingTop: spacing.lg,
      paddingBottom: spacing.xxl,
    },

    identity: { alignItems: "center", paddingTop: spacing.sm, paddingBottom: spacing.lg },
    avatar: {
      width: 72,
      height: 72,
      borderRadius: radius.full,
      backgroundColor: colors.primarySoft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: spacing.md,
    },
    avatarText: { fontSize: 28, fontWeight: "700", color: colors.primaryDark },
    name: { ...type.title, fontSize: 22, textAlign: "center" },
    pills: { flexDirection: "row", gap: 6, marginTop: spacing.sm },

    note: { ...type.caption, marginTop: spacing.sm, lineHeight: 17 },
    gap: { height: spacing.xl },
    titleGap: { height: 6 },
  });
