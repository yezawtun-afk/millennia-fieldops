// Read helpers that talk to Supabase.
import { supabase, PHOTO_BUCKET } from "./supabase";
import type {
  AppNotification,
  FieldRecord,
  FieldTask,
  RecordStatus,
  RecordType,
  Zone,
} from "./types";

const RECORD_SELECT =
  "*, zone:zones ( id, name ), submitter:profiles!records_submitted_by_fkey ( id, full_name ), completer:profiles!records_completed_by_fkey ( id, full_name ), assignee:profiles!records_assigned_to_fkey ( id, full_name ), closer:profiles!records_closed_by_fkey ( id, full_name )";

export async function fetchZones(): Promise<Zone[]> {
  const { data, error } = await supabase.from("zones").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data as Zone[]) ?? [];
}

// A field worker's own reports plus the jobs a supervisor has assigned to them.
// The two sets are disjoint in practice (you are rarely assigned your own
// hazard), but the query does not assume that.
export async function fetchMyRecords(userId: string): Promise<FieldRecord[]> {
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .or(`submitted_by.eq.${userId},assigned_to.eq.${userId}`)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// ---- Side panel counts ----------------------------------------------------
// Three numbers for the side panel: what I captured today, how much of my work
// is still waiting for a supervisor, and the hazard jobs assigned to me that
// are not done. One narrow read with no joins - the panel opens often and must
// never feel heavy.
//
// "Captured today" follows created_at, when the record reached the server, so
// something captured offline today counts on the day it uploads. Mixing the
// phone's queue into this number would put two clocks under one label.
export interface SidebarSummary {
  capturedToday: number;
  waitingReview: number;
  completedToday: number;
  assigned: number;
}

interface SummaryRow {
  submitted_by: string | null;
  assigned_to: string | null;
  completed_by: string | null;
  status: RecordStatus;
  type: RecordType;
  created_at: string;
  completed_at: string | null;
  closed_at: string | null;
}

interface TaskSummaryRow {
  assigned_to: string | null;
  completed_by: string | null;
  completed_at: string | null;
  closed_at: string | null;
}

export async function fetchSidebarSummary(userId: string): Promise<SidebarSummary> {
  const { data, error } = await supabase
    .from("records")
    .select(
      "submitted_by, assigned_to, completed_by, status, type, created_at, completed_at, closed_at"
    )
    .or(`submitted_by.eq.${userId},assigned_to.eq.${userId}`);
  if (error) throw new Error(error.message);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const summary = ((data ?? []) as SummaryRow[]).reduce<SidebarSummary>(
    (acc, row) => {
      if (row.submitted_by === userId) {
        if (row.status === "pending") acc.waitingReview += 1;
        if (new Date(row.created_at) >= startOfDay) acc.capturedToday += 1;
      }
      // The same rule the app uses for "Assigned tasks": a job is mine to fix
      // until it is fixed or closed. Re-assigning it moves it to someone else.
      if (
        row.assigned_to === userId &&
        row.status === "approved" &&
        !row.completed_at &&
        !row.closed_at
      ) {
        acc.assigned += 1;
      }
      // Work this person finished today, whichever job it was.
      if (row.completed_by === userId && row.completed_at) {
        if (new Date(row.completed_at) >= startOfDay) acc.completedToday += 1;
      }
      return acc;
    },
    { capturedToday: 0, waitingReview: 0, completedToday: 0, assigned: 0 }
  );

  // Standalone tasks are assigned work too. A project that has not run
  // 16_tasks.sql has no table, so a failure here must not take the panel down.
  const { data: taskRows } = await supabase
    .from("tasks")
    .select("assigned_to, completed_by, completed_at, closed_at")
    .or(`assigned_to.eq.${userId},completed_by.eq.${userId}`);

  for (const row of (taskRows ?? []) as TaskSummaryRow[]) {
    if (row.assigned_to === userId && !row.completed_at && !row.closed_at) {
      summary.assigned += 1;
    }
    if (row.completed_by === userId && row.completed_at) {
      if (new Date(row.completed_at) >= startOfDay) summary.completedToday += 1;
    }
  }

  return summary;
}

export async function fetchRecord(id: string): Promise<FieldRecord | null> {
  const { data, error } = await supabase.from("records").select(RECORD_SELECT).eq("id", id).single();
  if (error) return null;
  return data as unknown as FieldRecord;
}

// ---- Standalone tasks -----------------------------------------------------
// Work a supervisor wrote down with no record behind it. The phone reads and
// finishes tasks; creating and verifying them happens on the website.
const TASK_SELECT =
  "*, zone:zones ( id, name ), assignee:profiles!tasks_assigned_to_fkey ( id, full_name )";

// The tasks this worker holds and has not finished. Closed ones are left out:
// they are history, and the phone has no archive screen.
export async function fetchMyTasks(userId: string): Promise<FieldTask[]> {
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_SELECT)
    .eq("assigned_to", userId)
    .is("closed_at", null)
    .order("due_on", { ascending: true, nullsFirst: false });
  if (error) {
    // A project that has not run 16_tasks.sql yet has no table. The phone must
    // still work, so an empty list is the honest answer.
    if (error.code === "PGRST205" || error.code === "42P01") return [];
    throw new Error(error.message);
  }
  return (data as unknown as FieldTask[]) ?? [];
}

export async function fetchTask(id: string): Promise<FieldTask | null> {
  const { data, error } = await supabase.from("tasks").select(TASK_SELECT).eq("id", id).single();
  if (error) return null;
  return data as unknown as FieldTask;
}

export async function completeTask(
  id: string,
  note: string | null,
  photoPaths: string[]
): Promise<{ error?: string }> {
  const { error } = await supabase.rpc("complete_task", {
    p_task_id: id,
    p_note: note,
    p_photos: photoPaths,
  });
  return error ? { error: error.message } : {};
}

// The finish screen works on a record shape: a task already has the work
// columns, so the empty record fields are filled with the honest defaults
// (a task has no observation, no severity and no before photo).
export function taskAsRecord(task: FieldTask): FieldRecord {
  return {
    ...task,
    observed_date: task.created_at,
    latitude: null,
    longitude: null,
    photos: [],
    status: "approved",
    supervisor_feedback: null,
    species_name: null,
    growth_stage: null,
    health_condition: null,
    estimated_count: null,
    hazard_type: null,
    severity: null,
    reading_type: null,
    reading_value: null,
    reading_unit: null,
    submitted_by: task.created_by,
    reviewed_by: null,
    reviewed_at: null,
    completion_note: task.completion_note,
    completion_photos: task.completion_photos,
  };
}

// Every record for the site map. The database lets any active account read all
// records and zones (policies records_select / zones_select), so a field worker
// sees the same picture as a supervisor - only the actions differ.
export async function fetchAllRecords(): Promise<FieldRecord[]> {
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// ---- Supervisor review ----------------------------------------------------
// Supervisors and administrators may read every record and update the review
// fields (policies records_select / records_update_reviewer). The database
// trigger notify_on_review then tells the field worker.
export async function fetchPendingRecords(): Promise<FieldRecord[]> {
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// ---- Who to call -----------------------------------------------------------
// The people who can answer a question about the site. Read from their
// accounts rather than from a number typed into the app, so it follows a
// change of supervisor. The profiles policy lets any active user read names
// and phone numbers, which is what makes this possible without a new table.
export interface SupervisorContact {
  id: string;
  full_name: string;
  phone: string;
}

export async function fetchSiteSupervisors(): Promise<SupervisorContact[]> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, phone")
    .eq("role", "supervisor")
    .eq("is_active", true)
    .not("phone", "is", null)
    .order("full_name");
  if (error) throw new Error(error.message);

  // A row without a usable number is not a call target.
  return ((data ?? []) as { id: string; full_name: string; phone: string | null }[]).filter(
    (row): row is SupervisorContact => Boolean(row.phone && row.phone.trim())
  );
}

// Just the number, for the "waiting for review" shortcut on Home.
export async function countPendingReviews(): Promise<number> {
  const { count, error } = await supabase
    .from("records")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function reviewRecord(
  id: string,
  decision: "approved" | "rejected",
  feedback: string
): Promise<void> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("You need to be signed in to review a record.");

  const { error } = await supabase
    .from("records")
    .update({
      status: decision,
      supervisor_feedback: feedback.trim() || null,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

// The columns a notification needs from the record it points at.
type NotificationRecord = {
  id: string;
  status: RecordStatus;
  title: string;
  supervisor_feedback: string | null;
};

export async function fetchNotifications(userId: string): Promise<AppNotification[]> {
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);

  const rows = (data as AppNotification[]) ?? [];

  // A notification says what happened, never what to do about it: the review
  // status and the supervisor's comment live on the record. One extra read
  // fills both in, so the list can lift a rejected report to the top with the
  // reason attached instead of showing it as one more line in the diary.
  const ids = [...new Set(rows.map((row) => row.record_id).filter((id): id is string => !!id))];
  if (ids.length > 0) {
    const { data: records } = await supabase
      .from("records")
      .select("id, status, title, supervisor_feedback")
      .in("id", ids);
    const byId = new Map(
      ((records ?? []) as NotificationRecord[]).map((record) => [record.id, record] as const)
    );
    for (const row of rows) {
      const record = row.record_id ? byId.get(row.record_id) : undefined;
      if (!record) continue;
      row.record_status = record.status;
      row.record_title = record.title;
      row.supervisor_feedback = record.supervisor_feedback;
    }
  }

  return rows;
}

// Turns stored photo paths into temporary signed URLs for display.
export async function signPhotoUrls(paths: string[]): Promise<string[]> {
  if (paths.length === 0) return [];
  const { data, error } = await supabase.storage
    .from("record-photos")
    .createSignedUrls(paths, 60 * 60);
  if (error || !data) return [];
  return data.map((item) => item.signedUrl).filter((url): url is string => Boolean(url));
}

// Deletes one of your own records. The database only allows this while the
// record is still 'pending' (policy records_delete_own_pending), so a record
// that a supervisor already reviewed is safe from the field app.
export async function deleteRecord(id: string, photos: string[] = []): Promise<void> {
  // Row first: if the delete is refused (the record was reviewed), nothing has
  // been removed. Clearing the files first would leave a record pointing at
  // photos that no longer exist.
  const { error } = await supabase.from("records").delete().eq("id", id);
  if (error) throw new Error(error.message);

  // Photos second, best effort: an orphaned file is harmless, a broken
  // reference is not.
  if (photos.length > 0) {
    try {
      await supabase.storage.from(PHOTO_BUCKET).remove(photos);
    } catch {
      // ignore
    }
  }
}

// ---- Finishing a hazard job ------------------------------------------------
// The database function is the gatekeeper: it checks that the caller submitted
// the record, that it is an approved hazard, and that it is not already done.
// The app only sends the note and the paths of photos that were already
// uploaded to the worker's own folder (see lib/upload.ts).
export async function completeRecord(
  id: string,
  note: string | null,
  photoPaths: string[]
): Promise<{ error?: string }> {
  const { error } = await supabase.rpc("complete_record", {
    p_record_id: id,
    p_note: note,
    p_photos: photoPaths,
  });
  return error ? { error: error.message } : {};
}

// ---- Phone sign-in --------------------------------------------------------
// Supabase Auth only knows email addresses (its phone provider needs a paid SMS
// provider and a one-time code). The web dashboard exposes
// POST /api/auth/login, which turns "phone + password" into a normal session;
// the app then stores the tokens with supabase.auth.setSession.
//
// EXPO_PUBLIC_WEB_URL is baked into the JavaScript bundle, so changing it means
// rebuilding or publishing an update.
const DEFAULT_WEB_URL = "https://millennia-fieldops-rewrite.vercel.app";

export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? DEFAULT_WEB_URL).replace(/\/+$/, "");

export interface PhoneSignInResult {
  access_token?: string;
  refresh_token?: string;
  error?: string;
  code?: "pending" | "declined" | "inactive";
}

export async function signInWithPhone(
  identifier: string,
  password: string
): Promise<PhoneSignInResult> {
  let response: Response;
  try {
    response = await fetch(`${WEB_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password }),
    });
  } catch {
    return {
      error: "Could not reach the server. Check your internet connection and try again.",
    };
  }

  try {
    return (await response.json()) as PhoneSignInResult;
  } catch {
    return { error: "The server sent an unexpected answer. Try again in a moment." };
  }
}

// ---- Account requests -----------------------------------------------------
// The request is created by the web dashboard, not by the app, so it needs no
// email confirmation and always starts as pending. Phone is required; email is
// optional and a placeholder is generated on the server when it is empty.
export interface AccountRequestInput {
  full_name: string;
  phone: string;
  email?: string;
  password: string;
}

export async function requestAccount(
  input: AccountRequestInput
): Promise<{ ok?: boolean; error?: string }> {
  let response: Response;
  try {
    response = await fetch(`${WEB_URL}/api/auth/request-account`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    return {
      error: "Could not reach the server. Check your internet connection and try again.",
    };
  }

  let payload: { ok?: boolean; error?: string } = {};
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    // fall through to the generic message
  }

  if (!response.ok || !payload.ok) {
    return { error: payload.error ?? "Could not send the request. Try again in a moment." };
  }
  return { ok: true };
}

// ---- Own profile ----------------------------------------------------------
// Nothing on your own profile is editable from the app. Name and phone are
// changed by an administrator or supervisor on the web Accounts page, and the
// password is reset there too. The database enforces the same rule.
