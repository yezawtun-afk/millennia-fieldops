# Deploy guide

Three things get deployed separately:

| Piece | Where it runs | Host |
| --- | --- | --- |
| Database, auth, photo storage | Supabase cloud | Supabase (already live) |
| Web dashboard (`web/`) | Serverless | Vercel |
| Mobile app (`mobile/`) | On the phone | Expo EAS Build -> installable APK |

Everything below uses **PowerShell** on Windows.

---

## 0. One-time prerequisites

```powershell
node --version          # need 20 or newer
npm install -g eas-cli  # the Expo build tool
eas login               # your free expo.dev account
```

`eas login` asks for your Expo email/username and password. The password stays hidden
while you type - that is normal. Check it worked with `eas whoami`.

---

## 1. Build the Android APK

An **APK** is the file you install directly on a phone (like a `.exe` on Windows). Expo
builds it on its own servers, so you do **not** need Android Studio.

From the project root:

```powershell
cd "mobile"
eas build --platform android --profile preview
```

- The first run asks **"Generate a new Android Keystore?"** - answer **Y** (Enter). This
  is the signing key that makes Android accept the app. Keep it in your Expo account;
  you need the same one for every future update.
- The build then uploads your code and takes roughly **10-20 minutes**. You can close
  the terminal; the build keeps running on Expo's servers.
- When it finishes the terminal prints a build page URL, e.g.
  `https://expo.dev/accounts/<you>/projects/millennia-fieldops/builds/<id>`.

### Installing it on the phone

Open that build page on the phone (or scan its QR code) and tap **Install**. Android
will warn about installing from a browser - allow it. The app appears as
**Millennia FieldOps** with its own icon; it does *not* need Expo Go.

### Rebuilding after a code change

```powershell
cd "mobile"
eas build --platform android --profile preview
```

The keystore already exists, so it will not ask again. New builds get a higher version
number automatically.

### Updating an installed app without a new APK (over-the-air)

The app is built with **expo-updates**, so JavaScript-only changes can be published to
phones that already have it installed:

```powershell
cd "mobile"
eas update --channel preview --message "what changed"
```

- The phone picks the update up on its next launch. Users can also pull it in manually:
  **side panel -> Version**, and the app offers a restart when it finds one.
- A published update does **not** change the version number. `2.2.0` is the *runtime*
  version (the native build); the update only replaces the JavaScript bundle. If the check
  says "You are on the latest version", no newer bundle has been published for that
  channel and runtime yet — publish one with `eas update` above.
- The build listens on the channel named in `mobile/eas.json` (`preview` for the APK,
  `production` for the Play build), so use `--channel preview` for the demo APK.
- Publish only *JavaScript* changes. Anything native (a new Expo package, permissions,
  icons, `app.json` plugin changes) still needs a new build — otherwise the app would
  download code it cannot run.
- **Before the first `eas update`, the Supabase values must exist as EAS environment
  variables**, not only in `mobile/.env`. `eas update` builds the bundle on the CLI's
  machine and only fills in `EXPO_PUBLIC_*` from the EAS environment named by
  `--environment`; a plain `.env` file is not enough, and the resulting bundle then has
  no backend URL (the app opens and every request fails). Set them once:

  ```powershell
  cd "mobile"
  eas env:set --name EXPO_PUBLIC_SUPABASE_URL --value "https://<project>.supabase.co" --environment preview --environment production --visibility plaintext --non-interactive
  eas env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "sb_publishable_..." --environment preview --environment production --visibility plaintext --non-interactive
  ```

  They are now stored on EAS for the `preview` and `production` environments, so future
  updates and builds both pick them up.
- **Phone sign-in**: the phone app posts the number to the web dashboard's
  `/api/auth/login` route. The bundle reads `EXPO_PUBLIC_WEB_URL`; when it is not set, the
  app falls back to the deployed dashboard URL in `mobile/src/lib/api.ts`
  (`https://millennia-fieldops-rewrite.vercel.app`). Set it explicitly if you deploy the
  dashboard somewhere else:

  ```powershell
  eas env:set --name EXPO_PUBLIC_WEB_URL --value "https://your-dashboard.vercel.app" --environment preview --environment production --visibility plaintext --non-interactive
  ```

  That route needs `SUPABASE_SERVICE_ROLE_KEY` on Vercel (section 2).
- **Check the published bundle before trusting it.** The quickest reliable way is to
  fetch the manifest the app itself would fetch and look inside the bundle it points to:

  ```
  GET https://u.expo.dev/<projectId>?channel-name=preview&runtime-version=<appVersion>&platform=android
  headers: expo-platform: android, expo-protocol-version: 1, accept: multipart/mixed
  ```

  The response is multipart: the `manifest` part has `launchAsset.url`; the `extensions`
  part has `assetRequestHeaders` (keyed by `launchAsset.key`) — the CDN returns 403
  without that signed header. Download the bundle with it and confirm the Supabase host
  appears in the file.
- **Undo a bad update:** `eas update:rollback <update-group-id> --non-interactive`. With
  no earlier update on the branch it publishes a "roll back to the embedded update", so
  installed apps keep the bundle from their APK.
- Bump `expo.version` in `mobile/app.json` when you do ship a new APK: `runtimeVersion`
  uses the `appVersion` policy, so a new version is treated as a new runtime and old
  builds stop receiving the new bundles. The last such bump was `2.2.0`; phones on an
  older runtime keep their embedded bundle until the new APK is installed.

### What the profiles mean (`mobile/eas.json`)

| Profile | Output | Use it for |
| --- | --- | --- |
| `preview` | `.apk`, internal distribution | Testing and the capstone demo |
| `production` | `.aab` | Uploading to the Google Play Store |

Each profile sets a `channel` (`preview`, `production`) that `eas update` publishes to.

Both profiles set `autoIncrement: true`, so every new build gets a fresh Android version
code and installs straight over the previous APK. (Without it, Android may refuse an
install of the same version code with "App not installed".)

Both profiles carry the Supabase URL and publishable key in their `env` block. This is
deliberate: `mobile/.env` is git-ignored, so Expo's servers never see it. The publishable
key is safe to ship inside an app - Row Level Security is what protects the data.

### iOS (optional): what it takes to also run the app on an iPhone

The source code already supports iOS - the same React Native screens work on both
platforms, and the iOS camera/location/photo permission texts are already configured in
`mobile/app.json`. The gap is **signing and distribution**: Apple requires every iPhone
app to be signed with Apple certificates and installed one of three ways, and all three
need a paid **Apple Developer Program** account (US$99/year, ~1 day to approve):

| Route | Install link style | Best for |
| --- | --- | --- |
| **TestFlight** (recommended) | email invite from your Apple account | team/assessor testing |
| App Store | public | long-term release; adds a 1-3 day Apple review |
| Ad-hoc | up to 100 registered device UDIDs | small fixed-set testing |

If you enrol, the steps are:

1. In `mobile/app.json`, give the iOS app its own identity. Add `"bundleIdentifier"` to
   the `ios` block (same convention as the Android package, lowercase):
   ```json
   "ios": {
     "supportsTablet": true,
     "bundleIdentifier": "my.millennia.fieldops",
     ...
   }
   ```
2. ```powershell
   cd "mobile"
   eas build --platform ios --profile preview
   ```
   EAS Build runs the whole iOS compile **on Apple hardware in Expo's cloud** - you never
   need a Mac. First run, it asks you to **log in with your Apple Developer account**
   (your Apple ID email + a session-specific password created at
   https://appleid.apple.com), then it creates the certificates, App IDs and
   **provisioning profiles** automatically.
3. TestFlight route: run `eas build --platform ios --profile production` instead, pick
   **Submit to TestFlight**, and invite testers from your App Store Connect
   account at https://appstoreconnect.apple.com (People -> TestFlight). Testers install
   the "TestFlight" app from the App Store, open the invite, and Millennia FieldOps
   installs like a normal app.

Without an Apple Developer account there is no supported way to install the app on an
iPhone for other people. For a capstone demo, the Android APK plus the web dashboard
is sufficient; mention in your report that the codebase is cross-platform and that iOS
distribution is gated only by Apple's paid signing requirement.

---

## 2. Deploy the web dashboard to Vercel

The repo is private, so Vercel needs permission to read it. Signing in to Vercel with
GitHub handles that automatically.

1. Go to https://vercel.com and click **Sign up / Log in -> Continue with GitHub**.
2. Click **Add New... -> Project**, then **Import Git Repository** and pick
   `yezawtun-afk/millennia-fieldops-rewrite`. (If it is not listed, click
   *Adjust GitHub App Permissions* and grant access to that repo.)
3. On the configuration screen set:
   - **Root Directory**: `web`  <- important, the Next.js app is in a subfolder
   - **Framework Preset**: Next.js (auto-detected)
   - Leave build and output settings alone.
4. Open **Environment Variables** and add these three (name -> value):

   | Name | Value | Notes |
   | --- | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<your-project>.supabase.co` | Supabase -> Project Settings -> API |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | your publishable/anon key | same page |
   | `SUPABASE_SERVICE_ROLE_KEY` | your real `service_role` secret | **required** for the admin account actions and for **phone sign-in** (`/api/auth/login` resolves the number to an account). Mark it **Sensitive**. |

   > Phone sign-in has no SMS step: the phone app posts the number and password to
   > `https://<your-dashboard>/api/auth/login`, which uses the service role on the server
   > to find the account. If this variable is missing, email sign-in still works but phone
   > sign-in answers "not configured".

5. Click **Deploy**. The first build takes 2-4 minutes, then you get a URL such as
   `https://millennia-fieldops-rewrite.vercel.app`.

Every later `git push` to `main` redeploys automatically.

### Command line alternative

```powershell
cd "web"
npm install -g vercel
vercel login                       # opens the browser once
vercel link                        # walks you through linking to a Vercel project
vercel env add NEXT_PUBLIC_SUPABASE_URL production
vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY production
vercel --prod
```

`vercel env add` prompts you to paste the value; repeat it (or add the same variables to
the *Preview* environment) if you want preview deployments to work too.

### Things to know after deploying

- **Hazard summary PDF** needs `pdfkit` to stay unbundled. That is already configured in
  `web/next.config.mjs` (`serverExternalPackages: ["pdfkit"]`); do not remove it or the
  export route returns HTTP 500.
- Vercel clones from GitHub, so the local `node_modules` / `.next` junctions are not
  uploaded - that is fine and expected.
- The **web** login uses the same Supabase accounts as the mobile app.

### Speed: where the dashboard's time goes

- A tab you have already opened is reused from the router cache for **30 seconds**
  (`experimental.staleTimes` in `web/next.config.mjs`). A repeat visit is instant; the
  page's ten-second live refresh keeps the numbers current. A first visit paints that
  route's **skeleton** (`src/app/(app)/<tab>/loading.tsx`) while the server answers.
- If the dashboard feels slow on first load, check **where the function runs**: the
  `x-vercel-id` response header names the region (for example `sin1::iad1` - the second
  value is the function's). The functions default to `iad1` (US East), which adds a
  round trip to a Singapore Supabase project. Pinning them next to the database is a
  one-file change - `web/vercel.json` with `{ "regions": ["sin1"] }` - and needs a
  Vercel plan that allows choosing a region.
- The middleware checks the session on every navigation (`auth.getUser()`). That is
  deliberate: it is what keeps a deactivated or declined account out of the dashboard.

---

## 3. Database before the first demo

The Supabase project starts empty - every page will error until these run.

The quick way is one paste. Build the combined script:

```powershell
# from the project root
powershell -ExecutionPolicy Bypass -File tools\bundle-db-sql.ps1
```

That writes `supabase\setup_all.sql` (every numbered setup file, `01`..`06` plus
`09_delete_own_pending`, `10_audit_logs`, `12_job_completion`, `13_remediation`,
`15_field_work`, `16_tasks`, `17_work_instructions` and `18_profile_permissions`, in the
right order).
Open it in VS Code, select all, copy, then in Supabase go to **SQL Editor -> New query**,
paste and click **Run**. It takes a few seconds and should say "Success. No rows returned".

> `setup_all.sql` is generated, so it is git-ignored - re-run the script if the numbered
> files change. Prefer doing it by hand? Run `01_schema.sql`, `02_policies.sql`,
> `03_storage.sql`, `04_triggers.sql`, `05_seed.sql`, `09_delete_own_pending.sql`,
> `10_audit_logs.sql`, `12_job_completion.sql`, `13_remediation.sql`, `15_field_work.sql`,
> `16_tasks.sql`, `17_work_instructions.sql` and `18_profile_permissions.sql` in
> that order, then the optional `06_severity_levels.sql`. See [SETUP.md](SETUP.md)
> step 2 for details. `07_demo_data.sql`, `08_backfill_profiles.sql` and
> `14_inti_campus.sql` are separate because they change data, and `11_zone_control.sql` is
> superseded (its rules are already in `01` and `02`). **On a live database, re-run
> `01_schema.sql`, `02_policies.sql`, `04_triggers.sql`, `09_delete_own_pending.sql`,
> `10_audit_logs.sql`, `12_job_completion.sql`, `13_remediation.sql`, `15_field_work.sql`,
> `16_tasks.sql`, `17_work_instructions.sql` and `18_profile_permissions.sql`** - all eleven
> are idempotent and add the phone / approval / job-completion / field-work / task /
> instruction / profile-permission rules without touching data.

Then create your first admin account:

1. Sign up once from the mobile app (or the deployed web app). The request waits for
   approval.
2. In the SQL Editor run:
   ```sql
   update public.profiles
   set role = 'admin', status = 'approved'
   where email = 'you@example.com';
   ```
3. Sign out and back in.

If you requested the account with only a phone number, match on the number instead:

```sql
update public.profiles
set role = 'admin', status = 'approved'
where phone = '+60123456789';
```

`07_demo_data.sql` is separate on purpose: it deletes every existing record and
notification, and it needs at least one approved field worker and one approved
supervisor or admin to already exist (it stops with a clear message otherwise). Run it
only when you want a fresh demo set. It writes 70 records dated 1 November through
8 December (never later than today), shared between the approved field workers and
reviewed by both reviewers, plus the job lifecycle (to assign, in progress, awaiting
verification, closed, sent back), overdue jobs and 114 notifications (six unread per
field worker, none for reviewers). Tasks and the activity log are left alone. The
records are split 60 village / 10 INTI when the three `INTI %` zones exist, otherwise
14 per village zone, so `05_seed.sql` followed by `07_demo_data.sql` is a complete demo
without `14_inti_campus.sql`. Records are placed from each zone's centre and radius.

> **Do not run `14_inti_campus.sql` after `07_demo_data.sql` to "top up" the campus.** It
> deletes every record in the three INTI zones - including the ten `07` created, their
> notifications and any job state - and inserts ten fresh unreviewed records in their
> place. Use `14` on a database whose village data you are keeping, or `07` on its own.

Setup done but the apps still fail after login? If accounts were created **before**
the schema existed, they have no `profiles` row. Run `08_backfill_profiles.sql`
(then the two `update` lines inside it, with the `--` removed, to promote your admin
and supervisor).

---

## 4. AI photo assist (optional)

The **AI photo assist** in the mobile app (hazard and flora records) runs in a Supabase
Edge Function, `supabase/functions/analyze-record/`. Nothing needs to be added to
`web/.env.local` or `mobile/.env`: the Google key is a **Supabase secret**, never a
front-end variable.

```powershell
npx supabase secrets set GOOGLE_AI_STUDIO_KEY=your-key-here --project-ref bjlyskwoxpepbwaxfc
npx supabase functions deploy analyze-record --project-ref bjlyskwoxpepbwaxfc --use-api
```

Get the key from [Google AI Studio](https://aistudio.google.com/app/apikey). The optional
`GEMINI_MODEL` secret overrides the model; without it the code default is used. Full
details, model notes and the error-code table are in
[`supabase/functions/analyze-record/README.md`](../supabase/functions/analyze-record/README.md).

If the function is not deployed or the secret is missing, the app is unaffected: the
photo assist reports "AI is not set up yet" and workers fill the form by hand.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `eas: command not found` | The install finished after your terminal opened. Close it, open a new PowerShell window, retry. |
| `You have access to multiple accounts` | Add `--account <name>`: `eas init --account yezawtun_afk`. |
| `Generating a new Keystore is not supported in --non-interactive mode` | Run the build **without** `--non-interactive` so you can answer `Y` to the keystore question. |
| `EAS project not configured` | Run `eas init --account yezawtun_afk` inside `mobile/`. |
| `EPERM: operation not permitted, symlink ... -shallow-clone ...` during "Compressing project files" | EAS CLI filters the upload with the `ignore` package, which cannot match a **directory-only** pattern. A rule such as `web/.next/` in `.gitignore` therefore fails to exclude `web/.next`, so EAS tries to copy it and cannot recreate a junction/symlink on Windows. Write folder rules without the trailing slash (`web/.next`); git treats them the same. |
| `Failed to resolve plugin for module "expo-image-picker" ... Do you have node modules installed?` | `mobile/node_modules` is missing or empty. Run `npm install` inside `mobile`, and re-run `tools\onedrive-links.ps1` if the folder looks empty. |
| APK installs but shows a blank/error screen | The Supabase values were not baked in. Check the `env` block in `mobile/eas.json` matches `mobile/.env`, then rebuild. |
| APK install says "App not installed" | An APK with the same version code is already on the phone. Either uninstall the old app first (this also clears any unsent drafts), or give the profile `"autoIncrement": true` (already set for both profiles) and rebuild. |
| Vercel build fails with "No Next.js version detected" | The **Root Directory** is not set to `web`. |
| Deployed site loads but every page errors | Missing environment variables on Vercel. Add them and **Redeploy**. |
| "Create user" in the web Users page fails with 401 | `SUPABASE_SERVICE_ROLE_KEY` on Vercel is wrong or missing. Users can also self-register from the mobile app. |
| App says "Check for update" is unavailable / the Version row says the build cannot update itself | That APK was built before `expo-updates` was added, so it cannot receive over-the-air bundles. Install the newest APK once; every APK built from then on can update itself. |
| "Check for update" says you are on the latest version, but the design is still the old one | Nothing newer was published. `eas update` publishes the *current working tree*, so commit your changes first, then publish on the build's channel (`eas update --channel preview --environment preview`). The version row stays `2.2.0` on purpose - it is the native build, not the JavaScript bundle. |
| `eas update` says "Published!" but the installed APK never changes, and every update is invisible | The `updates.url` baked into that APK points at the wrong Expo project. The preview APK built on 27 Oct carries `u.expo.dev/51abb8a6-…`, which now answers `There is no app with ID "…"`; the current project is `663bf788-…`. A build only ever talks to the project it was built with, so no update can reach it. Check with `git show <build-commit>:mobile/app.json`, then install a newly built APK once — the URL is native, an update cannot fix it. |
| `eas update` fails with "channel not found" or "no compatible runtime" | The build profile has no `channel` (it does now: `preview` / `production`) or `expo.version` in `app.json` was bumped after the APK was built. Bump the version only together with a new APK, then update on the matching channel. |
| `eas update` fails during Export with `Unable to resolve "./wa-sqlite/wa-sqlite.wasm" from "node_modules\expo-sqlite\web\worker.ts"` | `eas update` bundles **every** platform by default, including web, and `expo-sqlite`'s web worker needs a `.wasm` file Metro cannot resolve here. The phone does not need a web bundle, so publish the native platforms only, one command each: `eas update --channel preview --environment preview --platform android`, then again with `--platform ios`. `--platform` can only be given once per command (no `android,ios`). |
