# Deploy guide

Three parts are deployed separately:

| Part | Where it runs | Host |
| --- | --- | --- |
| Database, auth, photo storage and optional AI function | Supabase cloud | Supabase |
| Web dashboard (`web/`) | Serverless web app | Vercel (or any Node.js host) |
| Mobile app (`mobile/`) | On Android and iOS phones | Expo EAS Build (APK / AAB / iOS) and EAS Update |

The commands below are written for Windows PowerShell. Replace every `<placeholder>` with your own value. These instructions are a guide only; no deployment runs automatically on this branch.

## 0. Prerequisites

```powershell
node --version          # 20 or newer recommended; 22 matches CI
npm install -g eas-cli  # Expo build and update tool
eas login               # your own free expo.dev account
eas whoami              # confirm the signed-in account
```

You also need:
- a Supabase project with the FieldOps schema applied (see [SETUP.md](SETUP.md));
- a Vercel account (or another host) for the web dashboard;
- an Expo account for mobile builds and updates.

## 1. Build and distribute the mobile app

An **APK** is the installable Android file. EAS builds it on Expo's servers, so Android Studio is not required locally.

### 1.1 Build the preview APK

From the project root:

```powershell
cd mobile
eas build --platform android --profile preview
```

- On the first build, answer **Y** to **Generate a new Android Keystore?** and keep that keystore in your Expo account; future builds need the same signing key. If building non-interactively, create/configure the keystore first.
- The build uploads the project and takes roughly 10–20 minutes on Expo's servers.
- When it finishes, the CLI prints a build page URL. Open it on the phone or scan its QR code and install the APK. The app appears as **FieldOps** and does not need Expo Go.

The profiles in `mobile/eas.json` determine how builds are made:

| Profile | Output | Use it for |
| --- | --- | --- |
| `preview` | `.apk`, internal distribution | Testing and demos |
| `production` | `.aab` | Google Play submission |

Both profiles set `autoIncrement: true`, so new builds get a fresh Android version code. Each profile also names a channel (`preview` or `production`) used by EAS Update.

Before building against your own Supabase project, confirm the public Supabase settings are available to the build: check the `env` block in `mobile/eas.json` (the `mobile/.env` file is git-ignored and is not uploaded to EAS). Only public values such as the Supabase URL and publishable/anon key belong there; never put a service role key in the mobile project.

### 1.2 Publish JavaScript updates

The app uses **expo-updates**, so JavaScript and asset changes can reach installed builds without a new APK or store release:

```powershell
cd mobile
eas update --channel preview --environment preview --message "what changed"
```

- Updates are delivered on the build's channel. `preview` packages receive `preview` updates; `production` packages receive `production` updates (use `--channel production --environment production` for those).
- The app checks on launch; users can also use the side panel **Version** row to check and restart into an update.
- An update changes only the JavaScript bundle. The native version in `mobile/app.json` (`expo.version`) and `runtimeVersion` policy identify the native build; publish updates against a matching runtime. Bump `expo.version` when shipping a native change.
- Only JavaScript changes can go over the air. Any native change (new Expo package, permission change, icon or `app.json` plugin change) requires a new build.
- Before publishing updates, set the public Supabase values and web URL as EAS environment variables for the environments you use, because `eas update` bundles from the EAS environment rather than from a local `.env`:

  ```powershell
  cd mobile
  eas env:set --name EXPO_PUBLIC_SUPABASE_URL --value "https://<your-project-ref>.supabase.co" --environment preview --environment production --visibility plaintext --non-interactive
  eas env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "your-publishable-key" --environment preview --environment production --visibility plaintext --non-interactive
  eas env:set --name EXPO_PUBLIC_WEB_URL --value "https://fieldops-yezawtun.vercel.app" --environment preview --environment production --visibility plaintext --non-interactive
  ```

- Phone-number sign-in on the mobile app calls the web dashboard's `/api/auth/login` route. `EXPO_PUBLIC_WEB_URL` must point to a reachable dashboard configured with `SUPABASE_SERVICE_ROLE_KEY`. If `EXPO_PUBLIC_WEB_URL` is unset, check the fallback constant in `mobile/src/lib/api.ts` (the repository falls back to `https://fieldops-yezawtun.vercel.app`).
- If an update bundles every platform and fails on the web-only `expo-sqlite` worker, publish per native platform instead:

  ```powershell
  eas update --channel preview --environment preview --platform android
  eas update --channel preview --environment preview --platform ios
  ```

- To undo a bad update, roll back the update group with `eas update:rollback <update-group-id> --non-interactive` (or publish a new update from a good commit).
- After publishing, it is good practice to verify that the installed build actually contains the new bundle and the expected Supabase URL. Check the update in EAS or the Version screen in the app.

### 1.3 iOS distribution (optional)

The React Native source supports iOS, and camera/location/photo permission text is configured in `mobile/app.json`. Installing on iPhones for other people requires Apple signing through the paid Apple Developer Program:

1. Add an iOS `bundleIdentifier` in `mobile/app.json` if it is not already set to your own identifier.
2. Build with EAS:

   ```powershell
   cd mobile
   eas build --platform ios --profile preview
   ```

   EAS can run the iOS build remotely without a Mac and prompts for Apple credentials to create certificates and provisioning profiles.
3. For TestFlight, build with `--profile production`, submit to TestFlight, and invite testers in App Store Connect.

iOS public distribution is not possible without an Apple Developer account.

## 2. Deploy the web dashboard to Vercel

1. Sign in to [Vercel](https://vercel.com) and create a new project from your Git repository. If your repository is private, grant the Vercel GitHub app access.
2. Set **Root Directory** to `web` so Vercel finds the Next.js app inside the subfolder.
3. Framework preset should detect **Next.js**; leave build and output settings at their defaults.
4. Add these environment variables for the Production (and Preview, if wanted) environment:

   | Name | Value | Notes |
   | --- | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<your-project-ref>.supabase.co` | Supabase Project Settings → API |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | your publishable/anon key | Public; protected by Row Level Security |
   | `SUPABASE_SERVICE_ROLE_KEY` | your `service_role` secret | **Server-only and sensitive.** Required for account administration, account requests and phone sign-in |

5. Deploy. The first build usually takes a few minutes and gives a URL such as `https://fieldops-yezawtun.vercel.app`.

Every push to the production branch redeploys the dashboard automatically.

> Phone sign-in and account requests rely on server routes (`/api/auth/login`, `/api/auth/request-account`) that use the service role on the server to resolve or create accounts. Without `SUPABASE_SERVICE_ROLE_KEY`, email sign-in still works, but those features return a configuration error. Never expose the service role key in a `NEXT_PUBLIC_` variable or in the mobile app.

Command-line alternative:

```powershell
cd web
npm install -g vercel
vercel login
vercel link
vercel env add NEXT_PUBLIC_SUPABASE_URL production
vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY production
vercel env add SUPABASE_SERVICE_ROLE_KEY production
vercel --prod
```

`vercel env add` prompts for each value. Add the same variables to Preview if you want preview deployments to work too.

### Post-deployment notes

- **Realtime and live refresh:** the dashboard refreshes when Supabase Realtime reports changes and falls back to polling every 10 seconds. Enable the relevant tables in the `supabase_realtime` publication as described in [SETUP.md](SETUP.md).
- **CSV and PDF exports:** the export route is restricted to supervisors and administrators. The PDF writer (`pdfkit`) is kept as a server external package in `web/next.config.mjs`; keep that setting.
- **Caching and skeletons:** tabs reuse the Next.js client router cache for 30 seconds (`experimental.staleTimes.dynamic` in `web/next.config.mjs`); each app tab has a `loading.tsx` skeleton. This is intentional fine-tuning, not an error.
- **Function region:** serverless functions default to the Vercel project region. If the dashboard feels slow against a Supabase project in another region, pin functions closer to the database (for example with `web/vercel.json` and `"regions": ["sin1"]`) if your Vercel plan allows region selection.
- **Session checks:** middleware checks the Supabase user session on navigation so deactivated or declined accounts cannot use the dashboard.
- **Accounts:** the web dashboard has no public sign-up page. Users request accounts from the mobile app and an administrator approves them in **Accounts**, or an administrator creates accounts there.

## 3. Prepare the Supabase database

Full fresh-project steps are in [SETUP.md](SETUP.md). In short:

1. Create a Supabase project and copy its URL and publishable/anon key.
2. Generate the combined fresh-install script and run it in **SQL Editor → New query**:

   ```powershell
   powershell -ExecutionPolicy Bypass -File tools\bundle-db-sql.ps1
   ```

   `supabase/setup_all.sql` includes `01`–`06`, `09`, `10`, `12`, `13`, `15`, `16`, `17` and `18`, including the storage bucket, RLS, triggers, workflow functions and five Greenridge Site zones. The bundle is generated and not committed.

3. Enable Realtime for `records`, `tasks`, `zones`, `notifications`, `profiles` and `audit_logs` (recommended; see [SETUP.md](SETUP.md)).
4. Create your first administrator and sign in. You can promote an existing Auth/profile row in SQL:

   ```sql
   update public.profiles
   set role = 'admin', status = 'approved'
   where email = 'you@example.com';
   ```

   For a phone-first account, match `where phone = '+60123456789';` instead.

5. Optional demo data:
   - `07_demo_data.sql` deletes all existing records and notifications and rebuilds a 70-record demo set with job states and 114 notifications. Tasks and audit logs are untouched. It needs an approved field worker, an approved supervisor/admin and at least one zone.
   - `05_seed.sql` + `07_demo_data.sql` is a complete demo. The five site zones get 14 records each when only those zones exist.
   - If the three `INTI %` zones also exist, `07` writes 60 main-site records (12 per zone) and 10 campus records instead.
   - Do not run `14_inti_campus.sql` after `07_demo_data.sql` to “top up” the campus: it resets records in those three zones, including the ten `07` created. Use it only when adding or resetting the campus on a database whose other records you want to keep.
   - `08_backfill_profiles.sql` repairs missing profile rows for accounts created before the schema/trigger existed.

### Upgrading an existing database

The rule files are written to be safe to re-run on an existing database. Re-run the relevant numbered setup files affected by an update in numeric order (for example `04_triggers.sql`, `10_audit_logs.sql`, `13_remediation.sql`, `15_field_work.sql`, `16_tasks.sql`, `17_work_instructions.sql`, `18_profile_permissions.sql`), and re-apply any changed files such as `02_policies.sql` and `03_storage.sql` when their rules change. Avoid re-running `05_seed.sql` on a project where zones were moved manually unless you want the default zone positions restored. Do not run `07_demo_data.sql` on real data because it deletes all records and notifications.

## 4. AI photo assist (optional)

The optional AI photo assist on both the mobile app and the web dashboard (hazard and flora records) calls a Supabase Edge Function in `supabase/functions/analyze-record/`. The Google API key stays in Supabase secrets, never in a frontend environment file.

```powershell
npx supabase login
npx supabase secrets set GOOGLE_AI_STUDIO_KEY=your-key-here --project-ref <your-project-ref>
npx supabase functions deploy analyze-record --project-ref <your-project-ref> --use-api
```

Get a key from [Google AI Studio](https://aistudio.google.com/app/apikey). The optional `GEMINI_MODEL` secret overrides the default model. If the function or secret is missing, the app still works; photo assist simply reports that AI is not configured and workers fill the form manually. See [`supabase/functions/analyze-record/README.md`](../supabase/functions/analyze-record/README.md) for details.

## Troubleshooting

| Symptom | Likely fix |
| --- | --- |
| `eas: command not found` | Open a new terminal after installing `eas-cli`, or install it globally with `npm install -g eas-cli`. |
| `You have access to multiple accounts` | Add `--account <your-expo-account>` to the command. |
| Keystore prompt fails in non-interactive mode | Run the build without `--non-interactive` so you can answer the keystore question, or configure the keystore first. |
| `EAS project not configured` | Run `eas init --account <your-expo-account>` inside `mobile/` and commit the generated project settings. |
| `EPERM: operation not permitted, symlink ...` while uploading to EAS | EAS copies the project and can trip over Windows junctions or folder rules with trailing slashes in `.gitignore`. Use folder ignore rules without a trailing slash (for example `web/.next`) and avoid including build output. |
| `Failed to resolve plugin ... node modules` | Install dependencies inside `mobile/` with `npm install`. If using the OneDrive helper, see [SETUP.md](SETUP.md). |
| APK installs but shows a blank or network error screen | The public Supabase URL/key were not included in the build. Check the `env` block in `mobile/eas.json` or EAS environment variables, then rebuild. |
| APK install says “App not installed” | An APK with the same version code is installed. Uninstall the old app (this clears unsent drafts) or rely on `autoIncrement: true` and rebuild. |
| Vercel build fails with “No Next.js version detected” | Set the Vercel **Root Directory** to `web`. |
| Deployed dashboard loads but pages error | Missing or wrong environment variables on Vercel. Add/correct them and redeploy. |
| Account creation, account requests or phone sign-in says not configured | `SUPABASE_SERVICE_ROLE_KEY` is missing or wrong in the server environment. It must not be a `NEXT_PUBLIC_` variable. |
| Installed app does not receive an EAS update | Confirm the update channel matches the build profile (`preview`/`production`), the runtime version matches `mobile/app.json`, and the bundle was published for the same Expo project that built the APK. A build only receives updates from its own EAS project and channel. |
| `eas update` fails with “channel not found” or “no compatible runtime” | Check the build profile has a `channel`, and publish with the matching `--channel` and `--environment`. Do not bump the app version without shipping a matching new native build. |
| `eas update` fails exporting `expo-sqlite` web worker | Publish one platform at a time with `--platform android` and `--platform ios`. |
| OneDrive causes `node_modules` or dependency issues on Windows | See the OneDrive tip in [SETUP.md](SETUP.md). |
