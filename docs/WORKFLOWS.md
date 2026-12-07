# Workflows and design notes

## Record lifecycle

```mermaid
stateDiagram-v2
    [*] --> Queued: worker saves on the phone
    Queued --> Pending: sync engine uploads to Supabase
    Pending --> Approved: supervisor approves
    Pending --> Rejected: supervisor rejects (with a comment)
    Rejected --> Pending: worker edits and resubmits (optional future step)
    Approved --> [*]
    Rejected --> [*]
```

Notes:
- A record is created as `pending` and can only be inserted by the worker who
  created it (`submitted_by = auth.uid()`), enforced by Row Level Security.
- Approving/rejecting is limited to `supervisor` and `admin`.
- Approval is final for the review, but it can start a second loop: an approved record of
  any type may be assigned as field work (see below). That loop never changes the review
  status.
- The `notify_record_review` trigger writes a row into `notifications` for the
  submitter. The mobile app re-checks every 20 seconds while it is open and shows a
  phone notification for a review it has not announced yet (unread count on the tab).
- Offline rules on the capture screen: the record and its photos are always written to
  the phone first. "Save as draft" works with no connection (local only); "Save record"
  needs the server, so it is disabled offline with a banner telling the worker to save a
  draft instead. Queued records upload automatically when the connection returns.
- A failed save never reports from the top of the form. Every problem the record has
  (no title, no hazard type or severity, an impossible reading, no GPS) is printed
  directly under the field that owns it, and the screen scrolls to the first one. The
  field keeps the message until it is filled in. Drafts skip this check: an unfinished
  record is what a draft is for.
- Photos on the phone are deleted as soon as their record uploads, so the only copies that
  stay are the ones no record points at: shots from a form that was abandoned, or left
  behind when the app was killed between capture and save. **Profile → On this phone**
  counts them, shows how much room they take next to the copies that are still needed, and
  deletes the leftovers on request. It never removes a file a draft or queued record
  still needs, and it never reaches the server.

## The field-work loop (any approved record)

An approval is a review decision; doing the work is a separate job with its own
lifecycle. All three record types can carry field work: a hazard is repaired, a flora
record is surveyed again, a soil or water record is re-sampled. Only the brief differs;
the loop, the functions and the card are the same.

```mermaid
stateDiagram-v2
    [*] --> Approved: supervisor approves the record
    Approved --> Assigned: supervisor assigns a worker,\ninstructions, priority and due date
    Assigned --> Verify: worker finishes it and adds an after photo
    Verify --> Closed: supervisor compares before/after,\ncloses the ticket
    Verify --> Assigned: supervisor sends it back\n(with a reason)
    Closed --> Assigned: reopened (the work did not hold)
    Closed --> [*]
```

Three moments are kept apart, and only the last one moves the Village Health Score
(which only hazards feed):

| Column | Written by | Meaning |
| --- | --- | --- |
| `assigned_at` | `assign_remediation()` | a supervisor handed the work to someone |
| `completed_at` | `complete_record()` | the worker says it is fixed |
| `closed_at` | `verify_close()` | a supervisor checked the evidence and closed it |

- `supabase/13_remediation.sql` adds `assigned_to`, `assigned_by`, `assigned_at`,
  `priority`, `due_on`, `closed_at`, `closed_by`, `close_note`, `reopened_at`,
  `reopen_reason` and `previous_attempts` to `records`. `15_field_work.sql` removes the
  hazard-only guards, and `17_work_instructions.sql` adds `work_instructions`. The review
  `status` is never changed by this loop, so filters, exports, badges and review
  notifications keep working.
- `assign_remediation(p_record_id, p_assignee, p_priority, p_due_on, p_instructions)` is
  security-definer. Only a reviewer may call it, only an approved, unclosed record can be
  assigned, and only an active, approved field worker can take it. Priority defaults from
  severity on a hazard and to `medium` on the other types; a due date is optional and never
  blocks the work, it only flags overdue jobs.
- **The instruction is part of the assignment.** The function refuses a first assignment
  with nothing in `p_instructions` ("Tell the worker what to do."), which is what turns a
  name and a due date into a work order. A blank instruction on a later call keeps the one
  already stored, so moving a job to another worker does not wipe the brief.
- `complete_record()` belongs to the **holder** of the job: the assignee, or the submitter
  when nobody was assigned. It refuses anonymous or inactive users, unapproved records and
  jobs that are already finished or closed, and it requires **at least one** after photo
  (max 3), each in the caller's own storage folder.
- `verify_close(p_record_id, p_note)` is reviewer-only and requires a finished job. It sets
  `closed_at`/`closed_by` and is the only action that removes a hazard from the health
  score.
- `reopen_remediation(p_record_id, p_reason)` is reviewer-only. It archives the attempt
  into `previous_attempts` (note, photo paths, who and when, plus the reason) before
  clearing the completion fields, so the job returns to the same worker with the reason
  attached and no photo is orphaned in storage. It works on a finished job (send back) and
  on a closed one (reopen).
- Audit entries: `record.assigned`, `record.completed`, `record.verified` and
  `record.reopened`, all written by `audit_records()`.
- Notifications are plain rows in `notifications` (no push server): one for the assignee,
  one when the work is verified, one when it is sent back. The mobile app translates the
  fixed English patterns.
- The web record page shows the **Work** card: the instruction the worker was given, the
  assignment form (worker, instructions, priority, due date), then before/after photos side
  by side, then Verify & close / Send back. The dashboard has a reviewer-only block with
  counts for to assign, in progress, awaiting verification and overdue, and the list of
  work waiting.
- The mobile app lists handed-over work under **Assigned tasks** in My records (and on the
  home screen), with priority and due date. The finish screen shows the supervisor's
  instructions, the original photo, then the after photos, and the button reads **Mark as
  fixed** - the job stays open until a supervisor verifies it.
- Jobs that were already completed before this migration are backfilled as closed, so
  deploying the loop does not drop the live health score overnight.


## Standalone tasks (work with no source record)

Not all work starts as an observation: "clear the drain at Block C", "re-check the pump
after the storm", "survey plot 4 next month". A supervisor writes those down as a **task**
(`supabase/16_tasks.sql`). A task has no `status` column and no pending/rejected step -
writing it is the decision - and it never touches the health score.

- The task carries the same work columns as a record (`assigned_*`, `priority`, `due_on`,
  `completed_*`, `closed_*`, `reopened_at`, `previous_attempts`), so the same `workStage`
  helper, the same work card and the same stage ordering read both. `type` reuses the
  record types so the icons, colours and filters match.
- `create_task(title, type, zone, priority, due_on, notes, assignee, instructions)` writes
  the task and, when an assignee is given, calls `assign_task` straight away.
  `notes` is background for the board; `work_instructions` is what the worker must do.
- `assign_task`, `complete_task`, `verify_task` and `reopen_task` mirror the record loop.
  `complete_task` always needs an assignee (a task has no reporter who owns it by default),
  and assignment again refuses to run without instructions.
- **Who does what:** supervisors and admins create, assign, verify and delete tasks on the
  web (`/tasks` and `/tasks/[id]`). The phone only lists and finishes them, exactly like
  record work. Everyone active can read the board.
- Task notifications carry `task_id` instead of `record_id`, so tapping one in the bell or
  on the phone opens the task, not a record. The wording reuses the record patterns ("You
  were assigned …", "Your work on …"), so the phone translates them with the same rules.
- Both apps degrade quietly if `16_tasks.sql` has not been run yet: the Tasks page shows an
  empty board and the phone's assigned list simply has no tasks.


## Field worker flow (mobile app)

```mermaid
sequenceDiagram
    participant W as Field worker
    participant App as Expo app
    participant DB as SQLite (on phone)
    participant SB as Supabase

    W->>App: Sign in
    App->>SB: signInWithPassword
    SB-->>App: session + profile

    W->>App: Capture record (type, GPS, photos)
    alt record not finished, or the phone is offline
        App->>DB: Insert into outbox (status = draft)
        Note over App,DB: Nothing is uploaded.<br/>Submit it later from My Records<br/>once there is signal.
    else record complete and online
        App->>DB: Insert into outbox (status = pending)
        App->>SB: Try upload (photos then record)
        alt online
            SB-->>App: OK
            App->>DB: Delete outbox row
        else connection drops mid-save
            App->>DB: Keep row for later
        end
    end

    Note over App,SB: Offline, "Save record" is disabled and the screen<br/>says why; "Save as draft" always works because<br/>it only writes to the phone.
    Note over App,SB: When the connection comes back, the app<br/>uploads everything pending by itself.

    W->>App: Open Notifications
    App->>SB: select notifications (unread)
    SB-->>App: review messages
    Note over App,SB: While the app is open it re-checks every 20s<br/>and raises a phone notification for new reviews;<br/>the tab shows an unread badge.
```

## Supervisor / admin flow (web dashboard)

```mermaid
sequenceDiagram
    participant S as Supervisor
    participant Web as Next.js dashboard
    participant SB as Supabase

    S->>Web: Sign in
    Web->>SB: getUser + profiles (role)
    SB-->>Web: profile

    S->>Web: Open Dashboard
    Web->>SB: select records + zones
    SB-->>Web: data (RLS: read all)
    Web-->>S: charts incl. by-zone breakdown

    S->>Web: Open a pending record
    Web->>SB: update status + feedback + reviewed_by
    Note over SB: trigger stamps reviewed_at\nand inserts a notification
    SB-->>Web: OK

    S->>Web: Export CSV / hazard PDF
    Web->>SB: select records (same filters)
    Web-->>S: file download
```

The dashboard is live but not chatty: each open page re-fetches in place every ten seconds
(the green *Live* label), while a tab you have already visited is reused from the router
cache for up to thirty seconds, so moving between pages does not wait for the server. A
first visit shows that page's skeleton (`loading.tsx`) until the data arrives; a write calls
`router.refresh()` so the page you are on shows its own result immediately.

## Roles and permissions matrix

| Action | Field worker | Supervisor | Admin |
| --- | --- | --- | --- |
| Sign in (mobile + web) | Yes | Yes | Yes |
| Create a record | Yes (own) | Yes (own) | Yes (own) |
| Read all records | Yes | Yes | Yes |
| Approve / reject a record | No | Yes | Yes |
| Assign field work on a record (worker, instructions, priority, due date) | No | Yes | Yes |
| Finish assigned work - a record job or a standalone task (note + 1-3 after photos) | Yes (if assigned, or own) | Yes (if assigned, or own) | Yes (if assigned, or own) |
| Create, assign or delete a standalone task | No | Yes | Yes |
| Verify & close work, or send it back (record or task) | No | Yes | Yes |
| Delete a record | Yes (own, while pending) | No | Yes |
| Manage zones (add, move, delete) | No | Yes | Yes |
| Edit a field worker's name or phone number | No | Yes | Yes |
| Manage users / roles / deactivation | No | No | Yes |
| Reset a password | No | No | Yes |
| Read the activity log | No | No | Yes |
| Export CSV / PDF | No | Yes | Yes |

The worker who holds a job is the assignee; when nobody was assigned, it stays
with the submitter so the older one-tap flow keeps working. Everyone else sees
the same card read-only, and only a reviewer can close the ticket - which is the
moment the Village Health Score moves (and only for hazards).

## Naming conventions

- Database: `snake_case` tables and columns; enums in singular (`record_type`).
- TypeScript: `PascalCase` for types/components, `camelCase` for functions/variables.
- Files: `PascalCase.tsx` for components and screens, `kebab/camel.ts` for helpers.
