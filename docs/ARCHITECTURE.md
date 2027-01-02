# Architecture

FieldOps is one shared Supabase backend with two clients: an Expo React Native app for the field and a Next.js web dashboard for reviewers and administrators.

```text
                         +-------------------------------------+
                         |            Supabase                 |
                         |                                     |
   Field worker          |  PostgreSQL + Row Level Security    |          Supervisor / Admin
 +----------------+      |  Supabase Auth (JWT sessions)       |      +----------------------+
 | Expo mobile    | HTTPS|  Storage: private record-photos    | HTTPS| Next.js dashboard    |
 | RN + TypeScript|----->|  Realtime publication               |<-----| App Router + TS      |
 | expo-sqlite    |      |  Edge Function: analyze-record      |      | Server + client      |
 | offline queue  |      |  REST / PostgREST                   |      | components           |
 +----------------+      +-------------------------------------+      +----------------------+
```

## Technology choices

| Requirement | Implementation |
| --- | --- |
| Mobile app with camera, GPS, file storage | **Expo SDK 58 / React Native 0.88** using `expo-camera`, `expo-image-picker`, `expo-location` and `expo-file-system` |
| Offline storage on the phone | **SQLite** via `expo-sqlite` (outbox records plus local photo files) |
| Web dashboard | **Next.js 15** (App Router) and **React 19** with **Tailwind CSS 4** |
| One shared backend | **Supabase**: PostgreSQL, Auth, Storage, Realtime, Edge Functions |
| Role-based access | PostgreSQL **Row Level Security**, triggers and `security definer` workflow functions |
| Mapping | **Leaflet** with **OpenStreetMap** tiles on both clients, plus an optional satellite basemap |
| Languages | **TypeScript** on both clients; **SQL** for the backend |
| Localisation | English, Bahasa Melayu and Simplified Chinese dictionaries in both clients |

## Data flow

1. A person signs in on the mobile app with email or phone number and password. Supabase Auth returns a session stored on the device (AsyncStorage). The profile is cached too, so the app knows who is signed in when it starts offline; the server still re-checks every upload.
2. New accounts come from **Request an account** in the mobile app. The web route `/api/auth/request-account` creates the Auth user with the server-only service role and writes a `pending` profile. An administrator approves it and assigns a role in the dashboard.
3. The worker fills in an observation. Without a connection, **Save record** is disabled and **Save as draft** writes a local SQLite `draft` with its photos in the app document directory. Drafts can be finished later from **My Records**.
4. When online, submitting a finished record writes it to the SQLite `outbox` as `pending`, then immediately tries to upload. The sync engine uploads each photo to the private `record-photos` bucket under the user's own folder, then inserts the record row with `status = pending`. Only after both steps succeed does it remove the outbox row and delete the local photo copies.
5. If the upload fails, the row becomes `error` with a message and is retried by the next sync run. Auto-upload runs at start-up and whenever connectivity returns; **Sync now** retries manually. Only one sync run is active at a time, so overlapping triggers cannot upload a record twice.
6. Supervisors and administrators read the shared rows in the web dashboard. Reviewing a record updates its review fields; a database trigger stamps review metadata and inserts a notification for the submitter.
7. The phone polls for notifications while the app is open (about every 20 seconds) and can raise a local phone notification; the Notifications tab shows an unread badge.
8. Work management extends the record lifecycle. A reviewer can assign approved work with instructions, priority and an optional due date. The assignee finishes with a note and at least one after photo, and a reviewer verifies and closes it or sends it back. Standalone tasks use the same loop without a source record. These steps run through `security definer` functions so the rules are enforced in the database. See [WORKFLOWS.md](WORKFLOWS.md).

## Security model

- **Authentication:** Supabase Auth with email/password sessions. Phone-number sign-in is resolved server-side by the web dashboard's `/api/auth/login` route; the hidden placeholder email behind a phone-first account is never returned to the client. Account requests go through `/api/auth/request-account`.
- **Account status:** `profiles` carries `role` (`field_worker`, `supervisor`, `admin`), `status` (`pending`, `approved`, `declined`) and `is_active`. Helper functions `current_role()`, `is_reviewer()`, `is_admin()` and `is_active_user()` require an approved, active account. Pending, declined and deactivated accounts cannot read or write site data.
- **Row Level Security:** every table has RLS enabled. Reading site records, tasks, zones and profiles is allowed to active users; writes are restricted as follows:

  | Action | Who may do it |
  | --- | --- |
  | Create a record | Active user, only as themselves, always with status `pending` |
  | Read records and the task board | Any active user |
  | Edit a record | Its owner while still `pending` (review fields locked), or a reviewer |
  | Approve or reject a record | Supervisors and administrators |
  | Delete a record | Administrators; a field worker may delete their own record only while pending |
  | Assign, verify, send back or reopen work | Supervisors and administrators, through workflow functions |
  | Complete assigned record work or a task | The assignee (or the record's submitter when nobody was assigned), with photo evidence |
  | Create, update or delete standalone tasks | Supervisors and administrators (no direct update policy; functions only) |
  | Add or delete zones | Supervisors and administrators; deleting a zone keeps its records and sets their zone to `NULL` |
  | Edit accounts | Administrators change any row; supervisors may change only a field-worker's name and phone number. Nobody edits their own profile row, so the mobile profile is read-only |
  | Read notifications | Only the signed-in user's own rows |
  | Read the activity log | Administrators only; entries are append-only |
  | Export CSV / PDF | Supervisors and administrators (enforced in `/api/export`) |

- **Column protection:** database triggers stop field workers from changing review fields, prevent self-promotion, lock account roles/status against supervisor edits, and prevent changing `submitted_by` or `created_at` on records.
- **Workflow functions:** multi-step actions such as assigning, completing, verifying, sending back and reopening work use `security definer` functions with role, state and evidence checks inside. See [DATABASE.md](DATABASE.md).
- **Storage:** the `record-photos` bucket is private. Signed-in users may read photos, upload only into their own folder, and delete their own files; administrators may delete any photo. Records store storage paths and the apps request short-lived signed URLs to display them.
- **Server-only secret:** `SUPABASE_SERVICE_ROLE_KEY` is used only by server-side web routes and server actions for account administration, account requests and phone sign-in. It is never exposed in the browser or mobile bundle or in a `NEXT_PUBLIC_` variable.

## Offline-first details (mobile)

- `mobile/src/lib/sqlite.ts` opens the SQLite database `fieldops.db` with two tables:
  - `outbox`: one row per draft or queued record, holding the payload, status (`draft`, `pending` or `error`), last error and timestamp;
  - `last_observation`: the most recent submitted observation payload, used by **Repeat last observation** offline.
- `mobile/src/lib/sync.ts` walks the outbox in order, skipping drafts and retrying failed rows. It uploads photos first and inserts the record row second. A single in-flight promise guards against overlapping sync runs.
- `mobile/src/context/SyncContext.tsx` watches connectivity, starts an upload when the phone comes online, exposes **Sync now**, and drives the sync badge (synced, syncing, offline or needs-retry, with queue counts). An automatic retry does not need the user to tap anything.
- Photos are resized and compressed on the phone before upload. Uploaded local copies are deleted after success; **Profile → On this phone** reports storage use and cleans up leftover photo files that no draft or queued record still needs.
- Offline, the map still opens but its tiles need network access; offline map caching is not implemented.

## Live updates and performance

**Web.** Pages are server-rendered. `RealtimeProvider` subscribes to Supabase Realtime changes on `records`, `tasks`, `zones`, `notifications`, `profiles` and `audit_logs`. `AutoRefresh` refreshes the current route when a change arrives and falls back to polling every ten seconds when Realtime is disconnected; it renders no visible badge. Confirm Realtime is enabled for those tables as described in [SETUP.md](SETUP.md).

- `experimental.staleTimes.dynamic` is 30 seconds in `web/next.config.mjs`, so returning to a recently visited tab reuses the router cache immediately. Writes call `router.refresh()` and live updates keep the open page current.
- Every app route has a `loading.tsx` built from `web/src/components/Skeletons.tsx`, so the layout stays in place and the content area shows skeleton rows while server data loads.
- Theme choices (`light`, `dark`, `system`) and language are stored in cookies. The middleware checks the session on navigation so deactivated or declined accounts are kept out.

**Phone.** The Map tab is a Leaflet page inside a WebView.

- `mobile/src/lib/mapHtml.ts` writes map colours as CSS variables and exposes `window.setTheme(palette, isDark)`. `RecordMap` rebuilds the HTML only when pins, zones or labels change and pushes palette changes through `setTheme`, so switching theme repaints the map in place and keeps zoom, tiles and open popups.
- Tab and stack navigators set `freezeOnBlur: true`, so hidden screens keep their state without re-rendering on theme changes.
- Light and dark modes are both supported on the phone; the choice is remembered in AsyncStorage.

## Maps

Both clients use Leaflet with OpenStreetMap tiles and can switch to a satellite basemap.

- **Clustering:** record pins are grouped into green count bubbles that split apart as you zoom in. Zone rings and the reader's position are ordinary Leaflet layers and are never clustered.
- **Framing:** maps open framed on the plotted records (`fitBounds` with padding). The web dashboard overview frames the zones, and a single-record map frames that pin.
- **Web Site map** (`web/src/components/LeafletMap.tsx`): clustered pins, zone circles, record popups, locate control, basemap toggle, and for supervisors/administrators an **Add zone** draw tool (click centre, adjust radius, name, colour) plus zone deletion from the popup.
- **Mobile Map tab** (`mobile/src/screens/MapScreen.tsx`): type filter chips, a **Mine** toggle that shows only the signed-in user's records, record pin popups that open the record, and the street/satellite switch. Global record pin styling follows the app theme.

## Cross-cutting features

- **Site health score:** calculated in `web/src/lib/health.ts` from rates rather than raw counts. It combines open critical hazards (weight 45), open medium hazards (20), abnormal water readings for pH/turbidity (20) and the share of pending records older than the backlog threshold (15). Scores run 0–100 with good / warning / critical bands; when no hazards or water tests exist the score is unknown rather than 100. Standalone tasks do not affect the score.
- **Weather:** both clients fetch a site forecast for `2.8140, 101.7582` (Asia/Kuala_Lumpur) from Open-Meteo, which needs no API key. The phone caches the last reading and marks it stale after an hour; the dashboard shows a weather pill in the header.
- **Optional AI photo assist:** for hazard and flora records only, both the mobile app and the web dashboard compress one photo and send it to the `analyze-record` Supabase Edge Function. The function calls Google Gemini using a key held in Supabase secrets. The response is validated against the client's own option lists and shown as a suggestion to review; it never saves automatically. If the function is not deployed, the form works normally by hand.
- **Internationalisation:** typed EN/MS/ZH dictionaries in both clients. The phone stores the language in AsyncStorage; the web stores it in a cookie.
- **Over-the-air updates:** the mobile app uses `expo-updates` and checks for updates on launch and from the side panel. See [DEPLOY.md](DEPLOY.md).
- **Accounts and audit:** the web dashboard manages account requests, roles, activation, password resets and deletion. Supervisors can edit a field-worker's name and phone; administrators manage everything else. The activity log records record and account changes and is readable by administrators only.
