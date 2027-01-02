# FieldOps

**Offline-first field data collection for environmental monitoring at Greenridge Site.**

FieldOps is a solo student capstone project: a mobile app for field workers and a web dashboard for supervisors and administrators, sharing one Supabase backend. Workers capture flora and biodiversity, soil and water, and environmental hazard records — with photos and GPS. They can fill in a form and save drafts offline, then submit and sync when signal returns. Records move through review, field-work and verification workflows.

> **Student capstone.** This repository is a portfolio project and uses seeded demo data. Deployment URLs and demo credentials in the repository are placeholders. Do not enter real personal data.

**Links:** [Dashboard demo (placeholder)](https://NEW-WEB-URL.example.com/) · [Setup](docs/SETUP.md) · [Architecture](docs/ARCHITECTURE.md) · [Project report](docs/PROJECT_REPORT.md)

<p align="center">
  <img src="docs/screenshots/web-dashboard.jpg" alt="FieldOps dashboard with record, review and site-health figures" width="720">
</p>

<p align="center">
  <img src="docs/screenshots/web-site-map.jpg" alt="Site map with clustered record pins over the monitoring zones" width="355">
  <img src="docs/screenshots/web-records.jpg" alt="Records list with filters and status chips" width="355">
</p>

## What it does

| Part | Folder | Built with | Used by |
| --- | --- | --- | --- |
| Mobile field app | `mobile/` | Expo SDK 58, React Native 0.88, TypeScript, expo-sqlite | Field workers, plus supervisors reviewing on the go |
| Web dashboard | `web/` | Next.js 15 (App Router), React 19, Tailwind CSS 4, TypeScript | Supervisors and administrators |
| Backend and database | `supabase/` | Supabase: PostgreSQL, Auth, Storage, Realtime, Edge Functions | Shared by both clients |

Both clients use **Leaflet** with OpenStreetMap tiles and share the same Supabase accounts, database and photo bucket.

### Core workflow

1. **Capture.** A field worker records one of three types: flora and biodiversity, soil and water, or an environmental hazard. The app attaches GPS, compressed photos, notes and type-specific fields such as species, water readings or hazard severity.
2. **Sync.** Offline, the form saves as a local SQLite draft to finish later from **My Records**. When online, submitting a finished record writes it to the local SQLite outbox first; the app uploads photos before inserting the record into Supabase. If the connection drops mid-save, the record stays queued and retries automatically.
3. **Review.** Supervisors and administrators see new records in the web dashboard, inspect photos, and approve or reject with feedback. The worker receives an in-app notification and comment.
4. **Act.** Any approved record can become field work: a supervisor assigns a worker with written instructions, priority and due date. The worker completes the job with a note and after photos, then a supervisor verifies and closes it or sends it back. Standalone tasks cover work with no source record.
5. **Monitor.** The dashboard shows site health, records, tasks, maps, zones, accounts, exports and an administrator-only activity log.

## Highlights

### Mobile app

- **Offline-first capture** using a SQLite outbox with `draft`, `pending` and `error` states. Offline, unfinished work is saved as a draft and submitted later from **My Records** once online; submitting needs a connection and queues the record locally first. Queued records upload automatically on reconnect or via **Sync now**.
- **Review on the move** for supervisors and administrators, with approve/reject decisions and comments.
- **Assigned work** and **standalone tasks**, with instructions, priority, due date, completion note and required after photos.
- **Field tools**: GPS capture, zone suggestion (never auto-selected), repeat-last-observation, an offline species catalogue labelled native / introduced / invasive, site weather from Open-Meteo, and an optional AI photo assistant for hazard and flora records on both mobile and web.
- **Photo handling**: camera or gallery input, client-side resizing/compression before upload, local storage reporting, and cleanup of abandoned photo files.
- **Map tab** with clustered record pins, type filters, a “my records only” view and a street/satellite basemap switch.
- **Notifications** for review decisions, assignments, verification and send-backs, plus an unread badge.
- **Three languages** (English, Bahasa Melayu, 简体中文), **light and dark themes**, and **over-the-air JavaScript updates** through expo-updates.
- **Account requests** with a required phone number; phone or email sign-in works without SMS. Sessions and the signed-in profile are cached for offline starts.

### Web dashboard

- **Live dashboard** with record and review totals, a site-health score, submission trends, zone breakdowns, a review queue, hazard severity and recent submissions.
- **Live updates** via Supabase Realtime, with a ten-second polling fallback when Realtime is unavailable.
- **Records** with search, filters (type, status, severity, zone, completion and dates), detail pages, signed photo links and an add-record form.
- **Review and field-work cards** for approving/rejecting, assigning work with instructions, comparing before/after photos, and verifying or reopening jobs.
- **Tasks** for standalone work, with the same assignment, completion and verification loop.
- **Interactive site map** with marker clustering, zone circles, zone drawing and deletion, basemap switch, and record popups.
- **Account management**: account requests, account creation, roles, deactivation/reactivation, password reset and deletion. Supervisors can edit field workers’ names and phone numbers; administrators control roles and approvals.
- **Exports**: filtered records as CSV and a hazard summary PDF.
- **Three languages**, **light / dark / system theme**, site weather in the header, and a **notification bell**.
- **Activity log** (administrators only) recording record and account changes.

### Backend

- PostgreSQL schema with six domain tables: `profiles`, `zones`, `records`, `tasks`, `notifications` and `audit_logs`.
- Row Level Security on every table, plus `security definer` functions for multi-step work-order rules.
- Private `record-photos` storage bucket with signed URLs and user-folder upload rules.
- Database triggers for profile creation, column protection, review timestamps and review notifications.
- Optional `analyze-record` Edge Function that calls Google Gemini while keeping the API key server-side.
- SQL seeds for five Greenridge Site zones, an optional INTI campus demo site, and a 70-record demo set with notifications and job states.

## Offline sync

<p align="center">
  <img src="docs/offline-sync-diagram.svg" alt="Capture on the phone, queue in a SQLite outbox, sync when the connection returns, then store in Supabase" width="720">
</p>

The phone treats its local SQLite database as the first destination, not the network:

- Offline, **Save record** is disabled and the form asks the worker to use **Save as draft**, which always works because it only writes to the phone. A draft is completed from **My Records** once online.
- Online, a finished record is written to the outbox with status `pending`. Its photos are files in the app’s document directory.
- The sync engine uploads each photo to the signed-in user’s storage folder, then inserts the record row as `pending`. Only after both succeed does it remove the outbox row and delete the local photo copies.
- A failed attempt gets status `error` with a message. The next sync run retries it. Only one sync run can be active at a time, so a record is not uploaded twice by overlapping triggers.
- The sync badge reports synced, syncing, offline, or needs-retry with the queue count.

## Technology choices

| Area | Choice | Why it fits |
| --- | --- | --- |
| Mobile | Expo / React Native / TypeScript | One codebase for Android and iOS, native access to camera, GPS, files and SQLite |
| Local storage | expo-sqlite | Real transactional storage for drafts, queue state and the last observation |
| Web | Next.js App Router / React / TypeScript | Server-rendered pages with cookies-based auth, server actions and route-level loading skeletons |
| Styling | Tailwind CSS | Shared design tokens and light/dark themes on the web |
| Backend | Supabase | Auth, PostgreSQL, Storage, Realtime and Edge Functions in one service |
| Security | PostgreSQL RLS + triggers + RPC functions | Permissions are enforced in the database, not only hidden in the UI |
| Maps | Leaflet + OpenStreetMap | Lightweight, no API key, same map model on phone and web |
| Localisation | Typed English / Malay / Chinese dictionaries | Consistent UI text across both clients |

## Quick start

Prerequisites: **Node.js 20+** (Node 22 matches CI) and a free **Supabase** project.

1. **Create the database.** From the project root, generate the combined SQL and run it in the Supabase SQL Editor:

   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\bundle-db-sql.ps1
   ```

   Paste `supabase/setup_all.sql` into **SQL Editor → New query → Run**. See [docs/SETUP.md](docs/SETUP.md) for the optional demo data, first-admin promotion and Realtime setup.

2. **Configure environment files.** Copy `web/.env.example` to `web/.env.local` and `mobile/.env.example` to `mobile/.env`, then add your Supabase project URL and publishable/anon key. The web dashboard also needs `SUPABASE_SERVICE_ROLE_KEY` on the server for account admin actions and phone sign-in. Never put the service role key in a `NEXT_PUBLIC_` variable or the mobile app.

3. **Run the web dashboard.**

   ```powershell
   cd web
   npm install
   npm run dev
   ```

4. **Run the mobile app.**

   ```powershell
   cd mobile
   npm install
   npx expo start
   ```

Full setup, deployment and troubleshooting are in [docs/SETUP.md](docs/SETUP.md) and [docs/DEPLOY.md](docs/DEPLOY.md).

## Checks

GitHub Actions runs the same checks on pushes to `main` and on pull requests:

```powershell
# Mobile
cd mobile
npx tsc --noEmit

# Web
cd web
npx tsc --noEmit
npm run build
```

## Demo access

The repository contains placeholder demo credentials rather than a live password:

| Role | Email | Password |
| --- | --- | --- |
| Field worker | `worker@example.com` | `PUT-DEMO-PASSWORD-HERE` |

For a local demo, create real accounts in Supabase Auth, promote your first administrator with the SQL in [docs/SETUP.md](docs/SETUP.md), and optionally run `supabase/07_demo_data.sql`.

## Project structure

```text
fieldops/
  README.md
  docs/
    SETUP.md             First install and local development
    DEPLOY.md            Supabase, Vercel, EAS Build and EAS Update
    ARCHITECTURE.md      System design, data flow and security
    DATABASE.md          Schema, enums, RLS, functions and seed data
    WORKFLOWS.md         Record, review and field-work lifecycles
    PROJECT_REPORT.md    Portfolio project report
  mobile/                Expo React Native app
  web/                   Next.js dashboard
  supabase/
    01..18_*.sql         Numbered schema, policies, functions and demo data
    functions/analyze-record/
  tools/                 Assisted setup and asset generation scripts
```

Generated files such as `supabase/setup_all.sql`, `web/.next`, `mobile/.expo` and `mobile/dist` are not committed.

## Documentation

| Document | What it covers |
| --- | --- |
| [docs/PROJECT_REPORT.md](docs/PROJECT_REPORT.md) | Problem, solution, architecture, engineering decisions, limitations and future work |
| [docs/SETUP.md](docs/SETUP.md) | Supabase, web and mobile setup, demo data, first admin and local troubleshooting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System components, offline sync, security, realtime updates, maps and cross-cutting features |
| [docs/DATABASE.md](docs/DATABASE.md) | Tables, enums, indexes, RLS rules, workflow functions and seed behavior |
| [docs/WORKFLOWS.md](docs/WORKFLOWS.md) | Record lifecycle, review, field work, standalone tasks and the permissions matrix |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deployment runbook for Supabase, Vercel, Android, iOS and over-the-air updates |

## Privacy and licence

This is a student project. Data in the demo comes from seed scripts and is fictional. A real deployment stores account details, profile phone numbers, field records, GPS coordinates, photos, comments, tasks, notifications and audit entries in one Supabase project. Row Level Security controls what each role may change, blocks pending, declined and deactivated accounts, and limits account data; active users can read site records and tasks. Neither client includes analytics or advertising SDKs.

The software is provided under the MIT licence, without warranty (see [`LICENSE`](LICENSE)). For security reports, follow [`SECURITY.md`](SECURITY.md) rather than opening a public issue.

## Author

Solo project by **Ye Zaw Tun** — mobile app, web dashboard and database/backend.
