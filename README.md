# Millennia FieldOps

A field data collection system for Millennia Village, built to the project proposal.

[**Open the live dashboard**](https://millennia-fieldops-rewrite.vercel.app/) ·
[Project report](docs/PROJECT_REPORT.md) · [Deployment runbook](docs/DEPLOY.md)

<p align="center">
  <img src="docs/screenshots/web-dashboard.jpg" alt="Overview dashboard with record, review and village-health figures" width="720">
</p>

<p align="center">
  <img src="docs/screenshots/web-site-map.jpg" alt="Site map with clustered record pins over the monitoring zones" width="355">
  <img src="docs/screenshots/web-records.jpg" alt="Records list with filters and status chips" width="355">
</p>

## Demo accounts

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@millennia.my` | `Admin1234` |
| Supervisor | `supervisor@millennia.my` | `Super1234` |
| Field worker | `worker@millennia.my` | `Worker1234` |

The public site runs on seeded demo data. Do not enter real personal data — see
[Privacy and demo use](#privacy-and-demo-use).

Three parts share one Supabase backend, one database and one set of accounts:

| Part | Folder | Technology | Who uses it |
| --- | --- | --- | --- |
| Mobile field app | `mobile/` | React Native (Expo) + TypeScript + expo-sqlite | Field workers, and supervisors reviewing on the go |
| Web admin dashboard | `web/` | Next.js (App Router) + TypeScript + Tailwind CSS | Supervisors & admins |
| Backend & database | `supabase/` | Supabase (PostgreSQL, Auth, Storage, REST API) | Shared |

Maps use **Leaflet.js** with **OpenStreetMap** tiles in both parts, so the phone and
the dashboard draw the same picture.

## How it works

Capture is offline-first. The phone writes the record and its photos to a local SQLite
outbox straight away; a sync engine uploads them when a connection appears, one item at a
time; only then does the record appear in the dashboard's review queue. A failed upload
stays in the outbox and is retried, so losing signal mid-visit never loses work.

<p align="center">
  <img src="docs/offline-sync-diagram.svg" alt="Capture on the phone, queue in a SQLite outbox, sync when the connection returns, then store in Supabase" width="720">
</p>

Above that sits Supabase Auth and row-level security: the same account works on phone and
dashboard, and the database, not the UI, decides which rows and photos each role may read
or write. The dashboard re-fetches in the background, so a record synced from the field
appears there without a manual refresh.

---

## Status: deployed and demo-ready (Dec 2026)

| Component | Where | Notes |
| --- | --- | --- |
| Web dashboard | https://millennia-fieldops-rewrite.vercel.app/ | Next.js on Vercel, redeployed on every push to `main` |
| Android app | EAS Build (APK, internal distribution) | version `2.2.0`, native runtime for the current over-the-air channel; build profiles in `mobile/eas.json`. JavaScript changes after that arrive over the air (`eas update`, branch `preview`) and never change the version number. The current APK is attached to the [latest release](https://github.com/yezawtun-afk/millennia-fieldops/releases/latest) |
| Database | Supabase | schema, 8 monitoring zones (5 around the village, 3 on the INTI campus) and the demo records loaded — 73 at the time of writing, seeded by `07_demo_data.sql` |

Demo accounts and a full end-of-project snapshot live in
[`docs/PROJECT_REPORT.md`](docs/PROJECT_REPORT.md); the deployment runbook
is [`docs/DEPLOY.md`](docs/DEPLOY.md).

---

## The three parts

### 1. Mobile app (`mobile/`) - for field workers
- **Email or phone number + password** sign-in (Supabase Auth), session kept on the phone.
  The profile is cached too, so the app still knows who you are when it starts with no
  connection. Phone sign-in needs no SMS: the number is resolved by the web dashboard's
  `/api/auth/login` route (see the note in `docs/DEPLOY.md`).
- **Request an account** instead of instant sign-up: the form asks for name, **phone number**
  (required - it is how you sign in), an optional email address and a password. An
  administrator approves or declines the request in the web dashboard; until then the
  account cannot read any data. Phone-first accounts get a private placeholder address
  internally, because Supabase Auth needs one; the dashboards never show it.
- Capture **flora & biodiversity**, **soil & water** and **environmental hazard** records.
- **Three languages**: English (default), Bahasa Melayu and 简体中文. The globe button in the
  header switches instantly and the choice is remembered on the phone.
- **Light and dark mode**, switched from the side panel and remembered on the phone. The
  web dashboard stays light. Dark is a hand-picked green-tinted charcoal set, not the light
  palette inverted: every text/background pair was chosen again so it clears about 4:1, the
  keyboard and caret follow it, and the map tiles are dimmed by the same switch. The app now
  holds the splash screen until the saved choice is read, so a dark-mode user never sees a
  white flash at start. Switching the theme **repaints the map in place** - the page reads
  its colours from CSS variables and the app pushes a new palette in - so it keeps the zoom,
  the tiles and any open popup instead of reloading the WebView. Tabs you are not looking at
  also stop re-rendering (`freezeOnBlur`), which is what made the switch feel heavy before.
- Automatic **GPS** (expo-location) and **photos** (expo-camera / expo-image-picker).
  Photos are **compressed on the phone before upload** (long edge 1600 px, quality 0.6,
  a second pass for very large files), so uploads use less data and storage.
- **Offline-first**: records and photos are saved in **SQLite** (expo-sqlite). Offline, the
  app says so and asks you to use **Save as draft** (the "Save record" button needs a
  connection); a draft is opened from My Records and submitted later. Records already
  queued upload automatically when a connection returns ("Sync now" also available).
- **Profile → On this phone** shows what the stored photos take up, split into the ones a
  draft or queued record still needs and the **leftovers** (shots from a form that was
  abandoned, or left behind when the app was killed mid-capture). One button deletes only
  the leftovers; the server copies are never touched. A photo leaves the phone by itself
  as soon as its record uploads. Account details on the same screen are **read-only**: an
  administrator or supervisor changes the name and phone number from the web, and an
  administrator resets the password there.
- A **sync badge** on Home shows the truth at a glance: synced, syncing… (with the
  number left), offline (number queued), plus an amber **needs retry** state and a
  relative "last upload" time.
- **Supervisors and admins can review records on the phone**: the Review tab lists pending
  records oldest first and opens a full record with Approve / Reject (a comment is required
  to reject). Field workers never see the tab.
- **My Records** shows each record's review status and the supervisor's comment -
  and lets the worker **delete their own record while it is still pending**
  (also useful: cancel anything still sitting in the upload queue).
- **Assigned tasks** (Home and My Records) list the work a supervisor has handed over:
  repairs and re-tests on any approved record, plus **standalone tasks** that have no
  record behind them ("clear the drain at Block C"). Each row opens the finish screen,
  which shows the supervisor's **instructions**, the priority, the due date and the
  before photo, and asks for a note and at least one after photo.
- **Site map for every role**: the Map tab plots every record that has GPS, coloured by
  type, over the monitoring zones - the same Leaflet/OpenStreetMap picture as the
  website, inside a WebView. Tap a pin to open the record, filter by type, or switch to
  your own records only.
- **Notifications** tell the worker when a record is approved or rejected, when work is
  assigned to them and when a job is verified or sent back - announced on the phone within
  ~20 seconds while the app is open, with an unread badge on the tab.
- **Updates from inside the app**: expo-updates / EAS Update, so JavaScript improvements
  can be published without reinstalling the APK. The app checks on launch, and the
  **Version** row at the bottom of the side panel checks on demand and offers a restart
  when a new one is waiting. (The build that introduced this had to be installed once -
  after that, updates are over the air.)
  A published update never changes the version number: `2.2.0` identifies the native
  build, not the JavaScript running inside it.
  The Supabase values must exist as EAS environment variables for `preview`/`production`
  before publishing, or the update ships without a backend URL; see `docs/DEPLOY.md`.

### 2. Web dashboard (`web/`) - for supervisors and admins
- Secure login with **email or phone number** and a password, role-based access
  (supervisor vs admin). Deactivated, pending and declined accounts are refused by the
  database as well as by the app.
- Dashboard statistics: counts by type, status, **zone** and date, plus hazards by severity.
- Records management: search, filter, view full details and photos.
- **Field work on any approved record**: assign a field worker with **instructions for the
  worker**, a priority and a due date, then compare before/after photos and either verify &
  close the job or send it back. The same loop runs for hazards, flora surveys and soil &
  water re-tests.
- **Tasks** page (supervisors and admins): standalone work that has no source record, such
  as "clear the drain at Block C". Create it, assign it with instructions, watch the open
  work ordered by urgency, and verify the finished job like any other.
- Interactive **Leaflet map** of the site: records are gathered into green bubbles that
  carry a count until you zoom in, and the view opens framed on every plotted record rather
  than a fixed centre, so the village and the INTI campus are both in sight. Records are
  plotted over the monitoring zones.
- **Add a monitoring zone straight from the map** (supervisors and administrators):
  press *Add zone*, click the centre, drag the radius slider with a live preview, type a
  name, pick a colour and save - the circle appears without leaving the map. Clicking a
  zone on the map deletes it; its records are kept and simply lose the zone.
- Review and verification: approve/reject with a comment (sent back to the worker).
- **Live pages**: every screen re-fetches its data in place every ten seconds in the
  background (no badge or spinner in the header), so a record sent from the phone appears
  without pressing refresh - and anything half-typed, such as a review comment, is kept.
- **Quick tabs**: a page you have already opened is reused from the browser's router cache
  for thirty seconds (`experimental.staleTimes` in `web/next.config.mjs`), so going back to
  Records or Overview is instant instead of another round trip. A first visit paints a
  **skeleton of that page** (title, figures, table rows) the moment the link is clicked -
  each route has its own `loading.tsx`, built from `web/src/components/Skeletons.tsx` - and
  the real content replaces it without the layout jumping.
- **Notification bell** in the header: a red dot for field workers when a decision on one
  of their records is unread, and for supervisors/admins when records have arrived since
  they last opened the bell. The panel lists the news and can mark it all read.
- **User management**: review account requests (approve / decline), create accounts, assign
  roles, **deactivate/reactivate**, **reset a password**, and **delete** an account
  permanently (refused for anyone who already submitted field records - deactivate those
  instead). Supervisors open the same page to correct a field worker's **name or phone
  number**; roles, approvals and passwords stay with administrators.
- **Delete records**: administrators can remove a record permanently (bin icon in the
  records list or on the record page); its photos and notifications go with it.
- Monitoring **zones**: draw a new one on the map; delete one from its popup (its records
  keep their details and become unzoned).
- **Reports and export**: CSV of filtered records and a **PDF hazard summary**.
- **Three languages** (English, Bahasa Melayu, 简体中文) with a language picker in the
  header; the choice is stored in a cookie.
- **Activity log** (administrators only): an append-only audit trail of record and account
  changes, e.g. "Supervisor Sarah approved Record #104" or "Admin Alex deleted User #12".

### 3. Backend (`supabase/`)
- PostgreSQL schema with enums, indexes, Row Level Security and triggers.
- Supabase Storage bucket for photos.
- SQL seeds for the **5 village zones** (`05_seed.sql`), the optional **3 INTI campus
  zones** (`14_inti_campus.sql`) and the **70-record demo set** (`07_demo_data.sql`).

---

## Quick start

Full step-by-step instructions are in [`docs/SETUP.md`](docs/SETUP.md). In short:

1. Create a free project at https://supabase.com.
2. In the Supabase **SQL Editor**, run `supabase/setup_all.sql` — a generated
   one-paste bundle of the numbered setup files, `01_schema` through
   `18_profile_permissions` (regenerate it with `tools/bundle-db-sql.ps1`, or
   paste the numbered files in order). `07_demo_data`, `08_backfill_profiles` and
   `14_inti_campus` are left out because they change data; `11_zone_control` is superseded
   and repeats rules already in `01` and `02`. Those extras are documented in
   `docs/DEPLOY.md`. Upgrading a live database instead? Run `01_schema.sql`,
   `02_policies.sql`, `04_triggers.sql`, `09_delete_own_pending.sql`, `10_audit_logs.sql`,
   `12_job_completion.sql`, `13_remediation.sql`, `15_field_work.sql`, `16_tasks.sql`,
   `17_work_instructions.sql` and `18_profile_permissions.sql` again — all eleven are safe
   to re-run.
3. Copy your project URL and publishable/anon key into `web/.env.local` and
   `mobile/.env`. For cloud builds **and over-the-air updates**, also store them on
   EAS (the `env` block in `mobile/eas.json` covers builds; `eas env:set` covers
   `eas update` - see `docs/DEPLOY.md`).
4. `cd web && npm install && npm run dev` for the dashboard.
5. `cd mobile && npm install && npx expo start` for the mobile app.

To ship it: `docs/DEPLOY.md` covers the EAS cloud APK build (including the
`web/.next`-ignore gotcha), Vercel deployment with root directory `web`, and
database seeding / admin promotion / troubleshooting.

Architecture and the database diagram are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATABASE.md`](docs/DATABASE.md)
and [`docs/WORKFLOWS.md`](docs/WORKFLOWS.md).

---

## Checks before you push

Both parts are TypeScript, so these two commands catch almost every mistake. Run them
from the repo root in PowerShell:

```powershell
cd mobile; npx tsc --noEmit; cd ..
cd web; npm run build
```

- `npx tsc --noEmit` type-checks the phone app without building anything. It takes about a
  minute and prints nothing when the code is clean.
- `npm run build` compiles the dashboard the way Vercel will. A broken page, a bad import
  or a Supabase query with the wrong types fails here, before it reaches production.

Pushing to `main` is the deploy: Vercel rebuilds `web/` automatically, and the phone app
takes only an `eas update` (see `docs/DEPLOY.md`). The same two checks also run in GitHub
Actions on every push and pull request (`.github/workflows/verify.yml`), so the commit
carries a pass or fail mark either way.

---

## Project layout

```text
millennia-fieldops/
  README.md                 This file: what the system is and how to run it
  docs/
    SETUP.md                Step-by-step first install
    DEPLOY.md               Shipping: EAS APK build, over-the-air updates, Vercel
    ARCHITECTURE.md         How the three parts fit together
    DATABASE.md             Schema, enums, policies, triggers
    WORKFLOWS.md            The day-to-day flows (capture -> sync -> review)
    PROJECT_REPORT.md       End-of-project report and demo accounts
  supabase/
    01..18_*.sql            Numbered setup: schema, policies, storage, triggers,
                            seed, demo data, audit log, zones, job completion,
                            field work, standalone tasks, work instructions,
                            profile permissions
    functions/analyze-record  Edge function for the AI photo suggestion
  tools/                    Regenerate what is generated, never hand-edit it:
                            build-leaflet-bundle.js     inlined Leaflet for the phone map
                            build-markercluster-bundle.js  inlined marker clustering
                            bundle-db-sql.ps1           supabase/setup_all.sql
                            make-app-icons.ps1          app icon and splash art
                            onedrive-links.ps1          junction workaround for OneDrive
  web/                      Next.js dashboard (TypeScript + Tailwind)
    src/app/                Routes: login, dashboard, records, tasks, map, users, audit;
                            each tab has a loading.tsx skeleton
    src/app/api/            Login, account request, CSV/PDF export
    src/components/         Shell, tables, map, review panel, zones, loading skeletons;
                            overview/ panels
    src/i18n/               EN / MS / ZH dictionaries and the server helper
    src/lib/                Supabase clients (client, server, admin, middleware), data
                            queries, health scores, CSV and PDF writers
  mobile/                   Expo React Native app (TypeScript)
    App.tsx                 Theme provider, splash hold, fonts, navigation tree
    src/theme.ts            Colour palettes, spacing, radius, type scale, shadows
    src/screens/            One file per screen
    src/components/         Framed sheets, fields, map WebView, sidebar, sync badge,
                            storage card
    src/navigation/         Tab bar, stack, headers
    src/context/            Auth and sync providers
    src/i18n/               EN / MS / ZH dictionaries
    src/lib/                Supabase, SQLite queue, sync, GPS, photos, AI, weather,
                            zones, map HTML, inlined Leaflet bundles
    patches/                patch-package fixes applied on install
```

Generated files are not committed: `supabase/setup_all.sql`, `mobile/dist`,
`mobile/.expo`, `web/.next`, `web/next-env.d.ts`. Rebuild the first with
`tools/bundle-db-sql.ps1`; the rest are produced by the tools themselves.

## Privacy and demo use

This is a student project. The public site runs on seeded demo data with fictional names and
places — please do not enter real personal data.

A real deployment stores:

- account details (name, phone number, optional email) and the password hash, in Supabase Auth;
- field records: text, readings, the GPS position of the record, and photos;
- review comments, tasks, notifications and a record of who changed what.

Signed-in users see data by role: a field worker sees their own records and assigned tasks,
while supervisors and admins see the whole site. Rows and photos live in the same Supabase
project. There is no analytics or advertising SDK in either client.

To ask a question, or to have an account or record removed, email **yezawt82@gmail.com**. The
software is provided under the MIT licence, without warranty (see [`LICENSE`](LICENSE)); to
report a security problem, follow [`SECURITY.md`](SECURITY.md) instead of opening a public
issue.

## Team

Solo project by **Ye Zaw Tun** — mobile app (`mobile/`), web dashboard (`web/`) and
database/backend (`supabase/`).
