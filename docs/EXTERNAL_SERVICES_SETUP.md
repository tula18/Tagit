# Tagit: External Services Setup (Phase 6A → Phase 6B)

Until Phase 5 everything ran locally with mocks (`APP_ENV=dev`, $0). Phase 6 connects the real services in **two sub-phases**:

| | **Phase 6A — Zero-Card Staging** | **Phase 6B — Card & Store Beta Cutover** |
|---|---|---|
| `APP_ENV` | `staging` | `beta` (then `prod`) |
| Cost | **$0, no credit card** | Cloudflare R2 (card), Apple $99/yr, Google Play $25 once |
| Services | Supabase Cloud, Anthropic, Serper, eBay, Scrapingdog/SearchAPI, Google Sign-In, Sentry, PostHog, Expo | + Cloudflare R2, Apple (Sign in with Apple, App Attest/DeviceCheck, TestFlight), Google Play + Play Integrity, RevenueCat, AdMob SSV, optional CompsAPI/Trawl |
| Photos | Supabase Cloud Storage (`stg-*` buckets, hourly 24h cleanup) | **Cloudflare R2 (mandatory)** + 24h lifecycle rule on `temp-scans/` |
| Not connected yet | reported **SKIPPED**, never mocked | everything required: boot fails fast if anything is missing |
| Env file | `.env.staging` (template `.env.staging.example`) | `.env.beta` (template `.env.beta.example`) |
| Gate | `pnpm verify:staging` | `pnpm verify:live` |
| Can it ship? | **Never.** Release builds refuse `staging`; the EAS `preview`/`production` profiles refuse it at build time; metro strips the staging adapters from beta/prod bundles | Yes: TestFlight / Play closed testing (Phase 7) |

**Rules for both:** never paste keys into the chat (type them into the env file yourself); env files are git-ignored; zero mocks outside dev; no SMS OTP. Paid sold comps (CompsAPI / Trawl) are **optional in every environment**: without them, prices come from eBay active listings + Serper + visual search and are labelled "Market estimate · Active listings". Adding a key later upgrades full-tier / high-variance scans to real sold comps with no code change.

Throughout, `<ref>` means your Supabase project ref (the `xxxx` in `https://xxxx.supabase.co`).

---

# Phase 6A — Zero-Card Staging (`APP_ENV=staging`, $0)

Do these one at a time. After each step, tell me and I check `.env.staging` (key **names** only, never values) and push what's new.

### A0. Prepare (once)
1. `.env.staging` already exists in the repo root (copied from `.env.staging.example`). Open it in VS Code or Notepad.
2. Log the Supabase CLI in to your account (opens the browser):
   ```powershell
   npx supabase login
   ```

### A1. Supabase Cloud (Free) — database, auth, storage, functions
1. https://supabase.com/dashboard → **New project** → name `tagit-staging`, region **Central EU (Frankfurt)**, **Generate a password** (save it in your password manager) → **Create new project**.
2. **Project Settings → API** (or **API Keys**):
   - Project URL → `EXPO_PUBLIC_SUPABASE_URL` **and** `SUPABASE_URL`
   - `anon` / publishable key → `EXPO_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` / secret key → `SUPABASE_SERVICE_ROLE_KEY` (server only)
3. **Connect** (top bar) → **Connection string → URI** (Session pooler works on any network) → replace `[YOUR-PASSWORD]` → `SUPABASE_DB_URL`.
4. Pepper → `DEVICE_KEY_PEPPER` (run in PowerShell, paste the output):
   ```powershell
   -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
   ```
5. **Authentication → Sign In / Providers:** Allow anonymous sign-ins **ON** · Allow manual linking **ON** (guest → Google / Apple keeps scans) · Email **ON** · Phone **OFF**.
6. **Authentication → URL Configuration:** Site URL `https://tagit.app` · Redirect URLs → add `tagit://**`.
7. Tell me "A1 done". I run `pnpm staging:deploy` (all migrations incl. pg_cron jobs + Realtime chat, every Edge Function except `dev-tools`, server secrets) and `pnpm staging:setup` (the `stg-*` buckets, the cron secret, the hourly 24h temp-photo cleanup).

### A2. Anthropic (AI vision)
1. https://platform.claude.com → **API Keys → Create key** `tagit-staging` → `ANTHROPIC_API_KEY`. (Use the key you already have if it's for this account.)
2. **Settings → Limits:** set a low monthly spend limit (e.g. $10) so a bug can't run up a bill.
3. Models are pre-filled: `claude-haiku-5-5` (fast, 1 photo) → `claude-sonnet-5-5` (escalation, up to 3 photos).

### A3. Serper (retail prices from Google Shopping)
https://serper.dev → sign up (free starter queries, no card) → **API Key** → `SERPER_API_KEY`.

### A4. eBay Developer (active listings)
1. https://developer.ebay.com → register (free) → **Application Keys** → create a **Production** keyset.
2. App ID (Client ID) → `EBAY_CLIENT_ID` · Cert ID (Client Secret) → `EBAY_CLIENT_SECRET`.
3. If eBay asks about **Marketplace Account Deletion** notifications, choose the **exemption** (Tagit doesn't store eBay user data).

### A5. Scrapingdog (visual search for low-confidence photos)
https://www.scrapingdog.com → free trial (no card) → dashboard API key → `SCRAPINGDOG_API_KEY`. Alternative: https://www.searchapi.io → `SEARCHAPI_API_KEY`. One of the two is enough.

### A6. Google Sign-In (Google Cloud, no billing account)
1. https://console.cloud.google.com → **New project** `tagit` (skip billing).
2. **APIs & Services → OAuth consent screen:** External · app name Tagit · your support email · scopes `email`, `profile`, `openid` · add yourself as a **test user**.
3. **Credentials → Create OAuth client ID** ×3:
   - **Web application** → client ID → `GOOGLE_OAUTH_WEB_CLIENT_ID`, secret → `GOOGLE_OAUTH_CLIENT_SECRET`; Authorized redirect URI `https://<ref>.supabase.co/auth/v1/callback`.
   - **Android** → package `app.tagit.mobile` + the **SHA-1** of the dev-client debug key (I give you the value when you reach this step).
   - **iOS** → bundle ID `app.tagit.mobile` → `GOOGLE_OAUTH_IOS_CLIENT_ID` (for the iPhone dev build on your Mac).
4. **Supabase → Authentication → Providers → Google: ON** → Client ID = the web client ID (add the iOS client ID in *Authorized Client IDs*), secret = the web secret, **Skip nonce check ON**.

### A7. Sentry (crash reports)
https://sentry.io (free Developer plan) → **Create project → React Native** `tagit-mobile` → copy the **DSN** → `EXPO_PUBLIC_SENTRY_DSN`.

### A8. PostHog (analytics)
https://posthog.com → sign up in **EU Cloud** → project `Tagit` → **Project API key** → `EXPO_PUBLIC_POSTHOG_KEY` (host is pre-filled: `https://eu.i.posthog.com`).

### A9. Expo / EAS (builds + push)
1. https://expo.dev → create a free account.
2. Run, then copy the project ID it prints → `EAS_PROJECT_ID`:
   ```powershell
   cd apps/mobile; npx eas-cli login; npx eas-cli init
   ```
3. `EXPO_ACCESS_TOKEN` is optional (only needed if you turn on "enhanced push security").

### A10. Verification Gate — `pnpm verify:staging`
1. Take a clear phone photo of something you could sell (a phone, console, headphones, shoes…) and copy it to the PC.
2. I run (or you can):
   ```powershell
   pnpm staging:secrets
   ```
   ```powershell
   pnpm verify:staging -- --photo C:\path\to\item.jpg
   ```
3. It prints a table: **config** (APP_ENV=staging, zero mocks) · **supabase-auth** (anonymous + RLS) · **auth-providers** (email on, SMS off, Google) · **supabase-storage** (signed upload) · **vision** (live Stage A) · **comps (live)** · **valuation (Stage B)** · **price-check** · **storage-gc (24h)** · **expo-push** · **sentry** · **posthog** · **account-delete** (DB + storage wipe) · then every not-connected service as **SKIPPED** (r2, apple, play-integrity, revenuecat, admob, comps-sold).
4. **Gate passes** when nothing is FAIL. Then the app on the emulator / your phone against staging:
   ```powershell
   pnpm staging:app
   ```
   Settings shows **VERSION 0.1.0 · STAGING**; the paywall shows "purchases and ads connect in Phase 6B" instead of charging anything; Sign in with Apple is hidden until 6B.

---

# Phase 6B — Card & Store Beta Cutover (`APP_ENV=beta`)

Starts after the Phase 6A gate and your "next". Uses **`.env.beta`** (`Copy-Item .env.beta.example .env.beta`), a separate Supabase project `tagit-beta`, and adds the card/store services. The keys you created in 6A (Anthropic, Serper, eBay, Scrapingdog, Google OAuth, Sentry, PostHog, Expo) are reused: copy them into `.env.beta`. In beta/prod every required service must be connected (boot fails fast with the missing key names), Cloudflare R2 is mandatory, and zero mocks / zero Skipped adapters are allowed.

> **Where each value goes**
> - **Server secrets** go to Supabase Edge Functions (`supabase secrets set --env-file`).
> - **App build values** (`EXPO_PUBLIC_*` plus the build-time IDs in section 12) go to EAS environment variables for the `preview` and `production` profiles. These are visible inside the app binary, so they are IDs, never secrets.
> - **Static-site values** are used by `apps/web-static/build.mjs` (deployed in Phase 7).

---

## 1. Supabase Cloud (Free tier): database, auth, functions

**Create**
1. Sign in at https://supabase.com/dashboard and click **New project**.
2. Name it `tagit-beta`. For region pick **Frankfurt (eu-central-1)**, the closest to Israel. Choose a strong DB password and save it in your password manager.
3. Wait for it to finish provisioning.

**Collect** (Project Settings → API / Database)

| `.env.beta` key | Where |
|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | API → Project URL (`https://<ref>.supabase.co`) |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | API → `anon` `public` key |
| `SUPABASE_URL` | same as the Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | API → `service_role` key (**secret**: server only, never in the app) |
| `SUPABASE_DB_URL` | Database → Connection string → URI (with your DB password) |
| `DEVICE_KEY_PEPPER` | **Generate a new one** (below). Never reuse the dev pepper. |

Generate the pepper (PowerShell):
```powershell
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```

> Supabase injects `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions automatically. I won't push those two as secrets (the CLI refuses `SUPABASE_*` names). They are in `.env.beta` only for local scripts.

**Auth settings** (Authentication → Sign In / Providers, and URL Configuration)
1. **Anonymous sign-ins: ON.** Guests start anonymous.
   **Allow manual linking: ON.** Google / Apple sign-in upgrades the guest in place (keeps their scans).
2. **Email: ON**, using magic link. No SMS/phone provider (zero-SMS-OTP is a locked decision).
3. **Apple** and **Google**: turn on in sections 7–8, after you have their IDs.
4. URL Configuration:
   - **Site URL:** `https://tagit.app`
   - **Redirect URLs:** add `tagit://**`. The app's magic-link callback is `tagit://auth/callback`.
5. Optional but recommended for beta testers: Auth → SMTP. The free built-in mailer is heavily rate-limited, so connect a free SMTP sender (Resend, Brevo, etc.). Not required to start.

**Done by me in Phase 6:**
- `supabase link`
- `supabase db push` (all migrations, including `pg_cron` jobs, the Realtime publication for chat, and Price Check)
- Deploy all Edge Functions. `revenuecat-webhook` and `admob-ssv` are deployed **without JWT verification**, because they verify signatures instead.
- Set the secrets.

**`verify:live` checks:** anonymous sign-in → magic-link user, RLS on, all functions respond, server reports `APP_ENV=beta` with no mock adapters.

---

## 2. Cloudflare R2: photos and listing media ($0 egress)

**Create**
1. Sign in at https://dash.cloudflare.com and go to **R2 Object Storage**. Enable R2; it asks for a card even on the free tier.
2. **Create bucket** named `tagit-media`. Location: Automatic or EEUR.
3. **Lifecycle rule (required, locked decision).** Bucket → Settings → Object lifecycle rules → **Add rule**:
   - Name: `temp-scans-24h`
   - Prefix: `temp-scans/`
   - Action: **Delete objects 1 day after creation**

   Every scan photo uploads to `temp-scans/` and is promoted to `users/` or `public-listings/` only on Save or Publish. This rule deletes the rest.
4. **Public access for listing photos.** Bucket → Settings → Custom Domains → **Connect domain** → `media.tagit.app` (needs `tagit.app` on Cloudflare DNS). If you don't have the domain yet, enable the **r2.dev** public URL for beta instead.
5. **Hardening (recommended).** A public domain exposes the whole bucket, while only `public-listings/` is meant to be public. Other keys contain random UUIDs, but add a rule anyway:
   - Go to Security → WAF → Custom rules on `tagit.app`.
   - Block when *Hostname* equals `media.tagit.app` **and** *URI Path* does not start with `/public-listings/`.
6. **API token.** R2 → Manage R2 API Tokens → **Create API token**:
   - Permission: **Object Read & Write**
   - Scope: only bucket `tagit-media`
   - Copy the keys; the secret is shown once.

CORS isn't needed: uploads come from the native app via presigned PUT URLs, not a browser.

| `.env.beta` key | Value |
|---|---|
| `R2_ACCOUNT_ID` | R2 overview page → Account ID |
| `R2_ACCESS_KEY_ID` | from the API token |
| `R2_SECRET_ACCESS_KEY` | from the API token (**secret**) |
| `R2_BUCKET_NAME` | `tagit-media` |
| `R2_PUBLIC_BASE_URL` | `https://media.tagit.app` (or the `https://pub-….r2.dev` URL) |
| `EXPO_PUBLIC_R2_PUBLIC_URL` | same as `R2_PUBLIC_BASE_URL` |

**`verify:live` checks:** presigned upload → object in `temp-scans/`, Save promotes it to `users/`, Publish to `public-listings/` (publicly readable), account delete removes the user's objects. The lifecycle rule can't be tested instantly; it is listed as a manual confirmation.

---

## 3. AI Vision: Anthropic (Stage A identification)

1. Sign in at https://platform.claude.com (Claude Console). This is separate from a claude.ai chat subscription.
2. Billing: add credits, or confirm the free API credit the spec plans for. Set a **monthly spend limit** (Settings → Limits) so a bug can't run up a bill.
3. API Keys → **Create key**, named `tagit-beta`. Copy it into `.env.beta`.

| `.env.beta` key | Value |
|---|---|
| `AI_VISION_PROVIDER` | `anthropic` |
| `AI_VISION_FAST_MODEL` | `claude-haiku-5-5` (1 photo, cheapest) |
| `AI_VISION_ESCALATION_MODEL` | `claude-sonnet-5-5` (up to 3 photos when confidence < 0.85). `claude-opus-5-5` is a more accurate, slower, pricier option. |
| `ANTHROPIC_API_KEY` | your key (**secret**) |
| `AI_VISION_FALLBACK_PROVIDER` | `none` to start; `gemini` or `openai` once you have that key |

**Optional providers** (for the "one-line provider swap" test in Phase 6):
- **Gemini:** https://aistudio.google.com → API key on a project **with billing enabled**. Never use the free tier for real users, since free-tier data may be used for training. Set `GEMINI_API_KEY`.
- **OpenAI:** https://platform.openai.com → API key. Set `OPENAI_API_KEY`.

Price Check uses **no** vision tokens. It skips Stage A entirely.

**`verify:live` checks:** a real photo → identify with the fast model → escalate path → valuate; reports provider and model names and asserts the mock vision adapter is off. With the extra keys, it reruns with `AI_VISION_PROVIDER=gemini` / `openai` and no code changes.

---

## 4. Comps, search and FX (price evidence)

Already created in Phase 6A: reuse the same keys. Required by the server in beta:
- one of **Scrapingdog** or **SearchAPI**
- **Serper**
- **eBay**

**Optional (paid), in every environment:** one of **CompsAPI** or **Trawl** for real *sold* comps. Without it, boot still succeeds and prices come from eBay active listings + Serper + visual search, labelled "Market estimate · Active listings". Add a key later and full-tier / high-variance scans switch to sold comps with no code change.

| Service | Sign up | `.env.beta` key(s) |
|---|---|---|
| Scrapingdog (or SearchAPI.io) | https://www.scrapingdog.com / https://www.searchapi.io → dashboard → API key | `SCRAPINGDOG_API_KEY` (or `SEARCHAPI_API_KEY`) |
| Serper (Google search API) | https://serper.dev → API key | `SERPER_API_KEY` |
| eBay Browse API | https://developer.ebay.com → create an app → **Production** keyset | `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` |
| CompsAPI or Trawl (optional) | the vendor you choose → API key | `COMPSAPI_KEY` (or `TRAWL_API_KEY`) |

eBay asks you to subscribe to Marketplace Account Deletion notifications or apply for an exemption. For a read-only app that stores no eBay user data, choose the **exemption** ("not persisting eBay data").

**`verify:live` checks:** comps for a known item (e.g. "Apple iPhone 13", IL and US) return sold or active rows; `item_cache` fills; Price Check returns 3 tiers.

---

## 5. RevenueCat + App Store / Play products (subscriptions)

Prerequisites: an Apple Developer account and a Google Play Console account with the app created (sections 7–8).

**Store products.** Create in both stores with the **same IDs**; prices are locked:

| Product ID | Type | Israel | US |
|---|---|---|---|
| `tagit_pro_monthly` | auto-renewing subscription, 1 month | ₪34.90 | $9.99 |
| `tagit_pro_annual` | auto-renewing subscription, 1 year, **7-day free trial** | ₪179.90 | $59.99 |
| `tagit_scan_pack_5` | consumable in-app purchase | ₪9.90 | $2.99 |

- **App Store Connect:**
  - Subscriptions: create group "Tagit Pro" with monthly and annual (annual gets the 7-day free-trial introductory offer).
  - In-App Purchases: add the consumable.
  - Users and Access → Integrations → **In-App Purchase key** (for RevenueCat).
  - Create a Sandbox tester.
- **Play Console:**
  - Monetize → Subscriptions: monthly and annual (annual base plan with a 7-day free-trial offer).
  - In-app products: add the pack.
  - Create a Google Cloud **service account** for RevenueCat, following RevenueCat's Play setup guide, and grant it in Play Console → Users and permissions.
  - Add license testers.

**RevenueCat**
1. Go to https://app.revenuecat.com and create project `Tagit`.
2. Add both apps (App Store with bundle ID, Play Store with package name) and upload the store credentials above.
3. Products: import the 3 products.
4. **Entitlement:** create `pro` and attach `tagit_pro_monthly` and `tagit_pro_annual`. The pack is **not** in the entitlement; the server credits 5 scans per purchase.
5. Offerings: a `default` offering with monthly, annual and the pack.
6. **Webhook:** Integrations → Webhooks → add:
   - URL: `https://<ref>.supabase.co/functions/v1/revenuecat-webhook`
   - Environment: both sandbox and production
   - Generate a long random secret and save it as `REVENUECAT_WEBHOOK_SECRET`.
7. API keys: copy the iOS and Android **public SDK keys**, and create a **secret REST v2 key** (read access to customers).

| `.env.beta` key | Value |
|---|---|
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY` | public iOS SDK key (`appl_…`) |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | public Android SDK key (`goog_…`) |
| `REVENUECAT_REST_V2_KEY` | secret v2 key (`sk_…`, **secret**) |
| `REVENUECAT_PROJECT_ID` | Project settings → project ID (`proj…`) |
| `REVENUECAT_PRO_ENTITLEMENT_ID` | optional: the `pro` entitlement's ID (`entl…`); blank = any active entitlement |
| `REVENUECAT_WEBHOOK_SECRET` | the secret from step 6 (**secret**) |

> ⚠️ **To confirm at the start of Phase 6:** the server verifies the webhook with an HMAC signature header (`x-revenuecat-webhook-signature: t=…,v1=…`), as the spec requires. If RevenueCat's dashboard only sends a fixed **Authorization header** value you choose, I'll add support for that header, compared in constant time, before going live. Either way, the secret goes in `REVENUECAT_WEBHOOK_SECRET`.

**`verify:live` checks:** sandbox monthly purchase → webhook → Pro active; pack purchase → +5 scans; replayed event ignored; the REST v2 fallback works when the webhook lags.

---

## 6. AdMob: rewarded ads with server-side verification (SSV)

1. Go to https://admob.google.com and add two apps: **Tagit iOS** and **Tagit Android**. You can choose "not yet published" for now.
2. In each app, create a **Rewarded** ad unit named `Extra scan`. Reward amount and item don't matter; the server decides the reward.
3. In each rewarded unit, open **Server-side verification**:
   - Callback URL: `https://<ref>.supabase.co/functions/v1/admob-ssv`
   - Click **Verify URL** to send Google's test callback. It should return 200.
   - The server checks Google's published ECDSA keys, so there is no secret to copy.
4. Account → Settings: copy your **Publisher ID** (`pub-…`) for `app-ads.txt`.

| `.env.beta` key | Value |
|---|---|
| `EXPO_PUBLIC_ADMOB_IOS_APP_ID` | iOS app ID (`ca-app-pub-…~…`) |
| `EXPO_PUBLIC_ADMOB_ANDROID_APP_ID` | Android app ID |
| `EXPO_PUBLIC_ADMOB_IOS_REWARDED_UNIT_ID` | iOS rewarded unit ID (`ca-app-pub-…/…`) |
| `EXPO_PUBLIC_ADMOB_ANDROID_REWARDED_UNIT_ID` | Android rewarded unit ID |
| `ADMOB_PUBLISHER_ID` | `pub-…` (static site) |

During beta, testers' devices are registered as **test devices** (AdMob → Settings → Test devices) so real ads never count against policy. Never tap your own live ads.

**`verify:live` checks:** ad-session nonce → signed SSV callback → scan credited per region rules (Israel: 2 ads = 1 lite scan; US: 1 ad = 1 lite scan; max 2 per month); duplicate `transaction_id` ignored.

---

## 7. Apple: developer account, Sign in with Apple, App Attest / DeviceCheck

Needs a paid **Apple Developer Program** membership ($99/year). Enroll at https://developer.apple.com/programs.

1. **Team ID:** Membership details → Team ID → `APPLE_TEAM_ID`. This is also used by the static site's `apple-app-site-association`.
2. **App ID:** Certificates, IDs & Profiles → Identifiers → **+** → App IDs → App:
   - Bundle ID: `app.tagit.mobile`, or your own. If you use your own, set `APPLE_BUNDLE_ID`; the app config reads it.
   - Capabilities: **Sign in with Apple**, **App Attest**, **Associated Domains**, **Push Notifications**.
3. **Services ID** (for Supabase's Apple provider): Identifiers → **+** → Services IDs, e.g. `app.tagit.signin`. Enable Sign in with Apple and configure:
   - Primary App ID: the app ID above
   - Domain: `<ref>.supabase.co`
   - Return URL: `https://<ref>.supabase.co/auth/v1/callback`

   Its identifier → `APPLE_CLIENT_ID`.
4. **Key:** Keys → **+**:
   - Name: `Tagit server`
   - Enable **DeviceCheck** and **Sign in with Apple** (attach to the primary App ID)
   - Download the `.p8` **once**; you can't download it again.
   - Key ID → `APPLE_KEY_ID`.
5. Encode the `.p8` for `.env.beta` (the server expects **base64**):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\AuthKey_XXXXXXXXXX.p8"))
   ```
   Paste the output as `APPLE_PRIVATE_KEY_P8`. Keep the original `.p8` in your password manager.
6. **Supabase → Authentication → Providers → Apple: ON.**
   - Client IDs: add **both** your bundle ID (`app.tagit.mobile`, for native sign-in) and the Services ID.
   - Secret key: Supabase's Apple form can generate it from the same `.p8`, Team ID and Key ID. It's only used for web/OAuth flows; the app signs in natively with an identity token.
7. App Store Connect → **My Apps → +** → create the app with this bundle ID. You need it for products (section 5) and TestFlight (Phase 7).

Apple token revocation on account delete is wired. It starts working in Phase 6 when the app captures the Apple authorization code at sign-in.

| `.env.beta` key | Value |
|---|---|
| `APPLE_TEAM_ID` | Team ID |
| `APPLE_BUNDLE_ID` | `app.tagit.mobile` (or yours) |
| `APPLE_KEY_ID` | Key ID of the `.p8` |
| `APPLE_PRIVATE_KEY_P8` | base64 of the `.p8` (**secret**) |
| `APPLE_CLIENT_ID` | Services ID |

**`verify:live` checks:** server-side App Attest / DeviceCheck calls authenticate with the key (a JWT is accepted by Apple). The interactive Apple sign-in itself is confirmed by you on a TestFlight or dev build, since it needs a real Apple ID.

---

## 8. Google: Sign-In, Play Console, Play Integrity

**Google Cloud project**
1. Go to https://console.cloud.google.com and create project `tagit`. Copy its **project number** (Dashboard) → `EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER`.
2. APIs & Services → **OAuth consent screen**:
   - External; app name Tagit; support email
   - Scopes: `email`, `profile`, `openid`
   - Add yourself and testers as test users until you publish.
3. APIs & Services → Credentials → **Create OAuth client ID**, three times:
   - **Web application** (`Tagit web`). Its client ID → `GOOGLE_OAUTH_WEB_CLIENT_ID`, its secret → `GOOGLE_OAUTH_CLIENT_SECRET`. Authorized redirect URI: `https://<ref>.supabase.co/auth/v1/callback`.
   - **iOS** with bundle ID `app.tagit.mobile`. Client ID → `GOOGLE_OAUTH_IOS_CLIENT_ID`. The app config registers its reversed ID as a URL scheme.
   - **Android** with package `app.tagit.mobile` and the **SHA-1** of your signing certificate. Get it from `eas credentials` (upload key) **and** Play Console → App signing (app signing key); add one Android client per SHA-1. No value goes into `.env`.
4. **Supabase → Authentication → Providers → Google: ON.**
   - Client ID: the **web** client ID, plus the iOS client ID in "Authorized Client IDs" (comma-separated)
   - Client secret: the web secret
   - Turn **"Skip nonce checks" ON**, because native Google Sign-In on iOS doesn't pass a nonce.

**Play Console** (one-time $25): https://play.google.com/console
1. **Create app** "Tagit" with package `app.tagit.mobile` (or yours, then set `ANDROID_PACKAGE_NAME`).
2. App integrity → **Play Integrity API** → link the Google Cloud project above.
3. App signing → copy the **SHA-256** fingerprint(s) → `ANDROID_SHA256_CERT_FINGERPRINTS` (for `assetlinks.json`, comma-separated).

**Play Integrity service account** (server decodes Integrity tokens)
1. Cloud console → APIs & Services → enable **Google Play Integrity API**.
2. IAM & Admin → Service accounts → **Create**, named `tagit-integrity`. No roles are needed for decoding.
3. Keys → Add key → JSON → download.
4. Encode it (the server expects **base64**) and paste as `GOOGLE_PLAY_INTEGRITY_SA_JSON`:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\tagit-integrity.json"))
   ```
5. The default Integrity quota is 10,000 calls/day. The beta checklist (Phase 7) notes when to request more.

| `.env.beta` key | Value |
|---|---|
| `GOOGLE_OAUTH_WEB_CLIENT_ID` | web client ID |
| `GOOGLE_OAUTH_IOS_CLIENT_ID` | iOS client ID |
| `GOOGLE_OAUTH_CLIENT_SECRET` | web client secret (**secret**) |
| `ANDROID_PACKAGE_NAME` | `app.tagit.mobile` (or yours) |
| `GOOGLE_PLAY_INTEGRITY_SA_JSON` | base64 of the service-account JSON (**secret**) |
| `EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | Cloud project **number** (digits) |
| `ANDROID_SHA256_CERT_FINGERPRINTS` | Play app-signing SHA-256 (static site) |

**App Review allowlist.** `APP_REVIEW_ALLOWLIST_EMAILS` (comma-separated) lets the reviewer demo account skip account-age and attestation gates. Fill it in Phase 7 with the demo account from `docs/APP-REVIEW-NOTES.md`.

**`verify:live` checks:** Play Integrity decode with the service account, Google ID-token sign-in against Supabase (you confirm the interactive part on a device).

---

## 9. Sentry: crash and error reporting

1. Go to https://sentry.io (free Developer plan) and **Create project** → React Native, named `tagit-mobile`.
2. Copy the **DSN** → `EXPO_PUBLIC_SENTRY_DSN`.
3. Source maps: Settings → Auth Tokens → create an org token. I'll store it as an **EAS secret** `SENTRY_AUTH_TOKEN` in Phase 6/7; it is not needed in `.env.beta`.

**`verify:live` checks:** a test event from the beta build config reaches Sentry.

---

## 10. PostHog: product analytics

1. Go to https://posthog.com (free tier) and choose the **EU Cloud** region (closer and GDPR-friendly). Create project `Tagit`.
2. Project settings: copy the **Project API key** → `EXPO_PUBLIC_POSTHOG_KEY`, and the host (`https://eu.i.posthog.com`) → `EXPO_PUBLIC_POSTHOG_HOST`.

**`verify:live` checks:** a `verify_live` test event is accepted.

---

## 11. Expo / EAS: builds and push notifications

1. Create an account at https://expo.dev, then from the repo run:
   ```powershell
   cd apps/mobile; npx eas-cli login; npx eas-cli init
   ```
   Copy the project ID it prints → `EAS_PROJECT_ID`. Push tokens need it.
2. Push credentials:
   - **iOS:** `npx eas-cli credentials` → iOS → Push Notifications → let EAS create the APNs key (uses your Apple account).
   - **Android:** create a Firebase project (https://console.firebase.google.com) → add the Android app `app.tagit.mobile` → Project settings → Service accounts → generate a private key. Upload it with `npx eas-cli credentials` → Android → FCM V1 service account key.
3. Access token for server-side push: expo.dev → Account settings → Access tokens → **Create** → `EXPO_ACCESS_TOKEN` (**secret**, server only).

**`verify:live` checks:** server sends a push to a registered test token through Expo, with an accepted receipt.

---

## 12. App build values (EAS environment variables)

The app reads these at build time. They are **public IDs, not secrets** (they end up inside the app).

In Phase 6 I'll add each one to EAS for the `preview` and `production` environments from your `.env.beta`:
```powershell
npx eas-cli env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value "<value>" --visibility plaintext
```

| Variable | Notes |
|---|---|
| `EXPO_PUBLIC_APP_ENV` | `beta` for `preview`, `prod` for `production` (already set in `eas.json`) |
| `EXPO_PUBLIC_ENABLE_MARKET`, `EXPO_PUBLIC_ENABLE_MARKET_WAITLIST` | `false` / `false` = **State A** for store review (already in `eas.json`) |
| `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` | section 1 |
| `EXPO_PUBLIC_R2_PUBLIC_URL` | section 2 |
| `EXPO_PUBLIC_REVENUECAT_IOS_KEY`, `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` | section 5 |
| `EXPO_PUBLIC_ADMOB_*` (4) | section 6 |
| `EXPO_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | section 8 |
| `EXPO_PUBLIC_SENTRY_DSN`, `EXPO_PUBLIC_POSTHOG_KEY`, `EXPO_PUBLIC_POSTHOG_HOST` | sections 9–10 |
| `EXPO_PUBLIC_SUPPORT_EMAIL` | defaults to `support@tagit.app`. **Confirm this inbox exists.** |
| `APPLE_BUNDLE_ID`, `ANDROID_PACKAGE_NAME`, `GOOGLE_OAUTH_WEB_CLIENT_ID`, `GOOGLE_OAUTH_IOS_CLIENT_ID`, `EAS_PROJECT_ID` | read by `app.config.ts` |

Never add server secrets to EAS: service role, peppers, `.p8`, API keys, webhook secrets.

---

## 13. Static site values (Phase 7 deploy, collect now)

`apps/web-static/build.mjs` refuses to build while any placeholder is empty.

| Key | Value |
|---|---|
| `APPLE_TEAM_ID` | section 7 |
| `ANDROID_SHA256_CERT_FINGERPRINTS` | section 8 |
| `ADMOB_PUBLISHER_ID` | section 6 |
| `EXPO_PUBLIC_SUPPORT_EMAIL` | section 12 |
| `APP_STORE_URL`, `PLAY_STORE_URL` | after the store listings exist (Phase 7); can stay blank until then |

The privacy policy and terms in `apps/web-static` are **drafts**. Have them reviewed (ideally by a lawyer) before Phase 7.

---

## 14. Server secrets summary (what gets pushed to Supabase)

From `.env.beta`, everything **except** `EXPO_PUBLIC_*`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `EAS_PROJECT_ID` and the static-site keys:

```
APP_ENV=beta
DEVICE_KEY_PEPPER
AI_VISION_PROVIDER, AI_VISION_FAST_MODEL, AI_VISION_ESCALATION_MODEL,
AI_VISION_FALLBACK_PROVIDER, AI_VISION_FALLBACK_MODEL
ANTHROPIC_API_KEY (+ GEMINI_API_KEY / OPENAI_API_KEY if used)
APPLE_TEAM_ID, APPLE_BUNDLE_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY_P8, APPLE_CLIENT_ID
GOOGLE_OAUTH_WEB_CLIENT_ID, GOOGLE_OAUTH_IOS_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET
ANDROID_PACKAGE_NAME, GOOGLE_PLAY_INTEGRITY_SA_JSON, APP_REVIEW_ALLOWLIST_EMAILS
SCRAPINGDOG_API_KEY | SEARCHAPI_API_KEY, SERPER_API_KEY, EBAY_CLIENT_ID, EBAY_CLIENT_SECRET,
COMPSAPI_KEY | TRAWL_API_KEY   (optional)
VERIFY_LIVE_TOKEN   (random; lets verify:live read /service-status in beta/prod, which is a 404 without it)
R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME, R2_PUBLIC_BASE_URL
REVENUECAT_WEBHOOK_SECRET, REVENUECAT_REST_V2_KEY, REVENUECAT_PROJECT_ID, REVENUECAT_PRO_ENTITLEMENT_ID
EXPO_ACCESS_TOKEN
```

The Market launch flags are **client-only** for now. The server's Market endpoints are not flag-gated (see `ASSUMPTIONS.md`); adding a server-side switch is a candidate Phase 6 follow-up.

---

## 15. `pnpm verify:live` (Phase 6B gate)

One command, run against the beta cloud project. It shares the runner of `pnpm verify:staging` and prints a **LIVE / SKIPPED / FAIL table per service**, but in beta **every required service must be LIVE**: there is no SKIPPED for required services, and zero mock or Skipped adapters may be active.

| Service | What it proves |
|---|---|
| Config | `APP_ENV=beta`; server and app report **zero mock adapters**; prod-bundle scan finds no mock or Dev Menu code |
| Supabase auth | anonymous → magic-link user; RLS denies cross-user reads |
| R2 | presigned upload → identify reads it → Save/Publish promotion → public URL serves `public-listings/` only |
| Vision | real Stage A identify (fast → escalation), provider and model reported; optional provider swap |
| Comps | live comps for known items; `item_cache` write; Price Check 3 tiers + verdict |
| Market + chat | publish → feed → Realtime chat message (runs even with Market UI hidden) |
| RevenueCat | sandbox webhook → Pro; pack +5; replay rejected; REST v2 fallback |
| AdMob SSV | signed test callback credited once; duplicate ignored |
| Integrity | Play Integrity decode; Apple DeviceCheck/App Attest JWT accepted |
| Telemetry / push | Sentry event, PostHog event, Expo push receipt |
| Account delete | DB rows and R2 objects gone |

Only the optional CompsAPI/Trawl row may show SKIPPED. The Phase 6B gate needs every other row LIVE before Phase 7 (testers).

---

## Quick checklist

**Phase 6A (no card)**
- [x] A1 Supabase `tagit-staging` + auth (anonymous, email, redirect `tagit://**`)
- [x] A2 Anthropic key · [ ] spend limit (owner to confirm in the Anthropic Console)
- [x] A3 Serper · A4 eBay · A5 SearchAPI · [ ] Scrapingdog (refuses requests, see PROBLEMS.md)
- [x] A6 Google OAuth clients + Supabase Google provider
- [x] A7 Sentry · A8 PostHog · A9 EAS project ID
- [x] A10 `pnpm verify:staging` → zero FAIL (2026-12-23: 13 LIVE, 6 SKIPPED, 0 FAIL)

**Phase 6B (card / store)**
- [ ] 1. Supabase project + keys + auth providers + redirect `tagit://**`
- [ ] 2. R2 bucket `tagit-media` + **24h `temp-scans/` lifecycle** + public domain + token
- [ ] 3. Anthropic key + spend limit
- [ ] 4. Scrapingdog/SearchAPI, Serper, eBay (from 6A); CompsAPI/Trawl optional
- [ ] 5. Store products (3 IDs, locked prices) + RevenueCat (entitlement `pro`, webhook URL, keys)
- [ ] 6. AdMob apps + rewarded units + SSV URL + publisher ID
- [ ] 7. Apple: Team ID, App ID, Services ID, `.p8` key (base64), App Store Connect app
- [ ] 8. Google: OAuth clients (web/iOS/Android), Play Console app, Play Integrity SA (base64), project number
- [ ] 9. Sentry DSN
- [ ] 10. PostHog key + host
- [ ] 11. EAS project ID, push credentials, Expo access token
- [ ] Confirm `support@tagit.app` (or your support address)

Phase 6A: tell me after each step. Phase 6B starts after the 6A gate and your "next".
