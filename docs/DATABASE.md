# Database design

The schema lives in [`../supabase/01_schema.sql`](../supabase/01_schema.sql).
Run the SQL files in `supabase/` in numeric order in the Supabase SQL Editor. The work
loop is added later: `13_remediation.sql` and `15_field_work.sql` (records),
`16_tasks.sql` (standalone tasks), `17_work_instructions.sql` (the instruction that
every assignment must carry) and `18_profile_permissions.sql` (who may edit an account).

## Entity-relationship diagram

```mermaid
erDiagram
    auth_users ||--|| profiles : "1 to 1 (id)"
    profiles ||--o{ records : "submits"
    profiles ||--o{ records : "reviews"
    profiles ||--o{ records : "is assigned"
    profiles ||--o{ tasks : "creates / is assigned"
    profiles ||--o{ notifications : "receives"
    zones ||--o{ records : "contains"
    zones ||--o{ tasks : "contains"
    records ||--o{ notifications : "about"
    tasks ||--o{ notifications : "about"

    profiles {
        uuid id PK "references auth.users"
        text full_name
        text email
        text phone "how phone-first accounts sign in"
        user_role role "field_worker|supervisor|admin"
        account_status status "pending|approved|declined"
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
        record_type type "flora|soil_water|hazard"
        text title
        uuid zone_id FK "null when the zone is deleted"
        timestamptz observed_date
        double latitude
        double longitude
        jsonb photos
        text notes
        record_status status "pending|approved|rejected"
        text supervisor_feedback
        text species_name
        text growth_stage
        text health_condition
        int estimated_count
        text hazard_type
        hazard_severity severity "low|medium|critical"
        text reading_type
        double reading_value
        text reading_unit
        uuid submitted_by FK
        uuid reviewed_by FK
        timestamptz reviewed_at
        timestamptz completed_at "fixed by the worker"
        uuid completed_by FK
        text completion_note
        jsonb completion_photos
        uuid assigned_to FK "the worker who holds the job"
        uuid assigned_by FK
        timestamptz assigned_at
        text work_instructions "what the worker should do"
        text priority "low|medium|high"
        date due_on
        timestamptz closed_at "verified by a supervisor"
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
        text notes "why this work exists"
        text work_instructions "what the worker should do"
        record_type type "flora|soil_water|hazard (label only)"
        uuid zone_id FK
        text priority "low|medium|high"
        date due_on
        uuid created_by FK
        timestamptz created_at
        uuid assigned_to FK
        uuid assigned_by FK
        timestamptz assigned_at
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
        text action "record.approved, account.declined, ..."
        text entity "record|account"
        uuid entity_id
        text summary "the sentence shown on the activity page"
        jsonb details
        timestamptz created_at
    }
```

## Enums

| Enum | Values |
| --- | --- |
| `user_role` | `field_worker`, `supervisor`, `admin` |
| `account_status` | `pending`, `approved`, `declined` |
| `record_type` | `flora`, `soil_water`, `hazard` |
| `record_status` | `pending`, `approved`, `rejected` |
| `hazard_severity` | `low`, `medium`, `critical` |

`records.priority` is a plain `text` column with a check constraint
(`low`/`medium`/`high`) rather than an enum: it is a work-order detail that may
gain values, and a check constraint can be widened without a type migration.

## Tables

- **profiles** - one row per account, created automatically by the
  `handle_new_user` trigger whenever someone signs up through Supabase Auth. Holds the
  role and an `is_active` flag (used to deactivate accounts).
- **zones** - the monitoring areas, drawn as circles on the map.
- **records** - every field observation. Flora / soil-water / hazard fields are all in
  the same table; unused columns stay `NULL`. An approved record can also carry the field
  work: who holds it, how urgent it is, what the worker should do, and the evidence they
  sent back.
- **tasks** - standalone work with no source record ("clear the drain at Block C"). Same
  work columns as a record, but no review status and no health-score effect: a supervisor
  writing the task is the decision that it should be done.
- **notifications** - created by triggers when a record is reviewed and by the work
  functions when a job is assigned, verified or sent back. A row points at either a record
  (`record_id`) or a task (`task_id`), and is read by the mobile app.
- **audit_logs** - an append-only trail written by triggers in `10_audit_logs.sql` when a
  record is created, edited, reviewed, or deleted and when an account changes (role,
  active flag, approval status). Only administrators may read it; nobody can edit or
  delete entries through the API.

## Indexes

`records` is indexed on `zone_id`, `status`, `type`, `observed_date`, `submitted_by`
and `severity` so the dashboard filters stay fast. Two partial indexes cover the
repair loop: `records_assigned_open_idx` (`assigned_to` where the job is not
closed) for "my assigned work", and `records_awaiting_verification_idx`
(`completed_at` where the job is not closed) for the supervisor's queue.

`tasks` carries the same pair (`tasks_assigned_open_idx`,
`tasks_awaiting_verification_idx`) plus indexes on `created_by` and `zone_id`, and
`notifications_task_id_idx` keeps the bell's task links fast.

## Functions that enforce the rules

Policies alone cannot express these rules (a reviewer is allowed to update any
record, so the policy cannot tell an assignment from an edit), so each action is a
`security definer` function with the checks inside it:

| Function | File | Who may call it |
| --- | --- | --- |
| `assign_remediation(record, worker, priority, due_on, instructions)` | `15_field_work.sql`, redefined in `17_work_instructions.sql` | supervisors and admins |
| `complete_record(record, note, photos)` | `13_remediation.sql` (rewrites `12_job_completion.sql`), widened to all types in `15_field_work.sql` | the assignee, or the submitter when nobody was assigned |
| `verify_close(record, note)` | `13_remediation.sql`, widened to all types in `15_field_work.sql` | supervisors and admins |
| `reopen_remediation(record, reason)` | `13_remediation.sql`, widened to all types in `15_field_work.sql` | supervisors and admins |
| `create_task(title, type, zone, priority, due_on, notes, assignee, instructions)` | `16_tasks.sql`, redefined in `17_work_instructions.sql` | supervisors and admins |
| `assign_task(task, worker, priority, due_on, instructions)` | `16_tasks.sql`, redefined in `17_work_instructions.sql` | supervisors and admins |
| `complete_task(task, note, photos)` | `16_tasks.sql` | the assignee |
| `verify_task(task, note)` | `16_tasks.sql` | supervisors and admins |
| `reopen_task(task, reason)` | `16_tasks.sql` | supervisors and admins |

`assign_remediation()` and `assign_task()` refuse an assignment that has no
instruction. A blank instruction on a later call keeps the one already stored, so
moving a job to another worker does not erase the brief. The instruction lives on the
row (`records.work_instructions`, `tasks.work_instructions`) rather than on the
notification, so the record page, the phone and any report read the same text.

## Row Level Security rules that matter

| Rule | Where | Effect |
| --- | --- | --- |
| Read records | `02_policies.sql` | any signed-in user sees the whole site |
| Insert as yourself, always `pending` | `02_policies.sql` | nobody can publish an approved record directly |
| Edit while pending | `02_policies.sql` | the owner may fix their own record until it is reviewed |
| Review (approve / reject) | `02_policies.sql` | supervisors and admins |
| Delete any record | `02_policies.sql` | admins |
| Delete your own record **while pending** | `09_delete_own_pending.sql` | field workers can take back a mistake that has not been reviewed |
| Delete photos | `03_storage.sql` | the uploader (their own folder) or an admin |
| Notifications | `02_policies.sql` | each user only ever sees their own |
| Read tasks | `16_tasks.sql` | any active user sees the board, the same way records are site-wide |
| Create, assign, verify a task | `16_tasks.sql` | supervisors and admins; there is no update policy at all, so a task can only be changed through its functions |
| Delete a task | `16_tasks.sql` | supervisors and admins (a direct `PATCH` from the dashboard is refused) |
| Read the activity log | `10_audit_logs.sql` | administrators only; entries are append-only |
| Edit a profile | `18_profile_permissions.sql` | administrators may edit any row; supervisors may change a field worker's name and phone only. Nobody edits their own row, so the mobile profile is read-only |
| Add or delete a zone | `02_policies.sql` | supervisors and admins; deleting a zone keeps its records, which lose the zone (`01_schema.sql` uses `on delete set null`) |

Deleting a record cascades: its review notifications go with it
(`notifications.record_id ... on delete cascade`), and both apps clear the record's
photos from the `record-photos` bucket at the same time. A task's notifications are
removed with it the same way (`notifications.task_id ... on delete cascade`).

## Seed and demo data

Three files write data rather than rules, and they are kept out of `setup_all.sql` for that
reason:

| File | What it writes | Re-run behaviour |
| --- | --- | --- |
| `05_seed.sql` | the 5 village zones, upserted by name | safe: moves the same zones back to the coordinates in the file |
| `07_demo_data.sql` | 70 records (1 Nov → 8 Dec), the job lifecycle, and 114 notifications | **destructive**: deletes every record and notification first, then rebuilds the set; tasks and `audit_logs` survive |
| `14_inti_campus.sql` | the 3 INTI campus zones + 10 records for that site | **destructive for the campus**: deletes every record in those three zones (with their notifications and job state) and inserts 10 fresh ones; village data is untouched |

`07` divides the 70 records by which zones exist: with the three `INTI %` zones present it
writes 60 village + 10 campus (12 per village zone, 4/3/3 on campus); with the five village
zones only it writes 14 per zone. It requires at least one approved field worker and one
approved reviewer, and stops with a message before deleting anything when they are missing.
Records are placed from each zone's centre and radius, so the zones must be seeded first.

`07` already covers the campus site, so `05` → `07` is a complete demo. `14` is for adding
(or resetting) the campus on a database whose village records you want to keep - running it
after `07` replaces the ten campus records `07` created.
