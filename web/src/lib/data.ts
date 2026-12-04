// Read helpers used by the dashboard pages.
import "server-only";
import { createClient } from "./supabase/server";
import type { AuditLog, FieldRecord, FieldTask, News, Profile, Zone } from "./types";

const RECORD_SELECT = `
  *,
  zone:zones ( id, name ),
  submitter:profiles!records_submitted_by_fkey ( id, full_name ),
  reviewer:profiles!records_reviewed_by_fkey ( id, full_name ),
  completer:profiles!records_completed_by_fkey ( id, full_name ),
  assignee:profiles!records_assigned_to_fkey ( id, full_name ),
  closer:profiles!records_closed_by_fkey ( id, full_name )
`;

// The records table prints a fixed handful of columns, so it asks for those and
// the three people it can name. The full row carries notes, audit ids, every
// photo path and two more profile joins the list never renders - multiplied by
// 50 rows every ten seconds.
const RECORD_LIST_SELECT = `
  id, type, title, status, severity, observed_date, due_on,
  completed_at, closed_at, assigned_to, species_name, hazard_type,
  reading_type, reading_value, reading_unit, photos, completion_photos,
  previous_attempts,
  zone:zones ( id, name ),
  submitter:profiles!records_submitted_by_fkey ( id, full_name ),
  assignee:profiles!records_assigned_to_fkey ( id, full_name )
`;

// The overview reads every record for its rates and charts, so it asks for the
// columns those sums need and nothing else. The four profile joins and the
// notes, photos and audit columns on RECORD_SELECT more than double the payload
// for data this page never renders.
const OVERVIEW_SELECT = `
  id, type, title, status, severity, created_at, reviewed_at,
  completed_at, closed_at, assigned_to, zone_id, hazard_type,
  latitude, longitude, reading_type, reading_value, reading_unit,
  zone:zones ( id, name )
`;

export type OverviewRecord = Pick<
  FieldRecord,
  | "id"
  | "type"
  | "title"
  | "status"
  | "severity"
  | "created_at"
  | "reviewed_at"
  | "completed_at"
  | "closed_at"
  | "assigned_to"
  | "zone_id"
  | "hazard_type"
  | "latitude"
  | "longitude"
  | "reading_type"
  | "reading_value"
  | "reading_unit"
> & {
  zone?: { id: string; name: string } | null;
};

// One row of the records table (lib/data.ts RECORD_LIST_SELECT).
export type RecordListRow = Pick<
  FieldRecord,
  | "id"
  | "type"
  | "title"
  | "status"
  | "severity"
  | "observed_date"
  | "due_on"
  | "completed_at"
  | "closed_at"
  | "assigned_to"
  | "species_name"
  | "hazard_type"
  | "reading_type"
  | "reading_value"
  | "reading_unit"
  | "photos"
  | "completion_photos"
  | "previous_attempts"
> & {
  zone?: { id: string; name: string } | null;
  submitter?: { id: string; full_name: string } | null;
  assignee?: { id: string; full_name: string } | null;
};

// The records table shows this many rows at a time. A page keeps the server
// render, the ten-second refresh and the browser small no matter how long the
// log gets.
export const RECORD_PAGE_SIZE = 50;

export interface RecordFilters {
  q?: string;
  type?: string;
  status?: string;
  severity?: string;
  zoneId?: string;
  /**
   * Work-order state. "open" = still to do, "verify" = finished but not yet
   * verified, "done" = verified and closed. Each one is a stage of the same
   * approved record, so it implies the approved status; it no longer replaces
   * the type filter, because all three types can carry field work.
   */
  completion?: string;
  /** ISO timestamps for the first and last moment of the chosen local days. */
  dateFrom?: string;
  dateTo?: string;
}

// The three stages of the repair loop, in one place so the list, the counts and
// the export cannot drift apart. Rejected hazards never enter the loop.
function isWorkStage(completion: string | undefined): completion is "open" | "verify" | "done" {
  return completion === "open" || completion === "verify" || completion === "done";
}

// PostgREST reads the inside of an `or=` filter as syntax, so commas,
// parentheses and quotes in a search term have to be quoted and escaped or the
// whole request fails.
function quoteFilterValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Every record query applies the same URL filters. Keeping the builder in one
// place stops the list, the count and the export disagreeing about what a
// filter means. The types are only the methods used here: PostgREST's builder
// is generic per column, and the result keeps its own type through the cast.
type RecordQuery = {
  eq: (column: string, value: string) => RecordQuery;
  is: (column: string, value: null) => RecordQuery;
  not: (column: string, operator: "is", value: null) => RecordQuery;
  gte: (column: string, value: string) => RecordQuery;
  lte: (column: string, value: string) => RecordQuery;
  or: (filter: string) => RecordQuery;
};

function applyRecordFilters<T>(query: T, filters: RecordFilters): T {
  let next = query as unknown as RecordQuery;

  if (isWorkStage(filters.completion)) {
    // A work stage belongs to an approved record of any type, so the status
    // filter is implied. The type filter still narrows it (for example "flora
    // surveys still to do").
    next = next.eq("status", "approved");
    if (filters.type) next = next.eq("type", filters.type);
    if (filters.completion === "open") {
      next = next.is("completed_at", null).is("closed_at", null);
    } else if (filters.completion === "verify") {
      next = next.not("completed_at", "is", null).is("closed_at", null);
    } else {
      next = next.not("closed_at", "is", null);
    }
  } else {
    if (filters.type) next = next.eq("type", filters.type);
    if (filters.status) next = next.eq("status", filters.status);
  }
  if (filters.severity) next = next.eq("severity", filters.severity);
  if (filters.zoneId) next = next.eq("zone_id", filters.zoneId);
  if (filters.dateFrom) next = next.gte("observed_date", filters.dateFrom);
  if (filters.dateTo) next = next.lte("observed_date", filters.dateTo);
  if (filters.q) {
    const term = quoteFilterValue(`%${filters.q}%`);
    next = next.or(
      [
        `title.ilike.${term}`,
        `species_name.ilike.${term}`,
        `hazard_type.ilike.${term}`,
        `reading_type.ilike.${term}`,
        `notes.ilike.${term}`,
      ].join(",")
    );
  }

  return next as unknown as T;
}

// Builds the shared query used by the export files.
export async function queryRecords(filters: RecordFilters = {}): Promise<FieldRecord[]> {
  const supabase = await createClient();
  const query = applyRecordFilters(
    supabase.from("records").select(RECORD_SELECT),
    filters
  )
    .order("created_at", { ascending: false })
    .limit(1000);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// The site map draws a dot, a colour and a popup, then filters the dots in the
// browser. It never opens a photo, a repair attempt or a review trail, so the
// full RECORD_SELECT (notes, every photo path, four profile joins) is payload
// the map throws away on every ten-second refresh.
const MAP_SELECT = `
  id, type, title, status, severity, zone_id, observed_date,
  completed_at, closed_at, latitude, longitude,
  species_name, hazard_type, reading_type, notes,
  zone:zones ( id, name )
`;

export type MapRecord = Pick<
  FieldRecord,
  | "id"
  | "type"
  | "title"
  | "status"
  | "severity"
  | "zone_id"
  | "observed_date"
  | "completed_at"
  | "closed_at"
  | "latitude"
  | "longitude"
  | "species_name"
  | "hazard_type"
  | "reading_type"
  | "notes"
> & {
  zone?: { id: string; name: string } | null;
};

export async function queryMapRecords(filters: RecordFilters = {}): Promise<MapRecord[]> {
  const supabase = await createClient();
  const query = applyRecordFilters(supabase.from("records").select(MAP_SELECT), filters)
    .order("created_at", { ascending: false })
    .limit(1000);

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data as unknown as MapRecord[]) ?? [];
}

// One page of the records table, plus the exact total behind the pager. The
// order follows observed_date because that is the date the table prints; the
// submission time only breaks ties.
export async function queryRecordList(
  filters: RecordFilters = {},
  page = 1
): Promise<{ rows: RecordListRow[]; total: number }> {
  const supabase = await createClient();
  const from = (page - 1) * RECORD_PAGE_SIZE;
  const { data, error, count } = await applyRecordFilters(
    supabase.from("records").select(RECORD_LIST_SELECT, { count: "exact" }),
    filters
  )
    .order("observed_date", { ascending: false })
    .order("created_at", { ascending: false })
    // A final tiebreaker keeps a page boundary stable when two records share a
    // day and a second.
    .order("id", { ascending: true })
    .range(from, from + RECORD_PAGE_SIZE - 1);

  if (error) throw new Error(error.message);
  return { rows: (data as unknown as RecordListRow[]) ?? [], total: count ?? 0 };
}

// The same cap, a narrower row: the overview's rates, charts, map pins and
// zone counts all work from these fields.
export async function queryOverviewRecords(): Promise<OverviewRecord[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("records")
    .select(OVERVIEW_SELECT)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data as unknown as OverviewRecord[]) ?? [];
}

// Exact counts, so the dashboard figures do not depend on the 1000-row cap.
export async function countRecords(filters: RecordFilters = {}): Promise<number> {
  const supabase = await createClient();
  const query = applyRecordFilters(
    supabase.from("records").select("id", { count: "exact", head: true }),
    filters
  );

  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

// The oldest records still waiting, for the dashboard review queue.
export async function getPendingQueue(limit = 3): Promise<FieldRecord[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// The records a supervisor should look at before anything else: pending
// hazards rated critical, oldest first. Severity only exists on hazards, so
// this list is hazard-only by design.
export async function getUrgentQueue(limit = 3): Promise<FieldRecord[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .eq("status", "pending")
    .eq("type", "hazard")
    .eq("severity", "critical")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

export async function getRecord(id: string): Promise<FieldRecord | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("records").select(RECORD_SELECT).eq("id", id).single();
  if (error) return null;
  return data as unknown as FieldRecord;
}

export async function getZones(): Promise<Zone[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("zones").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data as Zone[]) ?? [];
}

// The account directory prints a name, a contact line, a role, a status and the
// request dates. It never reads the decision note or the reviewer id, so the
// page asks for the columns it draws instead of the whole profile.
export async function getUsers(): Promise<Profile[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, email, role, is_active, created_at, phone, status, requested_at")
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data as Profile[]) ?? [];
}

// Names for a small set of ids, used to label the people who made repair
// attempts that were sent back. A missing id (a deleted account) is simply
// absent from the map; the caller falls back to a generic label.
export async function getProfileNames(ids: string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return {};

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name")
    .in("id", unique);
  if (error) throw new Error(error.message);

  const names: Record<string, string> = {};
  for (const row of (data as Pick<Profile, "id" | "full_name">[]) ?? []) {
    names[row.id] = row.full_name;
  }
  return names;
}

// Only an active, approved field worker can be handed remediation work: the
// database function enforces the same rule, so the picker and the rule agree.
// The pickers and the work card print a name and nothing else.
export async function getFieldWorkers(): Promise<Pick<Profile, "id" | "full_name">[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "field_worker")
    .eq("is_active", true)
    .eq("status", "approved")
    .order("full_name");
  if (error) throw new Error(error.message);
  return (data as Pick<Profile, "id" | "full_name">[]) ?? [];
}

// The supervisor's repair queue: finished work waiting for a decision, oldest
// finish first, so nothing sits unverified while newer work jumps ahead.
export async function getVerificationQueue(limit = 4): Promise<FieldRecord[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("records")
    .select(RECORD_SELECT)
    .eq("status", "approved")
    .not("completed_at", "is", null)
    .is("closed_at", null)
    .order("completed_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data as unknown as FieldRecord[]) ?? [];
}

// How many finished jobs are waiting for a supervisor, across every type. The
// dashboard hint uses this so a re-test or a survey is counted like a repair.
export async function countAwaitingVerification(): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("records")
    .select("id", { count: "exact", head: true })
    .eq("status", "approved")
    .not("completed_at", "is", null)
    .is("closed_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export interface RemediationCounts {
  /** Open approved hazards with nobody assigned. */
  unassigned: number;
  /** Assigned, not yet fixed. */
  assigned: number;
  /** Fixed, waiting for a supervisor to verify. */
  awaiting: number;
  /** Past the due date and not closed. */
  overdue: number;
}

// Four small head-counts for the dashboard block. They are separate queries so
// the numbers stay exact beyond the 1000-row read cap.
export async function countRemediation(): Promise<RemediationCounts> {
  const supabase = await createClient();
  const openHazard = () =>
    supabase
      .from("records")
      .select("id", { count: "exact", head: true })
      .eq("type", "hazard")
      .eq("status", "approved")
      .is("closed_at", null);

  const today = new Date().toISOString().slice(0, 10);

  const [unassigned, assigned, awaiting, overdue] = await Promise.all([
    openHazard().is("assigned_to", null).is("completed_at", null),
    openHazard().not("assigned_to", "is", null).is("completed_at", null),
    openHazard().not("completed_at", "is", null),
    openHazard().lt("due_on", today),
  ]);

  return {
    unassigned: unassigned.count ?? 0,
    assigned: assigned.count ?? 0,
    awaiting: awaiting.count ?? 0,
    overdue: overdue.count ?? 0,
  };
}

// The bell in the top bar. A field worker sees the decisions made on their own
// records; a reviewer sees what has arrived and is waiting for a decision.
// Everything here is data the user is already allowed to read, so the bell adds
// no tables and no policies.
export async function getNews(profile: Profile): Promise<News> {
  const supabase = await createClient();

  if (profile.role === "supervisor" || profile.role === "admin") {
    const [count, latest, queue] = await Promise.all([
      supabase
        .from("records")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("records")
        .select("created_at")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("records")
        .select("id, title, created_at, zone:zones ( name )")
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .limit(3),
    ]);

    const rows =
      (queue.data as unknown as {
        id: string;
        title: string;
        created_at: string;
        zone: { name: string } | null;
      }[]) ?? [];

    return {
      kind: "reviewer",
      pending: count.count ?? 0,
      latestAt: latest.data?.created_at ?? null,
      items: rows.map((row) => ({
        id: row.id,
        title: row.title,
        zoneName: row.zone?.name ?? null,
        createdAt: row.created_at,
      })),
    };
  }

  const [count, latest] = await Promise.all([
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", profile.id)
      .is("read_at", null),
    supabase
      .from("notifications")
      .select("id, record_id, task_id, message, read_at, created_at")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(4),
  ]);

  // A project that has not run 16_tasks.sql yet has no task_id column. PostgREST
  // answers with 42703 (undefined column); fall back to the old shape so the
  // bell keeps working until the file is applied.
  type FeedRow = {
    id: string;
    record_id: string | null;
    task_id?: string | null;
    message: string;
    read_at: string | null;
    created_at: string;
  };

  let rows = (latest.data as unknown as FeedRow[] | null) ?? [];
  if (latest.error?.code === "42703") {
    const fallback = await supabase
      .from("notifications")
      .select("id, record_id, message, read_at, created_at")
      .eq("user_id", profile.id)
      .order("created_at", { ascending: false })
      .limit(4);
    rows = (fallback.data as unknown as FeedRow[] | null) ?? [];
  }

  return {
    kind: "worker",
    unread: count.count ?? 0,
    items: rows.map((row) => ({
      id: row.id,
      recordId: row.record_id,
      taskId: row.task_id ?? null,
      message: row.message,
      readAt: row.read_at,
      createdAt: row.created_at,
    })),
  };
}

export interface AuditQuery {
  action?: string;
  limit?: number;
}

// The log draws a time, a name, an action pill and a summary. The `details`
// JSON and the entity ids can be large and are never rendered, so the page does
// not pay for them.
export type AuditListRow = Pick<
  AuditLog,
  "id" | "actor_name" | "action" | "summary" | "created_at"
>;

// Newest first. Returns a setup flag instead of throwing when the audit table
// has not been created yet, so the page can explain what to run.
export async function getAuditLogs(
  options: AuditQuery = {}
): Promise<{ rows: AuditListRow[]; missingTable: boolean }> {
  const supabase = await createClient();
  let query = supabase
    .from("audit_logs")
    .select("id, actor_name, action, summary, created_at")
    .order("created_at", { ascending: false })
    .limit(options.limit ?? 200);

  if (options.action) query = query.eq("action", options.action);

  const { data, error } = await query;
  if (error) {
    // PostgREST reports an unknown table with PGRST205 or 42P01.
    if (error.code === "PGRST205" || error.code === "42P01") {
      return { rows: [], missingTable: true };
    }
    throw new Error(error.message);
  }
  return { rows: (data as unknown as AuditListRow[]) ?? [], missingTable: false };
}

// ---------------------------------------------------------------------------
// Standalone tasks (supabase/16_tasks.sql)
//
// Work with no source record. The column names mirror the work half of
// records, so the same helpers read both.
// ---------------------------------------------------------------------------
const TASK_SELECT = `
  *,
  zone:zones ( id, name ),
  creator:profiles!tasks_created_by_fkey ( id, full_name ),
  assignee:profiles!tasks_assigned_to_fkey ( id, full_name ),
  completer:profiles!tasks_completed_by_fkey ( id, full_name ),
  closer:profiles!tasks_closed_by_fkey ( id, full_name )
`;

// The board prints a title, a note, a type, a zone, a name, a due date and a
// stage. The full row also carries completion notes, the attempt log and three
// more profile joins that the board never draws.
const TASK_LIST_SELECT = `
  id, title, notes, type, zone_id, assigned_to, due_on,
  completed_at, closed_at, created_at,
  zone:zones ( id, name ),
  assignee:profiles!tasks_assigned_to_fkey ( id, full_name )
`;

export type TaskListRow = Pick<
  FieldTask,
  | "id"
  | "title"
  | "notes"
  | "type"
  | "zone_id"
  | "assigned_to"
  | "due_on"
  | "completed_at"
  | "closed_at"
  | "created_at"
> & {
  zone?: { id: string; name: string } | null;
  assignee?: { id: string; full_name: string } | null;
};

export async function getTasks(): Promise<TaskListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_LIST_SELECT)
    .order("created_at", { ascending: false });
  if (error) {
    // A project that has not run 16_tasks.sql yet has no table. Show an empty
    // board instead of a crashed page.
    if (error.code === "PGRST205" || error.code === "42P01") return [];
    throw new Error(error.message);
  }
  return (data as unknown as TaskListRow[]) ?? [];
}

export async function getTask(id: string): Promise<FieldTask | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("tasks").select(TASK_SELECT).eq("id", id).single();
  if (error) return null;
  return data as unknown as FieldTask;
}

// Tasks the worker holds and has not finished. The phone shows the same list.
export async function countTasksAwaitingVerification(): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true })
    .not("completed_at", "is", null)
    .is("closed_at", null);
  if (error) return 0;
  return count ?? 0;
}
