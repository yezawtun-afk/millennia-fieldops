# Setup guide

This guide sets up FieldOps locally: one Supabase project, the Next.js web dashboard and the Expo mobile app.

**Prerequisites:** Node.js 20 or newer (Node 22 matches CI), npm, and a free [Supabase](https://supabase.com) account.

Commands below use PowerShell on Windows. They also work from any shell after replacing path separators and environment-file copying where needed.

---

## 1. Create the Supabase project

1. Sign in at [supabase.com](https://supabase.com) and create a new project.
2. Wait for the database to finish provisioning.
3. Open **Project Settings → API** and copy:
   - the **Project URL**, such as `https://<your-project-ref>.supabase.co`;
   - the **publishable key** or **anon public key**.

You will put these values in `web/.env.local` and `mobile/.env`. Never put the `service_role` secret in a mobile app or in a browser-visible variable.

---

## 2. Create the database

### 2.1 Run the main schema

From the project root, generate the combined SQL file:

```powershell
powershell -ExecutionPolicy Bypass -File tools\bundle-db-sql.ps1
```

This writes `supabase/setup_all.sql` from the numbered setup files in the right order (`01`–`06`, `09`, `10`, `12`, `13`, `15`, `16`, `17` and `18`), including the five Greenridge Site zones from `05_seed.sql`.

In Supabase:

1. Open **SQL Editor → New query**.
2. Paste the full contents of `supabase/setup_all.sql`.
3. Click **Run** and wait for success.

The bundle is generated and not committed. Re-run the script whenever the numbered SQL files change.

> **Upgrading an existing database instead of creating a fresh one?** Re-run the idempotent rule files listed in [DEPLOY.md](DEPLOY.md), or follow the comments at the top of each numbered file. Do not run the generated bundle on a database with real data unless you have reviewed what each file changes.

### 2.2 Enable Realtime (recommended)

The web dashboard uses Supabase Realtime for immediate updates and falls back to polling every ten seconds if Realtime is unavailable. To enable push updates, add the core tables to the `supabase_realtime` publication in **Database → Publications** (or **Realtime** settings), or run this in the SQL Editor:

```sql
alter publication supabase_realtime add table
  public.records,
  public.tasks,
  public.zones,
  public.notifications,
  public.profiles,
  public.audit_logs;
```

If a table is already in the publication, skip it or ignore the duplicate warning.

### 2.3 Optional data scripts

These files are deliberately left out of `setup_all.sql` because they change data.

| File | Purpose | Notes |
| --- | --- | --- |
| `07_demo_data.sql` | Builds the 70-record demo set, job states and notifications | **Deletes all existing records and notifications first.** Tasks and the activity log are left alone. Requires at least one approved field worker and one approved supervisor or administrator. |
| `08_backfill_profiles.sql` | Repairs accounts created before the profile trigger existed | Optional. Adds missing `profiles` rows for existing Auth users. |
| `14_inti_campus.sql` | Adds the three INTI campus zones and ten records | Optional second demo site. Do **not** run it after `07_demo_data.sql` if you want to keep the campus records `07` created; `14` replaces those ten records. |

`05_seed.sql` creates five zones around the Greenridge Site centre (`2.8140, 101.7582`). It is already included in `setup_all.sql` and is safe to re-run because it upserts by zone name.

`07_demo_data.sql` adapts to the available approved accounts. With only the five site zones it writes 14 records per zone. With the three `INTI %` zones present it writes 60 site records and 10 campus records. A complete demo is therefore `05_seed.sql` followed by `07_demo_data.sql`.

See [DEPLOY.md](DEPLOY.md) for the full database deployment checklist and [DATABASE.md](DATABASE.md) for the schema.

---

## 3. Run the web dashboard

```powershell
cd web
Copy-Item .env.example .env.local
npm install
```

Open `web/.env.local` and set:

- `NEXT_PUBLIC_SUPABASE_URL` — your Supabase project URL;
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — your publishable/anon key;
- `SUPABASE_SERVICE_ROLE_KEY` — your server-only `service_role` secret. This is required for account creation/administration from the dashboard and for phone-number sign-in. Keep it secret.

Start the development server:

```powershell
npm run dev
```

Open `http://localhost:3000`. Other scripts: `npm run build` for a production build and `npm start` to serve it.

> The dashboard has no public sign-up form. New field workers request accounts from the mobile app, and an administrator approves them in **Accounts**.

---

## 4. Run the mobile app

```powershell
cd mobile
Copy-Item .env.example .env
npm install
npx expo start
```

Open `mobile/.env` and set:

- `EXPO_PUBLIC_SUPABASE_URL` — your Supabase project URL;
- `EXPO_PUBLIC_SUPABASE_ANON_KEY` — your publishable/anon key;
- `EXPO_PUBLIC_WEB_URL` — the address of your web dashboard. Phone-number sign-in calls `/api/auth/login` on the dashboard, so this must point to a running or deployed dashboard. The example file contains a placeholder URL; replace it.

Then either:

- press **a** to open an Android emulator;
- press **i** for the iOS simulator (macOS only); or
- scan the QR code with Expo Go on a phone.

The app requests camera, location and media-library permissions for photos and GPS.

> For a device-like test of notifications, updates and native modules, use an EAS preview build rather than Expo Go. See [DEPLOY.md](DEPLOY.md).

---

## 5. Create your first administrator

The first account needs to be promoted with SQL because no administrator exists yet.

### Option A: create the account in Supabase Auth

1. In Supabase, open **Authentication → Users → Add user**.
2. Enter an email and password and confirm the user.
3. The `handle_new_user` trigger creates a `profiles` row for the new user as `field_worker` with status `pending`.
4. In the SQL Editor, promote that account:

```sql
update public.profiles
set role = 'admin', status = 'approved'
where email = 'you@example.com';
```

### Option B: request an account from the mobile app

After the web dashboard is configured and running (or deployed):

1. Open the mobile app and tap **Request an account**.
2. Submit your name, phone number, optional email and password.
3. In the SQL Editor, promote the new profile by email or phone:

```sql
update public.profiles
set role = 'admin', status = 'approved'
where email = 'you@example.com';

-- or, for a phone-first account:
update public.profiles
set role = 'admin', status = 'approved'
where phone = '+60123456789';
```

Sign out and sign back in. The **Accounts** page now lets you approve requests, create accounts and manage roles.

### Optional demo data

After at least one field worker is approved (create one from **Accounts**) and at least one supervisor or administrator exists, you can run `supabase/07_demo_data.sql` in the SQL Editor to populate the dashboard and map. Remember that it deletes existing records and notifications first.

---

## 6. AI photo assist (optional)

AI photo assist is optional. Without it, workers can still complete every form by hand. The same deployed function serves both the mobile app and the web dashboard; no extra web environment variable is needed.

The feature needs a Supabase Edge Function and a Google AI Studio API key stored as a Supabase secret:

```powershell
npx supabase login
npx supabase secrets set GOOGLE_AI_STUDIO_KEY=your-key-here --project-ref <your-project-ref>
npx supabase functions deploy analyze-record --project-ref <your-project-ref> --use-api
```

Do not add the Google key to `web/.env.local` or `mobile/.env`. See [`supabase/functions/analyze-record/README.md`](../supabase/functions/analyze-record/README.md) for model options, request format and error codes.

---

## 7. Windows tip: keep heavy folders out of OneDrive

If the repository lives inside OneDrive, syncing `node_modules` and `web\.next` can be slow and can occasionally corrupt dependency files.

The helper script moves those folders to `%LOCALAPPDATA%\node_modules-store` and leaves Windows junctions in their place. OneDrive skips junctions.

```powershell
# from the project root
powershell -ExecutionPolicy Bypass -File tools\onedrive-links.ps1
```

Run it after a fresh clone, after copying the project to another machine, or whenever `mobile\node_modules`, `web\node_modules` or `web\.next` reappears as a normal folder. If dependencies are missing afterward, run `npm install` again inside that package folder.

---

## 8. Next steps

- Deploy the dashboard and build the Android app: [DEPLOY.md](DEPLOY.md)
- Understand the code: [ARCHITECTURE.md](ARCHITECTURE.md)
- Inspect the schema and policies: [DATABASE.md](DATABASE.md)

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Invalid API key`, blank data or failed requests | Re-check the Supabase URL and publishable/anon key in `web/.env.local` and `mobile/.env`. Restart the dev server after editing env files. |
| Account creation or phone sign-in says “not configured” | Add a valid `SUPABASE_SERVICE_ROLE_KEY` to the server environment (`web/.env.local` locally, Vercel environment variables when deployed). Never expose it with a `NEXT_PUBLIC_` prefix. |
| A new user cannot read or do anything | New accounts start as `pending` field workers. Approve them in **Accounts** or promote them with SQL. |
| Account request fails because tables/columns are missing | Run `supabase/setup_all.sql` (or the relevant numbered migrations) in the SQL Editor. |
| Photos upload but do not appear | Confirm the private `record-photos` bucket exists by running `03_storage.sql`, and make sure you are signed in. |
| Mobile queue stays at “waiting to upload” | Check the phone has internet and `EXPO_PUBLIC_SUPABASE_URL` / key are correct. The queue retries automatically; use **Sync now** on Home to retry immediately. |
| Phone sign-in fails but email sign-in works | Ensure the web dashboard is running/reachable at `EXPO_PUBLIC_WEB_URL` and that it has `SUPABASE_SERVICE_ROLE_KEY` configured. Phone sign-in uses the dashboard’s `/api/auth/login` route. |
| Web dashboard does not refresh immediately | Enable Realtime for the core tables (section 2.2). Polling still refreshes every ten seconds as a fallback. |
| `Cannot find module 'expo/config-plugins'` or dependency warnings on Windows | `mobile/package.json` or `node_modules` may have been altered by OneDrive sync. Run `git checkout -- mobile/package.json mobile/package-lock.json`, then `npm install` in `mobile/`, then run `tools\onedrive-links.ps1`. |
| `eas: command not found` | Install the EAS CLI (`npm install -g eas-cli`) and open a new terminal. See [DEPLOY.md](DEPLOY.md). |
