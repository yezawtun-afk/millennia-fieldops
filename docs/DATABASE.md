# Database design

The backend is a Supabase PostgreSQL project. Rules and structure live in numbered SQL files under [`supabase/`](../supabase), applied in order through the Supabase SQL Editor. Use `tools/bundle-db-sql.ps1` to generate a single fresh-setup file, `supabase/setup_all.sql`; it is not committed.

## SQL files

| File | Purpose | In `setup_all.sql`? |
| --- | --- | --- |
| `01_schema.sql` | Enums, core tables and indexes | Yes |
| `02_policies.sql` | Helper functions and Row Level Security policies | Yes |
| `03_storage.sql` | Private `record-photos` bucket and storage policies | Yes |
| `04_triggers.sql` | New-user profile creation, column protection, review stamping and notifications | Yes |
| `05_seed.sql` | Five Greenridge Site zones (upsert by name) | Yes |
| `06_severity_levels.sql` | Severity option updates | Yes |
| `07_demo_data.sql` | Destructive rebuild of the 70-record demo set | No — optional data script |
| `08_backfill_profiles.sql` | Repairs missing `profiles` rows for older Auth users | No — repair script |
| `09_delete_own_pending.sql` | Lets workers delete their own pending records | Yes |
| `10_audit_logs.sql` | Append-only activity log, triggers and admin-only read policy | Yes |
| `11_zone_control.sql` | Superseded; its rules are already in `01` and `02` | No |
| `12_job_completion.sql` | Early job-completion fields and function | Yes |
| `13_remediation.sql` | Assignment, verification, reopening and attempt history | Yes |
| `14_inti_campus.sql` | Optional INTI campus zones and ten records | No — optional data script |
| `15_field_work.sql` | Extends the work loop to all record types | Yes |
| `16_tasks.sql` | Standalone tasks, task notifications and functions | Yes |
| `17_work_instructions.sql` | Adds mandatory `work_instructions` to assignments | Yes |
| `18_profile_permissions.sql` | Final profile edit permissions and column guards | Yes |

`07_demo_data.sql`, `08_backfill_profiles.sql` and `14_inti_campus.sql` are excluded from the bundle because they change or repair data. Upgrading an existing database uses the idempotent rule files instead; see [DEPLOY.md](DEPLOY.md). Files `15`, `16` and `17` redefine earlier functions, so the final definitions are the ones in `18` plus the latest downstream file in the list.

## Entity-relationship diagram

```mermaid
erDiagram
    auth_users ||--|| profiles : "1 to 1 (id)"
    profiles ||--o{ records : "submits / reviews"
    profiles ||--o{ records : "assigned work"
    profiles ||--o{ tasks : "creates / assigned"
    profiles ||--o{ notifications : "receives"
    zones ||--o{ records : "contains"
    zones ||--o{ tasks : "contains"
    records ||--o{ notifications : "about"
    tasks ||--o{ notifications : "about"

    profiles {
        uuid id PK "references auth.users"
        text full_name
        text email UK
        text phone "E.164, unique when set"
        user_role role
        account_status status
        boolean is_active
        timestamptz requested_at
        uuid decided_by FK
        timestamptz decided_at
        text decision_note
        timestamptz created_at
    }

    zones {
        uuid id PK
        text name UK
        text description
        text color
        double center_lat
        double center_lng
        double radius_m
        timestamptz created_at
    }

    records {
        uuid id PK
        record_type type
        text title
        uuid zone_id FK "null when zone deleted"
        timestamptz observed_date
        double latitude
        double longitude
        jsonb photos "storage paths"
        text notes
        record_status status
        text supervisor_feedback
        text species_name
        text growth_stage
        text health_condition
        int estimated_count
        text hazard_type
        hazard_severity severity
        text reading_type
        double reading_value
        text reading_unit
        uuid submitted_by FK
        uuid reviewed_by FK
        timestamptz reviewed_at
        uuid assigned_to FK
        uuid assigned_by FK
        timestamptz assigned_at
        text work_instructions
        text priority "low|medium|high"
        date due_on
        timestamptz completed_at
        uuid completed_by FK
        text completion_note
        jsonb completion_photos
        timestamptz closed_at
        uuid closed_by FK
        text close_note
        timestamptz reopened_at
        text reopen_reason
        jsonb previous_attempts
        timestamptz created_at
    }

    tasks {
        uuid id PK
        text title
        text notes
        record_type type "label only"
        uuid zone_id FK
        text priority "low|medium|high"
        date due_on
        uuid created_by FK
        timestamptz created_at
        uuid assigned_to FK
        uuid assigned_by FK
        timestamptz assigned_at
        text work_instructions
        timestamptz completed_at
        uuid completed_by FK
        text completion_note
        jsonb completion_photos
        timestamptz closed_at
        uuid closed_by FK
        text close_note
        timestamptz reopened_at
        text reopen_reason
        jsonb previous_attempts
    }

    notifications {
        uuid id PK
        uuid user_id FK
        uuid record_id FK "null for a task notification"
        uuid task_id FK "null for a record notification"
        text message
        text kind
        timestamptz read_at
        timestamptz created_at
    }

    audit_logs {
        bigint id PK
        uuid actor_id FK
        text actor_name "copied at write time"
        text action
        text entity
        uuid entity_id
        text summary
        jsonb details
        timestamptz created_at
    }
```

## Enums and check constraints

| Enum | Values |
| --- | --- |
| `user_role` | `field_worker`, `supervisor`, `admin` |
| `account_status` | `pending`, `approved`, `declined` |
| `record_type` | `flora`, `soil_water`, `hazard` |
| `record_status` | `pending`, `approved`, `rejected` |
| `hazard_severity` | `low`, `medium`, `critical` |

`records.priority` and `tasks.priority` are `text` columns constrained to `low`, `medium` or `high`, so the option list can be widened without a type migration. `profiles.phone` is normalised to E.164 by the apps and checked with `^\+[1-9][0-9]{7,14}$`; a partial unique index allows one account per phone number while permitting `NULL`.

## Tables

- **`profiles`** — one row per Supabase Auth user. Created automatically by the `handle_new_user` trigger (new sign-ups start as `field_worker` with status `pending`); the web dashboard marks accounts it creates as approved. Holds name, email, optional phone, role, active flag, approval status and decision metadata.
- **`zones`** — circular monitoring areas with centre, radius in metres, colour and description. Deleting a zone keeps its records and tasks and sets their `zone_id` to `NULL`.
- **`records`** — every field observation. Type-specific fields for flora, hazard and soil/water share the table; unused columns stay `NULL`. Review fields track the approval decision. Work-order fields track assignment, instructions, priority, due date, completion evidence, closure, reopening and archived previous attempts. The review `status` is separate from work progress and is never changed by the work loop.
- **`tasks`** — standalone work with no source record. It has no review status: creating a task is already the decision that the work should be done. It shares the work columns and lifecycle with records.
- **`notifications`** — per-user messages. A row points at either a `record_id` or a `task_id` (never both). Review notifications are inserted by trigger; work notifications are inserted by the workflow functions. Users can read and mark only their own rows read.
- **`audit_logs`** — append-only trail written by triggers and workflow functions for record, task and account events. Only administrators can read it; there is no client write policy.

## Indexes

`records` is indexed on `zone_id`, `status`, `type`, `observed_date`, `submitted_by` and `severity` for filtering and dashboard queries. Partial indexes support the work loop: `records_assigned_open_idx` (`assigned_to` where the job is not closed) and `records_awaiting_verification_idx` (`completed_at` where the job is not closed).

`tasks` has matching partial indexes (`tasks_assigned_open_idx`, `tasks_awaiting_verification_idx`) plus indexes on `created_by` and `zone_id`. `notifications` is indexed on `user_id`, unread notifications (`user_id` where `read_at IS NULL`) and `task_id`. `audit_logs` is indexed on `created_at`, `actor_id` and `action`.

## Database functions

Direct table policies cannot reliably distinguish one permitted action from another (for example, a reviewer may update a record for review or for work management). Multi-step rules therefore live in `security definer` functions that validate the caller, current state and required evidence:

| Function | Defined in | Who may call it |
| --- | --- | --- |
| `current_role()`, `is_reviewer()`, `is_admin()`, `is_active_user()` | `02_policies.sql` | Used by RLS policies and triggers |
| `handle_new_user()` | `04_triggers.sql` | Auth trigger on new `auth.users` rows |
| `protect_columns()` | `04_triggers.sql`, final version in `18_profile_permissions.sql` | Before-update triggers on profiles and records |
| `notify_on_review()`, `stamp_review()` | `04_triggers.sql`, later redefinitions in `12_job_completion.sql` | Before/after-update triggers on records |
| `write_audit()`, `audit_records()`, `audit_profiles()`, `audit_tasks()` | `10_audit_logs.sql`, `12_job_completion.sql`, `13_remediation.sql`, `16_tasks.sql` | Audit triggers and workflow functions |
| `assign_remediation(record, worker, priority, due_on, instructions)` | `15_field_work.sql`, final version in `17_work_instructions.sql` | Supervisors and administrators |
| `complete_record(record, note, photos)` | `15_field_work.sql` (rewrites earlier versions) | Job holder: the assignee, or the submitter when nobody was assigned |
| `verify_close(record, note)` | `15_field_work.sql` | Supervisors and administrators |
| `reopen_remediation(record, reason)` | `15_field_work.sql` | Supervisors and administrators |
| `create_task(title, type, zone, priority, due_on, notes, assignee, instructions)` | `17_work_instructions.sql` (redefines `16_tasks.sql`) | Supervisors and administrators |
| `assign_task(task, worker, priority, due_on, instructions)` | `17_work_instructions.sql` (redefines `16_tasks.sql`) | Supervisors and administrators |
| `complete_task(task, note, photos)` | `16_tasks.sql` | The assignee |
| `verify_task(task, note)` | `16_tasks.sql` | Supervisors and administrators |
| `reopen_task(task, reason)` | `16_tasks.sql` | Supervisors and administrators |

Workflow rules enforced inside the functions:

- `assign_remediation` and `assign_task` require non-empty instructions on first assignment. A blank instruction on a later call keeps the existing brief, so reassigning a job does not erase it.
- Only approved, unclosed records can be assigned; only active, approved field workers can receive work. Priority defaults from severity for hazards and to `medium` otherwise; due dates are optional and only flag overdue jobs.
- `complete_record` requires at least one after photo (maximum three), each stored in the caller's own storage folder. `complete_task` always requires an assignee.
- `verify_close` and `verify_task` require a completed job and close it. `reopen_remediation` and `reopen_task` archive the previous attempt (note, photos, who and when, reason) into `previous_attempts` before clearing completion fields, so evidence is never orphaned.

## Row Level Security

Row Level Security is enabled on every application table.

| Rule | Where | Effect |
| --- | --- | --- |
| Read own profile or site data | `02_policies.sql` | Active users can read profiles; pending/declined/deactivated rows are visible only to themselves |
| Update profiles | `18_profile_permissions.sql` | Administrators may update any profile; supervisors may update a `field_worker` row, but the column trigger limits changes to `full_name` and `phone`; nobody edits their own row |
| Read records | `02_policies.sql` | Any active user reads the whole site |
| Insert record | `02_policies.sql` | Only as yourself (`submitted_by = auth.uid()`) and always with `status = 'pending'` |
| Edit pending record | `02_policies.sql` | The owner may update their own record while it is `pending`; the column trigger locks review fields |
| Review record | `02_policies.sql` | Supervisors and administrators may update records; status change triggers notification |
| Delete record | `02_policies.sql`, `09_delete_own_pending.sql` | Administrators any record; a field worker their own while pending |
| Read tasks | `16_tasks.sql` | Any active user sees the board |
| Insert or delete tasks | `16_tasks.sql` | Supervisors and administrators; there is no update policy, so task updates go only through the functions |
| Read or update notifications | `02_policies.sql` | Only your own rows |
| Read activity log | `10_audit_logs.sql` | Administrators only; no client insert/update/delete policies |
| Manage zones | `02_policies.sql` | Supervisors and administrators add, update or delete zones |
| Storage objects | `03_storage.sql` | Private bucket: authenticated read; upload only into a folder named after the user's id; delete own files or any file as an administrator |

Deleting a record cascades its notifications and the apps remove its stored photos from `record-photos`. Deleting a task cascades its notifications. Deleting a profile is restricted if the person submitted records or created tasks (so existing records keep their author); deactivation is the safe alternative.

## Seed and demo data

Three files write data rather than rules. `05_seed.sql` is part of `setup_all.sql`; the other two are run manually:

| File | What it writes | Re-run behaviour |
| --- | --- | --- |
| `05_seed.sql` | Five Greenridge Site zones (Granite Ridge Trail, Access Road & Drainage, Southern Slope Regrowth, Quarry North Face, Lakeview Wetland) around the site centre `2.8140, 101.7582` | Safe: upserts by zone name and moves the zones back to the coordinates in the file |
| `07_demo_data.sql` | 70 records dated 1 Nov to 8 Dec (never later than the current date), work-lifecycle states and 114 notifications | **Destructive:** deletes every record and notification first, then rebuilds the set; tasks and `audit_logs` are kept |
| `14_inti_campus.sql` | Three `INTI ...` campus zones and 10 records for them; coordinates sit in the same general `2.81, 101.758` area as the Greenridge zones | **Destructive for those zones:** deletes records in the three campus zones (with their notifications and job state) and inserts ten fresh ones; other records are untouched |

`07_demo_data.sql` requires at least one approved field worker and one approved supervisor or administrator, and at least one zone; it stops with a clear error before deleting anything if any are missing. Accounts `worker@example.com`, `supervisor@example.com` and `admin@example.com` are preferred when present, but the script adapts to whatever approved accounts exist. Records are placed from each zone's centre and radius, so zones must exist first.

How the 70 records are divided depends on which zones exist:

- With the five Greenridge zones only: 14 records per zone (70 total).
- With the three `INTI %` zones also present: 60 records across the five site zones (12 each) plus 10 campus records (4 / 3 / 3).

Therefore `05_seed.sql` followed by `07_demo_data.sql` is a complete demo. `07_demo_data.sql` already writes the campus records; running `14_inti_campus.sql` afterwards resets those ten records rather than adding to them. Use `14_inti_campus.sql` when adding the campus zones to a database whose existing site records you want to keep.

`08_backfill_profiles.sql` is a repair helper for Auth users created before the profile trigger existed; it creates missing `profiles` rows and is safe to run more than once. It is not needed on a fresh project.
