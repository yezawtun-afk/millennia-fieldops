# Workflows and design notes

This page describes how a record moves from the phone to a reviewed and completed job, how standalone tasks work, and who can do what.

## Record lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft: Save as draft (works offline)
    Draft --> Queued: Submit from My Records (online)
    [*] --> Queued: Save record (online)
    Queued --> Pending: sync engine uploads photos and record
    Queued --> Error: upload fails
    Error --> Pending: next sync retry succeeds
    Pending --> Approved: supervisor approves
    Pending --> Rejected: supervisor rejects with a comment
    Rejected --> [*]
    Approved --> [*]
```

### Local states on the phone

- A **draft** is stored in the SQLite `outbox` with status `draft`. It never uploads. Drafts can be edited and saved again. They are opened from **My Records**.
- Offline, **Save record** is disabled and the form tells the worker to use **Save as draft**. **Save as draft** always works because it only writes to the phone.
- Online, **Save record** writes the record to the outbox as `pending`, remembers it for **Repeat last observation**, and tries an upload immediately.
- A failed upload gets status `error` with the error message. The next automatic or manual sync retries every non-draft row, so a record does not stay stuck after a connection drop.
- Upload order is always **photos first, then the record row**. Only after both succeed is the outbox row removed and the local photo files deleted.
- Only one sync run can be active at a time. The app also runs a sync at start-up and whenever the phone comes back online. **Sync now** is available from the badge and My Records. The sync badge shows synced, syncing, offline or needs-retry with queue counts.

### Review states on the server

- A record is inserted as `pending` and only by its author (`submitted_by = auth.uid()`), enforced by Row Level Security.
- Reviewers (`supervisor` and `admin`) can approve or reject a record from the web dashboard or the mobile **Review** tab (reviewers only). Rejection requires a comment; both apps enforce that and the database trigger stores `reviewed_at`/`reviewed_by`.
- The `notify_record_review` trigger inserts a notification for the submitter when the status changes to approved or rejected.
- While the mobile app is open it checks for new notifications about every 20 seconds and can raise a local phone notification for unannounced reviews; the Notifications tab shows an unread badge.
- A rejected record cannot be edited in place. From the rejection notification or My Records the worker can start a fresh report based on the old answers; photos are intentionally not copied so the worker can retake them.
- The original submitter can delete their own record only while it is still `pending`. Administrators can delete any record. Deleting a record removes its notifications and its stored photos.
- `status` records only the review decision. It is never changed by the field-work loop below.

### Field validation and photo housekeeping

- A failed save never scrolls to the top with one generic message. Each problem (missing title, hazard type or severity, out-of-range reading, missing GPS) is shown under the field that owns it, and the screen scrolls to the first error. Drafts skip validation because an unfinished record is what a draft is for.
- Photos are resized and compressed on the phone before upload. After a successful upload the local copies are deleted.
- Photos left behind by abandoned forms or a killed app are counted in **Profile → On this phone**, together with the storage still needed by drafts and queued records. The cleanup action removes only leftovers that no draft or queued record needs; it never touches server copies.

## The field-work loop (any approved record)

Approval is a review decision; doing the follow-up work is a separate job with its own lifecycle. All three record types can carry field work: a hazard can be repaired, a flora record re-surveyed, a soil/water record re-sampled. Only the brief changes; the loop is shared. The review `status` stays `approved` throughout.

```mermaid
stateDiagram-v2
    [*] --> Approved: supervisor approves the record
    Approved --> Assigned: supervisor assigns a worker,\ninstructions, priority and due date
    Assigned --> Verify: worker finishes with a note and after photo
    Verify --> Closed: supervisor checks before/after and closes it
    Verify --> Assigned: supervisor sends it back with a reason
    Closed --> Assigned: reopened (work did not hold)
    Closed --> [*]
```

Three timestamps keep the stages apart:

| Column | Written by | Meaning |
| --- | --- | --- |
| `assigned_at` | `assign_remediation()` | A supervisor handed the work to a field worker |
| `completed_at` | `complete_record()` | The worker says the work is done, with evidence |
| `closed_at` | `verify_close()` | A supervisor reviewed the evidence and closed the job |

Rules enforced in the database:

- Only supervisors and administrators can assign work or verify/reopen it.
- Only an active, approved user with role `field_worker` can be assigned record work.
- Only an approved, unclosed record can be assigned. A job already waiting for verification must be closed or sent back before reassigning.
- The first assignment must include instructions. A blank instruction on reassignment keeps the existing instructions instead of erasing the brief.
- Priority defaults from severity for hazards (critical → high, medium → medium, otherwise low) and to medium for other types; a due date is optional and only marks a job overdue.
- `complete_record()` belongs to the job holder: the assignee, or the submitter when nobody was assigned. It requires at least one after photo (maximum three), stored in the caller's own storage folder, and rejects anonymous, inactive, unapproved, already completed or closed jobs.
- `verify_close()` is reviewer-only, requires a completed job, and is the action that closes the hazard. It sets `closed_at` and `closed_by`.
- `reopen_remediation()` handles both **send back** (from Verify) and **reopen** (from Closed). It archives the attempt in `previous_attempts` (note, photo paths, who and when, plus reason) before clearing completion fields, so no photo is orphaned in storage. The job returns to its worker with the reason attached.
- Audit entries are written for `record.assigned`, `record.completed`, `record.verified` and `record.reopened`.
- Notifications are plain rows in `notifications` (there is no background push server): one for the assignee, one when work is verified, one when it is sent back or reopened.

### Desktop and phone UI

- The web record page shows the **Work** card: assignment form (worker, instructions, priority, due date), then before/after photos side by side, then **Verify & close** / **Send back**. The dashboard has a reviewer-only work summary with counts for to assign, in progress, awaiting verification and overdue, plus the list of waiting jobs.
- The mobile app lists handed-over work under **Assigned tasks** on Home and in My Records, with instructions, priority and due date. The finish screen shows the supervisor's instructions, the original photo and after-photo slots, and the button reads **Mark as fixed**. The job stays open until a supervisor verifies it.
- Everyone other than the assignee, verifier or administrator sees the work card read-only.
- Standalone task notifications carry `task_id`; tapping one opens the task's finish screen on the phone or the task page on the web.

## Standalone tasks (work with no source record)

Not all work starts as an observation: “clear the drain at Block C”, “check the pump after the storm”. A supervisor or administrator writes that as a **task** (`supabase/16_tasks.sql`, extended with instructions in `17_work_instructions.sql`).

- A task has no review status and no pending/rejected step: creating it is the decision that the work should be done. It has no effect on the site health score.
- It carries the same work columns as a record (`assigned_*`, `priority`, `due_on`, `work_instructions`, `completed_*`, `closed_*`, `reopened_at`, `previous_attempts`). `type` reuses the record types for matching icons, colours and filters.
- `create_task(title, type, zone, priority, due_on, notes, assignee, instructions)` creates the task and, when an assignee is given, calls `assign_task` immediately. `notes` is background; `work_instructions` is what the worker must do.
- `assign_task`, `complete_task`, `verify_task` and `reopen_task` mirror the record loop. `complete_task` always requires an assignee (a task has no reporter who owns it by default). Assignment refuses empty instructions and only accepts an active, approved `field_worker`.
- Supervisors and administrators create, assign, verify and delete tasks on the web (`/tasks` and `/tasks/[id]`). The phone lists and finishes assigned tasks. Every active user can read the task board.
- Task notifications use `task_id` instead of `record_id`. Audit actions are `task.created`, `task.updated`, `task.assigned`, `task.completed`, `task.verified`, `task.reopened` and `task.deleted`.

## Field worker mobile flow

```mermaid
sequenceDiagram
    participant W as Field worker
    participant App as Expo app
    participant DB as SQLite (on phone)
    participant SB as Supabase

    W->>App: Sign in (email or phone + password)
    App->>SB: Verify session and load profile
    SB-->>App: Session + cached profile

    W->>App: Fill capture form (type, GPS, photos, fields)
    alt Offline
        App->>DB: Save as draft (status = draft)
        Note over App,DB: Nothing uploads. The draft is finished later from My Records.
    else Online and complete
        App->>DB: Enqueue record (status = pending)
        App->>SB: Upload photos, then insert record row
        alt Upload succeeds
            SB-->>App: OK
            App->>DB: Remove outbox row and local photos
        else Connection drops or server error
            App->>DB: Mark row error / keep queued for retry
        end
    end

    Note over App,DB: When connectivity returns, the app retries queued rows automatically.
    W->>App: Open Notifications
    App->>SB: Fetch notifications
    SB-->>App: Review, assignment and work messages
    Note over App,SB: While open, the app checks again about every 20 seconds and can raise a local notification.
```

## Supervisor / administrator web flow

```mermaid
sequenceDiagram
    participant S as Supervisor or admin
    participant Web as Next.js dashboard
    participant SB as Supabase

    S->>Web: Sign in (email or phone)
    Web->>SB: Check session + profile role/status
    SB-->>Web: Profile
    S->>Web: Open Dashboard
    Web->>SB: Query records, zones, tasks, profiles (RLS applies)
    SB-->>Web: Site data
    Web-->>S: Overview, review queue and work summary

    S->>Web: Open a pending record, comment and approve/reject
    Web->>SB: Update review fields
    Note over SB: Trigger stamps reviewed_at/reviewed_by and notifies submitter
    SB-->>Web: OK

    S->>Web: Assign approved work or create a task
    Web->>SB: Call assign_remediation / create_task / assign_task
    SB-->>Web: Job updated and assignee notified

    S->>Web: Verify & close or send back
    Web->>SB: Call verify_close / reopen_remediation / task functions
    SB-->>Web: State updated + audit entry

    S->>Web: Export filtered CSV / hazard PDF
    Web->>SB: Query records with the same filters
    Web-->>S: File download
```

The dashboard stays current in the background: Supabase Realtime pushes change events to the open page, and a 10-second poll refreshes the route when Realtime is not connected. No visible “Live” badge is rendered. A write calls `router.refresh()` so the current page shows its own result immediately. A tab visited in the last 30 seconds is reused from the Next.js router cache, and first visits show the route's skeleton (`loading.tsx`) until data arrives.

## Roles and permissions matrix

| Action | Field worker | Supervisor | Admin |
| --- | --- | --- | --- |
| Sign in on mobile and web | Yes | Yes | Yes |
| Request an account from the mobile app | Yes | Yes | Yes |
| Create a record (always as self, status `pending`) | Yes | Yes | Yes |
| Read all records, zones and task board | Yes | Yes | Yes |
| Edit own pending record | Yes (own, while pending) | Yes (own, while pending) | Yes |
| Approve or reject a record | No | Yes | Yes |
| Delete own record while pending | Yes | Yes | Yes |
| Delete any record | No | No | Yes |
| Assign field work on a record | No | Yes | Yes |
| Finish assigned record work (note + 1–3 after photos) | Yes (if assigned, or own record when unassigned) | Own record only when unassigned | Own record only when unassigned |
| Create, assign, update status via functions, or delete a standalone task | No | Yes | Yes |
| Finish an assigned task | Yes (if assigned) | No (only field workers can be assigned tasks) | No (only field workers can be assigned tasks) |
| Verify & close work, send back or reopen it | No | Yes | Yes |
| Add or delete monitoring zones | No | Yes | Yes |
| Edit a field worker's name or phone number | No | Yes | Yes |
| Manage accounts (approve, roles, deactivate, reset password, delete) | No | No | Yes |
| Read the activity log | No | No | Yes |
| Export filtered CSV / hazard PDF | No | Yes | Yes |

The person who holds a job is the assignee; when nobody was assigned, record work stays with the submitter so the one-tap flow still works. Only a reviewer can close or reopen work. The site health score uses open critical/medium hazards, abnormal pH/turbidity readings and the share of old pending records; closing hazard work affects that score, while standalone tasks never do.

## Naming conventions

- Database: `snake_case` tables and columns; enum types in singular (`record_type`).
- TypeScript: `PascalCase` for types and components, `camelCase` for functions and variables.
- Files: `PascalCase.tsx` for components and screens; lower-case helper files in `lib/`.
