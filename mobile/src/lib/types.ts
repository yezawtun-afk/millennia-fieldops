// Shared types, matching the Supabase database.

export type UserRole = "field_worker" | "supervisor" | "admin";
export type RecordType = "flora" | "soil_water" | "hazard";
export type RecordStatus = "pending" | "approved" | "rejected";
export type HazardSeverity = "low" | "medium" | "critical";
export type AccountStatus = "pending" | "approved" | "declined";

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  // Optional: a database that has not re-run 01_schema.sql does not return
  // them, and a missing status means the account is approved (as before).
  phone?: string | null;
  status?: AccountStatus | null;
}

export interface Zone {
  id: string;
  name: string;
  description: string | null;
  color: string;
  center_lat: number;
  center_lng: number;
  radius_m: number;
}

export interface FieldRecord {
  id: string;
  type: RecordType;
  title: string;
  zone_id: string | null;
  observed_date: string;
  latitude: number | null;
  longitude: number | null;
  photos: string[];
  notes: string | null;
  status: RecordStatus;
  supervisor_feedback: string | null;

  species_name: string | null;
  growth_stage: string | null;
  health_condition: string | null;
  estimated_count: number | null;

  hazard_type: string | null;
  severity: HazardSeverity | null;

  reading_type: string | null;
  reading_value: number | null;
  reading_unit: string | null;

  submitted_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;

  // Set when the worker marks an approved hazard as done
  // (supabase/12_job_completion.sql). Approval and completion are separate:
  // status stays "approved" after the work is finished.
  completed_at?: string | null;
  completed_by?: string | null;
  completion_note?: string | null;
  completion_photos?: string[];

  // The repair loop (supabase/13_remediation.sql). A supervisor assigns the
  // work, the worker fixes it, then a supervisor verifies and closes it.
  assigned_to?: string | null;
  assigned_by?: string | null;
  assigned_at?: string | null;
  priority?: RemediationPriority | null;
  due_on?: string | null;
  // What the assigned worker should do (supabase/17_work_instructions.sql).
  work_instructions?: string | null;
  closed_at?: string | null;
  closed_by?: string | null;
  close_note?: string | null;
  reopened_at?: string | null;
  reopen_reason?: string | null;
  previous_attempts?: PreviousAttempt[];

  zone?: { id: string; name: string } | null;
  submitter?: { id: string; full_name: string } | null;
  completer?: { id: string; full_name: string } | null;
  assignee?: { id: string; full_name: string } | null;
  closer?: { id: string; full_name: string } | null;
}

export type RemediationPriority = "low" | "medium" | "high";

export interface PreviousAttempt {
  note: string | null;
  photos: string[];
  completed_at: string | null;
  completed_by: string | null;
  close_note: string | null;
  closed_at: string | null;
  reason: string | null;
}

// A standalone task (supabase/16_tasks.sql): work with no source record. The
// phone only shows it and finishes it; supervisors create and verify tasks on
// the website.
export interface FieldTask {
  id: string;
  title: string;
  notes: string | null;
  // What the assigned worker should do (supabase/17_work_instructions.sql).
  work_instructions: string | null;
  type: RecordType;
  zone_id: string | null;
  priority: RemediationPriority;
  due_on: string | null;
  created_by: string;
  created_at: string;

  assigned_to: string | null;
  assigned_by: string | null;
  assigned_at: string | null;

  completed_at: string | null;
  completed_by: string | null;
  completion_note: string | null;
  completion_photos: string[];

  closed_at: string | null;
  closed_by: string | null;
  close_note: string | null;

  reopened_at: string | null;
  reopen_reason: string | null;
  previous_attempts: PreviousAttempt[];

  zone?: { id: string; name: string } | null;
  assignee?: { id: string; full_name: string } | null;
}

export interface AppNotification {
  id: string;
  user_id: string;
  record_id: string | null;
  task_id?: string | null;
  message: string;
  kind: string;
  read_at: string | null;
  created_at: string;

  // Filled in by fetchNotifications from the linked record. A notification says
  // what happened; the record says whether there is anything to do about it,
  // which is what the list sorts on.
  record_status?: RecordStatus | null;
  record_title?: string | null;
  supervisor_feedback?: string | null;
}

// What we store locally (in SQLite) before a record is uploaded.
export interface OutboxRecord {
  localId: string;
  type: RecordType;
  title: string;
  zone_id: string | null;
  observed_date: string;
  latitude: number | null;
  longitude: number | null;
  /** Reported GPS accuracy in metres; null for older drafts or an unknown fix. */
  gps_accuracy?: number | null;
  notes: string | null;
  photos: string[]; // local file:// URIs

  species_name: string | null;
  growth_stage: string | null;
  health_condition: string | null;
  estimated_count: number | null;

  hazard_type: string | null;
  severity: HazardSeverity | null;

  reading_type: string | null;
  reading_value: number | null;
  reading_unit: string | null;
}

// Local queue state. A draft is unfinished work that is never uploaded until
// the user completes it; pending/error are finished records waiting to upload.
export type OutboxStatus = "draft" | "pending" | "error";

export interface OutboxRow {
  localId: string;
  payload: OutboxRecord;
  status: OutboxStatus;
  error: string | null;
  createdAt: string;
}
