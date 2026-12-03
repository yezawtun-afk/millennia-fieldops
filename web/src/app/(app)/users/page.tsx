import { redirect } from "next/navigation";
import { getProfile } from "@/lib/supabase/server";
import { getUsers } from "@/lib/data";
import { PageHeader } from "@/components/ui";
import { UsersManager } from "@/components/UsersManager";
import { getT } from "@/i18n/server";
import type { Profile } from "@/lib/types";

export default async function UsersPage() {
  const t = await getT();
  const profile = await getProfile();
  if (!profile) redirect("/login");

  const isAdmin = profile.role === "admin";
  if (!isAdmin && profile.role !== "supervisor") {
    return (
      <div>
        <PageHeader title={t("Users")} />
        <p className="text-sm text-muted">
          {t("Only administrators and supervisors can manage field worker accounts.")}
        </p>
      </div>
    );
  }

  // A supervisor only ever sees field workers, and never the approval queue or
  // the create form. The database enforces the same boundary (18_profile_permissions.sql).
  const users = await getUsers();
  const visible = isAdmin ? users : users.filter((user) => user.role === "field_worker");
  const waiting = visible.filter((user) => user.status === "pending").length;

  // A request needs a decision before it needs to be found alphabetically, so
  // the queue sits on top and the settled accounts follow by name.
  const ranked = [...visible].sort(
    (a, b) =>
      directoryRank(a) - directoryRank(b) ||
      a.full_name.localeCompare(b.full_name)
  );

  return (
    <div>
      <PageHeader
        title={isAdmin ? t("Accounts") : t("Field workers")}
        subtitle={
          isAdmin
            ? waiting > 0
              ? t("Review {count} account requests, assign roles, deactivate or delete access.", {
                  count: waiting,
                })
              : t("Approve requests, assign roles, deactivate or delete access.")
            : t(
                "Edit a field worker's name or phone number. An administrator handles roles, approvals and passwords."
              )
        }
      />
      <UsersManager
        initialUsers={ranked}
        currentUserId={profile.id}
        isAdmin={isAdmin}
      />
    </div>
  );
}

// Pending requests first, then active people, then switched-off accounts, then
// declined requests. A missing status is an approved account on an older
// database.
function directoryRank(user: Profile): number {
  const status = user.status ?? "approved";
  if (status === "pending") return 0;
  if (status === "declined") return 3;
  return user.is_active ? 1 : 2;
}
