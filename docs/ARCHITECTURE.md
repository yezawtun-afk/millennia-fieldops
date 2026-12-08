# Architecture

Millennia FieldOps is one backend shared by two front ends.

```text
                         ┌──────────────────────────────┐
                         │        Supabase (cloud)      │
                         │  ┌────────────────────────┐  │
   Field worker          │  │ PostgreSQL + RLS       │  │        Supervisor / Admin
 ┌───────────────┐       │  ├────────────────────────┤  │       ┌───────────────────┐
 │ Expo mobile   │ HTTPS │  │ Supabase Auth (JWT)    │  │ HTTPS │ Next.js dashboard │
 │ app (RN + TS) │◄─────►│  ├────────────────────────┤  │◄─────►│ (App Router + TS) │
 ├───────────────┤       │  │ Supabase Storage       │  │       ├───────────────────┤
 │ expo-sqlite   │       │  │ (record photos)        │  │       │ Server + client   │
 │ offline queue │       │  ├────────────────────────┤  │       │ components        │
 └───────────────┘       │  │ REST API (PostgREST)   │  │       └───────────────────┘
                         │  └────────────────────────┘  │
                         └──────────────────────────────┘
```

## Why this stack (matches the proposal)

| Proposal requirement | How it is met |
| --- | --- |
| Mobile app with camera, GPS, file storage | **Expo (React Native)** using `expo-camera`, `expo-image-picker`, `expo-location`, `expo-file-system` |
| Offline storage on the phone | **SQLite** via `expo-sqlite` (records + photo files) |
| Web dashboard | **Next.js** (App Router) with **Tailwind CSS** |
| One shared backend | **Supabase**: PostgreSQL, Auth, Storage, REST API |
| Role-based access | Postgres **Row Level Security** + a `profiles.role` column |
| Mapping / GIS | **Leaflet.js** + **OpenStreetMap** tiles |
| Language | **TypeScript** on both front ends; **SQL** for the backend |

## Data flow

1. A field worker signs in on the mobile app. Supabase Auth returns a JWT that is
   stored on the device (AsyncStorage) so the session survives app restarts.
2. New records are written to the **local SQLite database** first, with a
   `pending_upload` status. Photos are copied into the app's file system.
3. When the device has a connection, the **sync engine** uploads photo files to
   Supabase Storage, then inserts the record row. On success the local row is removed.
4. Supervisors/admins open the **web dashboard**, which reads the same rows (RLS allows
   every signed-in user to read). A reviewer approves or rejects, which fires a
   database trigger that inserts a **notification** row for the worker.
5. The mobile app shows the notification and the supervisor's comment.
6. Approval is not the end of a record. A reviewer can hand the work to a field worker
   with **instructions**, a priority and a due date (`assign_remediation`). The worker
   finishes it on the phone with a note and at least one photo (`complete_record`), and a
   reviewer verifies or sends it back on the web (`verify_close` / `reopen_remediation`).
   Work that has no record behind it is created as a **task** (`16_tasks.sql`) and runs
   through the same loop with `assign_task` / `complete_task` / `verify_task`.

## Security model

- Authentication: Supabase Auth (email + password).
- Authorisation: every table has Row Level Security. A helper function
  `public.current_role()` reads the caller's role from `profiles`.
  - Reading records: any signed-in user.
  - Inserting a record: only as yourself (`submitted_by = auth.uid()`).
  - Approving/rejecting: only `supervisor` or `admin`.
  - Assigning work, finishing it, verifying it: each step is a `security definer`
    function with the rule inside it, because a reviewer's update policy cannot tell an
    assignment from an edit.
  - Tasks: any active user may read the board, but only supervisors and admins may create,
    assign, verify or delete one - the table has no update policy, so the functions are the
    only way in.
  - Deleting records, managing accounts and resetting passwords: only `admin`.
  - Editing a field worker's name or phone number: supervisors and admins. Nobody edits
    their own profile row, so the mobile profile stays read-only.
  - Managing zones: supervisors and admins.
  - Notifications: only your own.
- Storage: the `record-photos` bucket is private. A signed-in user may read any photo,
  upload into their own folder, and delete their own photos (admins may delete any).

## Offline-first details (mobile)

- `src/lib/sqlite.ts` opens an expo-sqlite database with one table, `outbox`, holding
  the record payload, a status (`draft` / `pending` / `error`), the last error and a
  timestamp.
- Unfinished records are stored as **drafts**: they need no required detail and are
  never uploaded until the user completes them from **My Records**.
- `src/lib/sync.ts` walks the outbox in order, uploading photos then the record row.
  It ignores `draft` rows, retries anything that failed last time, and refuses to run
  twice at the same time so a record cannot be uploaded twice.
- `src/lib/useAutoUpload.ts` watches the connection and pushes the queue by itself when
  the phone comes back online (and once at start-up).
- Photos live as files inside the app's document directory until they are uploaded.
- The Home and My Records screens show pending/draft counts with a **Sync now** button.

## Keeping the screens quick

Two costs dominate a data-heavy dashboard: the round trip to the server and the work of
redrawing a screen that was already drawn.

**Web.** Next.js renders the dashboard on the server (`web/src/app/(app)/`). Two things keep
navigation cheap:

- `experimental.staleTimes` in `next.config.mjs` lets the router reuse a page it fetched in
  the last **30 seconds**. A tab you return to is shown from that cache immediately. Writes
  are not hidden by it: every action calls `router.refresh()` when it finishes, which
  re-fetches the page you are on, and the 10-second live refresh (`AutoRefresh`) keeps that
  page current. A tab you last opened before a change made elsewhere catches up when it is
  opened again (or within 30 seconds on its own refresh loop).
- Every tab has a `loading.tsx` built from `web/src/components/Skeletons.tsx`. Next.js
  streams it the moment the route is entered, so the frame and sheet stay put and only the
  content area shows placeholder rows until the server answers. The skeletons reuse the
  real container classes so nothing jumps when the data lands. Detail pages
  (`records/[id]`, `records/new`, `tasks/[id]`) fall back to `(app)/loading.tsx`.

**Phone.** The Map tab is a Leaflet page inside a WebView, and a WebView reloads whenever its
HTML string changes. That is wanted when the pins change, and wrong when the theme does:

- `src/lib/mapHtml.ts` writes every colour as a CSS variable and exposes
  `window.setTheme(palette, isDark)`.
- `RecordMap` memorises the HTML on the pins/zones/labels only (not the palette) and pushes
  the palette in through `setTheme`, so a theme switch repaints the map and keeps the zoom,
  the tiles and any open popup.
- The tab and stack navigators set `freezeOnBlur: true`, so a screen you are not looking at
  keeps its state without re-rendering when the theme context changes.

## Maps

Both clients draw the same Leaflet/OpenStreetMap picture. The website's Site map
(`web/src/components/LeafletMap.tsx`) and the phone's Map tab (`mobile/src/lib/mapHtml.ts`)
gather record pins into green bubbles that carry a count, and both open framed on every
plotted record - `fitBounds` with padding, capped at zoom 17 - so the village and the INTI
campus are in view together. The zone rings, the reader's own position, the basemap switch
and the "Add zone" draw tool are ordinary Leaflet layers and are never clustered. The two
other web maps keep their own framing: the dashboard overview fits the zones, and the
single-record map fits its one pin.

