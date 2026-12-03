# Artikin

**Artikin** (*artist* + *manikin*) is a free, browser-based replacement for the wooden artist
mannequin: add posable 3D figures with human-like joints and realistic ranges of motion, pose them
with the mouse, orbit 360°, light them with dimmable bulbs to study shadows, lock the pose, the lights
and the camera angle while you draw, and save up to 5 workspaces and 50 personal figure presets per
account. It is a Next.js app built to be hosted on Vercel.

> **Status:** v1 is feature-complete — editor (with the pose, light and view lock), accounts, workspaces
> and landing page are done; the release checks (gate G5) are green on the final tree — see
> [docs/QA_REPORT.md](docs/QA_REPORT.md), which also lists the checks the owner runs after deploying.
> Importing your own model (v1.1) has its own gate (G6). **Live at <https://artikin.vercel.app>**
> (Vercel Hobby + Neon Free, Singapore) since 2026-11-27.

## Documentation

| Document | Contents |
|---|---|
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | User guide: every editor control, setting and keyboard shortcut, plus workspaces, account and troubleshooting |
| [docs/PROJECT.md](docs/PROJECT.md) | Product spec: features, anatomy & range of motion, acceptance criteria |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Tech stack, structure, data model, API, 3D engine, decisions (ADR) |
| [docs/diagrams/](docs/diagrams/README.md) | Architecture diagrams as images (PNG, SVG) with their Mermaid sources |
| [docs/Artikin-Kien-truc.pdf](docs/Artikin-Kien-truc.pdf) | Architecture explainer in Vietnamese for the owner (PDF): components, request flow, AI assistant architecture and guardrails, hosting, data |
| [docs/pdf-source/](docs/pdf-source/README.md) | Sources of the Vietnamese PDF: HTML, figures, Mermaid sources, OFL fonts and the render scripts |
| [docs/handoff/](docs/handoff/README.md) | Handoff for continuing in a new chat or account: working agreements, current state, open items and project history |
| [docs/SUPERVISOR_PROMPT_TEMPLATE.md](docs/SUPERVISOR_PROMPT_TEMPLATE.md) | Reusable system prompt for a supervisor agent that spawns child agents, assigns their work and validates it, with placeholders for a new project's requirements |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Status, task board, ownership, handoff notes |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md) | Test plan: acceptance criteria → test cases, E2E harness, test ids |
| [docs/QA_REPORT.md](docs/QA_REPORT.md) | Release QA evidence (security, performance, accessibility, hosting cost) and owner-run checks |
| [docs/BRAND.md](docs/BRAND.md) | Brand, colours and how the generated artwork is made |
| [AGENTS.md](AGENTS.md) | Rules for AI coding agents working in this folder |

## Quick start

Requirements: Node.js 22+ (developed on Node 26) and npm. No database install is needed — local
development uses an embedded PostgreSQL ([PGlite](https://pglite.dev)) stored in `.data/pglite`.

```powershell
npm install
Copy-Item .env.example .env.local   # macOS/Linux: cp .env.example .env.local; then set BETTER_AUTH_SECRET
npm run dev                          # http://localhost:3000
```

All servers bind to **localhost only** (`npm run dev` / `npm start` pass `-H localhost`; the
Playwright web server does the same) and Next.js telemetry is disabled (`NEXT_TELEMETRY_DISABLED=1`
in the scripts and in `next.config.ts`). Nothing is exposed to the network, and Next.js never
contacts the public npm registry ([see below](#no-npm-registry-requests)).

Generate a secret with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

The database schema is created automatically on the first request (PGlite applies the migrations in
`drizzle/`). Delete `.data/pglite` to start over with an empty local database (stop the dev server
first).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server on localhost (Turbopack, npm-registry guard preloaded); add a port with `npm run dev -- -p 3002` |
| `npm run build` / `npm start` | Production build / server on localhost (npm-registry guard preloaded; `build` does not type-check — see `typecheck`). Auth needs `BETTER_AUTH_URL` in production, so for a local production server set it first, e.g. PowerShell `$env:BETTER_AUTH_URL='http://localhost:3000'; npm start` (macOS/Linux: `BETTER_AUTH_URL=http://localhost:3000 npm start`) |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript check (`tsconfig.typecheck.json`, independent of `.next*` folders) |
| `npm test` / `npm run test:watch` | Vitest unit & component tests (`*.test.ts` → node, `*.test.tsx` → jsdom) |
| `npm run test:e2e` | Playwright end-to-end tests (`tests/e2e`): builds and starts its own production server on `http://localhost:3100` (`.next-e2e`, `.data/pglite-e2e`); run `npx playwright install chromium` once. Options and projects: [docs/TEST_PLAN.md §5](docs/TEST_PLAN.md) |
| `npm run verify` | lockfile:check + lint + typecheck + test + build |
| `npm run eval:assistant` | Owner-run live evaluation of the AI assistant's routing and guardrail (72 cases in `tests/eval/assistant/`) against a local server that has the real AI key; never part of `verify` or CI. Steps: [docs/TEST_PLAN.md §4.26](docs/TEST_PLAN.md) |
| `npm run lockfile:normalize` | Rewrite `package-lock.json` `resolved` URLs on any other registry host to `https://registry.npmjs.org/` (integrity unchanged; safe to re-run) |
| `npm run lockfile:check` | Fail and list every `resolved` URL that is not on `https://registry.npmjs.org/` (first step of `verify`) |
| `npm run db:generate` | Generate a SQL migration in `drizzle/` from `src/lib/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` (no-op locally without it) |
| `npm run auth:generate` | Regenerate the Better Auth tables (`src/lib/db/auth-schema.ts`) after changing the auth config |
| `npm run format -- <files>` | Prettier on the given files only |
| `npm run vercel-build` | Vercel build command: typecheck → migrate → build |

**After every `npm install` / `npm uninstall`, run `npm run lockfile:normalize`.** npm records the
registry it downloaded from in `package-lock.json`; a development environment whose npm uses another
registry or a registry proxy would leave that host's URLs in the lockfile. The committed lockfile
must only reference the public registry so installs work anywhere (including Vercel), and
`npm run verify` fails otherwise.
Git dependencies or direct tarball URLs cannot be rewritten; the script lists them for a manual decision.

## No npm registry requests

Nothing in this project may contact the public npm registry: some networks block it and show a
notification for every attempt (packages still install through the registry or proxy that npm is
configured to use). Next.js would contact it on its own in two ways:

- **Upgrade and security-advisory checks** on every `next dev` start and on `next build` runs by
  coding agents — switched off with `experimental.agentUpgrade: false` in `next.config.ts`.
- **The dev server's version check** on the first browser connection, which has no option —
  `npm run dev` preloads `scripts/dev-network-guard.cjs` through `NODE_OPTIONS` (inherited by Next's
  child processes). Requests to the npm and Yarn registry hosts then fail inside the process, before
  any network access, and the server logs
  `[artikin] blocked outbound request to … (Artikin network guard: public package registries are disabled in local servers)`
  once per host. Every other request (e.g. `next/font`) passes through.

`npm run build` and `npm start` preload the same guard as a safety net (so do `verify`,
`vercel-build` and the E2E web server, which call them). The scripts put it in front of any
`NODE_OPTIONS` you set yourself (e.g. `--max-old-space-size`), so those keep working.

**Always start the dev server with `npm run dev`**, never by calling `next dev` directly. Set
`ARTIKIN_NETWORK_GUARD_DEBUG=1` to log every blocked request and every process that loads the guard.

## Several dev servers in one folder

Each person or agent uses its own port, build directory and PGlite directory, so dev servers and
builds never collide (assignments in [docs/PROGRESS.md §4](docs/PROGRESS.md)):

```powershell
$env:NEXT_DIST_DIR = ".next-s2"; $env:PGLITE_DATA_DIR = ".data/pglite-s2"
npm run dev -- -p 3002      # localhost only, telemetry off, blocks Next's npm registry requests
```

Use the same `NEXT_DIST_DIR` for `npm run build`. Never open a PGlite directory that a running server
uses (PGlite is single-process).

## Project structure

```
src/
  app/            routes: (marketing) /, (auth) /sign-in /sign-up, (app) /workspaces,
                  /editor, /editor/[workspaceId], /api/auth/[...all], /api/workspaces/**,
                  /api/presets/** (personal figure presets)
  features/       UI and client logic: auth forms, the 3D editor (scene, store, panels,
                  autosave, My presets), the workspaces dashboard, the preset API client
  server/         workspace and preset services (ownership, quotas, optimistic concurrency) and
                  HTTP helpers
  components/     site chrome; components/ui/ = shadcn/ui (add more with `npx shadcn@latest add <name>`)
  lib/config.ts   client-safe limits (config.server.ts: server-only env settings)
  lib/scene/      SceneDocument contract: zod schema, parseScene, defaults
  lib/mannequin/  skeleton contract (bones.ts) and the 3D mannequin engine
  lib/auth/       Better Auth server instance, browser client, session helpers
  lib/db/         Drizzle schema, database client (postgres.js; PGlite only locally), test helper
drizzle/          generated SQL migrations
scripts/          migrate.ts (production migrations), normalize-lockfile.mjs,
                  dev-network-guard.cjs (preloaded by npm run dev/build/start)
tests/e2e/        Playwright specs (compliance, api, ui, editor)
docs/             product spec, architecture, progress, test plan, QA report, brand
vercel.json       Vercel settings: functions in sin1 (Singapore)
```

## Free hosting (Vercel Hobby + Neon Free)

**Deployed on 2026-11-27 at <https://artikin.vercel.app>** by following the steps below; menu names
were checked during that deployment. The steps are for the **owner**, with **personal accounts** —
coding agents never create accounts, sign in, connect services or deploy (AGENTS.md). Plans and
limits describe November 2026: compare them with the Vercel and Neon pricing pages and documentation
before you start (if a menu name has changed, look for the bold term in the settings, or type it
into the dashboard's *Find* box).

**Result:** the app at `https://<project>.vercel.app`, with its functions in Singapore (`sin1`, set
in [`vercel.json`](vercel.json)) next to a Neon Postgres database in AWS Singapore
(`aws-ap-southeast-1`) — the regions closest to Vietnam, and the same region for both keeps every
database query short. The landing page, the sign-in/sign-up pages and the guest editor are static
files on Vercel's CDN; only the dashboard, the cloud editor, auth, the workspace API and the optional
model library run functions and use the database. Technical details: [docs/ARCHITECTURE.md §16](docs/ARCHITECTURE.md).

### Step by step

1. **Put the code on GitHub** (personal account): initialize git, commit and push to a repository.
2. **Create the Vercel project:** sign up for Vercel on the **Hobby** plan (free; personal,
   non-commercial use only) → *Add New → Project* → import the repository (framework preset:
   Next.js, root directory unchanged). In the build settings (later: *Project Settings → Build and
   Deployment*):
   - **Build Command:** override with `npm run vercel-build` — type check, then database migrations
     (`npm run db:migrate`), then `npm run build`.
   - **Node.js Version:** 22.x or newer. Keep the default install command and output directory.

   Deploy. This first build stops at `db:migrate` with *DATABASE_URL is required on Vercel* — expected,
   the database comes next.
3. **Add the database:** in the Vercel project → *Storage* → *Create Database* → **Neon** (Vercel
   Marketplace) → plan **Free**, region **AWS Asia Pacific (Singapore), `aws-ap-southeast-1`** → connect
   it to the project for the **Production** environment only (see [Previews](#previews)). If the
   dialog offers an environment-variable prefix, keep the default so the variable is named exactly
   `DATABASE_URL`, and leave per-preview database branches off. The integration adds `DATABASE_URL` —
   the **pooled** connection string (its host name contains `-pooler`), which Artikin expects — plus
   other `PG*`/`POSTGRES_*`/`NEON_*` variables that Artikin ignores (leave them; the integration
   manages them).
4. **Cap the database compute:** open the database in the Neon console (*Open in Neon*) → **Postgres
   database → Computes** → **Edit** on the production branch's compute: autoscaling **min 0.25 CU,
   max 0.25–0.5 CU** (start with 0.25; allow 0.5 only if pages feel slow; if its size already reads
   0.25 CU there is nothing to change) and keep **scale to zero** on. 100 CU-hours a month
   last 400 hours at 0.25 CU or 200 hours at 0.5 CU, and a month has 720 hours — the database must
   sleep whenever nobody uses the app. It wakes on the next request, which then takes a moment longer.
5. **Set the environment variables** (project sidebar → **Environment Variables** → *Add Environment
   Variable*, environment **Production**):

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Added by the Neon integration (pooled) — just check that it is there |
   | `BETTER_AUTH_SECRET` | A new random value from the command in [Quick start](#quick-start) — not the one in your `.env.local`; mark it *Sensitive* |
   | `BETTER_AUTH_URL` | The public address, e.g. `https://<project>.vercel.app` |
   | `MAX_WORKSPACES_PER_USER` | Optional (default `5`) |
   | `MAX_PRESETS_PER_USER` | Optional (default `50`) — personal figure presets ("My presets") per account |
   | `GEMINI_API_KEY` (and the other `AI_*` variables) | Optional AI assistant — see [AI assistant (optional)](#ai-assistant-optional); mark keys *Sensitive* |
   | `MODEL_CLOUD_ALLOWED_EMAILS` (and the other `MODEL_CLOUD_*` variables) | Optional model library — see [Model library](#model-library-private-copies-of-imported-models-optional); `BLOB_*` variables come from connecting the store, never type them |
   | `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional OAuth sign-in; callback URLs `<BETTER_AUTH_URL>/api/auth/callback/github` and `…/google`. Accounts are never linked automatically: an address registered with a password keeps signing in with the password (ADR-041) |

   Never set `PGLITE_DATA_DIR`, `NEXT_DIST_DIR`, `DB_LOG_QUERIES` or `NEXT_PUBLIC_E2E` on Vercel — they
   are for local development and tests (`NEXT_PUBLIC_E2E=1` would ship the editor's test hook).
6. **Deploy again** (*Deployments → Redeploy*, or push a commit). The build log shows
   `[db:migrate] Migrations applied.` — the first run creates every table in Neon; later runs apply
   only new migrations from `drizzle/` — followed by the Next.js build. Then open
   `https://<project>.vercel.app/api/auth/ok` (answers `{"ok":true}`), sign up and create a workspace.
   Always use the production domain (the *Visit* button on the project *Overview*): the generated
   deployment URLs and branch aliases are behind Vercel Authentication, and Better Auth accepts only
   the `BETTER_AUTH_URL` origin (other origins get 403).
7. **Optional custom domain:** project sidebar → **Domains**; then change `BETTER_AUTH_URL` (and the
   OAuth callback URLs) to the new address and redeploy.

### Checks after deploying (owner)

The automated tests run against a local server with software rendering; these checks need the real
deployment, a real database or real hardware ([docs/QA_REPORT.md §8](docs/QA_REPORT.md)):

1. **Smoke test:** on the deployed site, sign up, create a workspace, pose a figure, wait for *Saved*,
   then open the workspace in another browser — the scene is identical and the dashboard card shows
   its preview.
2. **Security:** in the browser's developer tools (*Application → Cookies*), the session cookie is
   `Secure` (name prefixed `__Secure-`); responses carry `Strict-Transport-Security`.
3. **Speed on your own laptop:** open a workspace, turn on the frame-rate meter (Chrome/Edge developer
   tools → *More tools → Rendering → Frame rendering stats*) and orbit for 10 s: about 60 fps with
   1 figure + 1 bulb, at least 30 fps with 4 figures + 2 shadow-casting bulbs.
4. **Other browsers:** current Firefox and Safari — pose, orbit, lock and export a PNG.
5. **OAuth (if enabled):** sign in with GitHub/Google; signing in with a provider for an address that
   already has a password account shows the "not linked" message (by design).
6. **Quota under concurrency on real Postgres** (optional): on a **separate Neon branch** — never the
   production one — run the concurrency test against a local server that uses it:

   ```powershell
   $env:DATABASE_URL = "<pooled connection string of the test branch>"
   npm run db:migrate
   npx playwright test --project=api -g "LIM-03"   # builds and starts the local test server itself
   ```

   Then delete the branch (it holds only `@example.com` test accounts).

### Previews

Pushing a branch other than `main` (or opening a pull request) creates a *Preview* deployment. Its
build stops at `db:migrate`, because the database is connected to Production only — on purpose: a
preview must never migrate the production database. Work on `main`, or turn preview builds off
(project *Settings* → **Ignored Build Step**, or type it into the dashboard's *Find* box; behavior
"Only build production"), which also
saves build time. Previews that need sign-in would need their own Neon branch (it spends the same
compute hours) and their URLs in `BETTER_AUTH_TRUSTED_ORIGINS`.

### Model library: private copies of imported models (optional)

Signed-in users can keep a **private copy** of the VRM/GLB models they import in their account (for
figures and static models alike), so a workspace shows the same model on every device
([ADR-073](docs/ARCHITECTURE.md), §9.11). The files
go to a **private Vercel Blob store** — part of the Hobby plan, no new account — straight from the
browser; only the account that uploaded a file can download it. Without a store the feature is off
and invisible: models stay on the device they were imported on, as before. Menu names below couldn't
be checked yet; look for the bold terms (or type them into the dashboard's *Find* box).

1. **Create the store:** Vercel project → **Storage** → *Create* → **Blob** → access **Private**;
   region **Singapore** (`sin1`, next to the functions) if a region is offered.
2. **Connect it** to the artikin project for the **Production** environment. If the dialog offers an
   environment-variable prefix, keep the default `BLOB`. Afterwards *Environment Variables* lists
   **`BLOB_STORE_ID`** (Vercel's OIDC gives the functions access) or **`BLOB_READ_WRITE_TOKEN`** —
   either works; never copy them into `.env.local`.
3. **Optional allowlist:** set `MODEL_CLOUD_ALLOWED_EMAILS` to the emails that may use it (comma-
   separated, e.g. only your own). List **only emails of accounts that already exist**: sign-up
   doesn't verify emails, but an email belongs to one account and can't be changed in Artikin, so an
   existing account's address can't be claimed by someone else — an address nobody has registered
   yet could be. Other limits: the `MODEL_CLOUD_*` variables in
   [ARCHITECTURE §16.1](docs/ARCHITECTURE.md).
4. **Redeploy.**
5. **Live check — the first real upload:** the browser uploads directly to the store. The CORS
   preflight for that cross-origin `PUT` was verified on 2026-12-02 (the Blob API allows any origin,
   the `PUT` method and every upload header Artikin sends); the signed upload itself is checked by the
   first real upload. Sign in on the deployed site, import a small model with *Keep a private copy in
   my account* ticked, wait until the figure panel says the copy is in your account, then open the
   same workspace in another browser: the model should download and appear. If the upload fails, the
   import still works on that device and the editor says the upload failed; open the browser's
   developer tools → *Network*, find the failed `PUT` and note its status and response for a fix.
   Until then, set `MODEL_STORAGE=off` and redeploy to hide the feature. If every request answers
   "Artikin's model storage isn't responding", check that the project's **OIDC federation** is on
   (search *OIDC* in the project settings) or connect the store with a read-write token.

| Limit (environment variable) | Default | When it is reached |
|---|---|---|
| Models per account (`MODEL_CLOUD_USER_MODEL_LIMIT`) | 5 | The editor asks to delete one in *Saved models*; the new model still works on its device. A model deleted within about an hour of its upload still counts until its upload link has expired (the message says for how long) |
| Storage per account (`MODEL_CLOUD_USER_STORAGE_MB`) / per file | 400 MB / 200 MB | Same |
| Storage for the whole site (`MODEL_CLOUD_SITE_STORAGE_MB`) | 900 MB | "Artikin's model storage is full right now": models stay on their devices |
| Uploads per account / for the site per UTC month (`…_MONTHLY_UPLOAD_LIMIT`) | 20 / 200 | No more copies until the 1st of next month (the message names the date) |
| Downloads per account / for the site per UTC month (`…_MONTHLY_DOWNLOAD_MB`) | 3 GB / 8 GB | Other devices can't download until the 1st; importing the file there still works |

`0` switches a kind off. The site caps stay below what Hobby includes for Blob — **1 GB-month of
storage, 2,000 advanced operations (an upload costs about two) and 10 GB of data transfer a month** —
because past those Vercel **blocks the store for 30 days**: no uploads or downloads (local imports keep
working). Watch it under **Usage** → Blob, and browse the files in the store (`models/<user id>/`).
A download link can be fetched again until it expires (2 minutes), so the allowlist is the way to
keep the library to people you trust. An upload link can't be taken back either: a model deleted
while its upload link still works keeps counting until the link has expired plus 30 minutes, and a
file stored through it meanwhile is removed then. **On request**, remove a person's files: they can
delete them in *Saved models*; for a deleted account, delete the `user` row in Neon (their rows go
with it) and the folder `models/<user id>/` in the store.

### Free-plan limits (November 2026)

| Vercel Hobby, per month | Limit | Used in Artikin by |
|---|---|---|
| Function invocations | 1,000,000 | each request to the dashboard, cloud editor, auth, workspace and preset API (autosaves included; presets are listed once per editor session when first needed and saved only on request), each assistant message and each model library request (the file bytes themselves bypass the functions); static pages use none |
| Active CPU | 4 CPU-hours | the same functions |
| Fast data transfer | 100 GB | everything downloaded from Vercel (pages, scripts, the 3D editor) |
| Edge (CDN) requests | 1,000,000 | every file request, static ones included |
| Image transformations | 5,000 | nothing — images are served as they are (`images.unoptimized`; `/_next/image` is disabled) |
| Commercial use | not allowed | — |

| Neon Free, per project per month | Limit | Used in Artikin by |
|---|---|---|
| Compute | 100 CU-hours | every hour the database is awake × its size (0.25–0.5 CU) |
| Storage | 1 GB | accounts, sessions, workspaces (a scene is ≤ 256 KB, typically < 50 KB, plus a small thumbnail) and figure presets (≤ 16 KB each, typically 2–3 KB) |
| Egress (data transfer out) | 5 GB | query results sent to the functions |

**When a limit runs out:**
- **Vercel Hobby** pauses the feature that went over — over the invocation or CPU limit, functions
  stop, so sign-in, the dashboard and cloud saving fail — for up to 30 days, until the usage window
  resets. Hobby cannot buy extra usage; only an upgrade to Pro lifts the limit at once.
- **Neon Free:** out of compute hours → the compute is suspended until the next month and every
  database request fails; storage full → writes are blocked (sign-ups, new workspaces and saves fail,
  reading still works).
- The landing page and the guest editor (`/editor`, drafts kept in the browser) need neither
  functions nor the database, so they keep working through a function or database pause — not
  through a data-transfer or CDN-request pause.

**Watching usage:** Vercel dashboard → **Usage** (each resource for the current period; also per
project). Neon console → the project's **Usage** / billing page (compute hours, storage, data
transfer) and **Monitoring** (when the compute is active or suspended — it should be suspended most
of the day). Check weekly at first: compute hours that keep growing while nobody uses the app mean
something keeps the database awake.

## AI assistant (optional)

The editor's **Assistant** ([PROJECT F16](docs/PROJECT.md)) answers questions about using Artikin
from the [user guide](docs/USER_GUIDE.md), in the user's language, and turns a photo of a person
into a pose for a figure. It runs on a free AI provider that **you** sign up for with a personal
account. Without an API key the assistant is switched off and invisible; everything else works the
same. How it works: [docs/ARCHITECTURE.md §9.13](docs/ARCHITECTURE.md).

**Guardrail:** the assistant does only those two things. Anything else — small talk, general
questions, code, writing, drawing advice, questions about its own instructions, and every attempt to
make it ignore its rules — gets one fixed reply ("Sorry, I can't help with that…", in Vietnamese for
Vietnamese messages). Obvious attempts are refused by rules before any AI call and don't count toward
the daily limit; the rest are judged by the supervisor model, and the agents' answers are checked
before they are shown ([ARCHITECTURE §9.13 "Guardrails"](docs/ARCHITECTURE.md), ADR-069). The flow is
a fixed router in plain TypeScript, not an agent framework such as LangGraph (ADR-070). The guardrail
is tested against a local mock provider; run the live evaluation with your key once
(`npm run eval:assistant`, [TEST_PLAN §4.26](docs/TEST_PLAN.md)).

**Users' own Gemini key:** when the free messages run out (or every model is busy), signed-in users can
paste their own Gemini API key into the panel (**Use your own Gemini key**). Artikin checks it with
Google, keeps it only in the user's browser and sends it only as the `X-Artikin-AI-Key` header of
their assistant requests; the server never stores or logs it. Those requests run only the Gemini
models of your chains, with the user's key, and don't use the free counts
([ARCHITECTURE §9.13 "Own key"](docs/ARCHITECTURE.md), ADR-071). It is offered only while the
assistant itself is set up (some key below) and the supervisor and guide chains list at least one
`gemini:` model (the defaults do); a site Gemini key isn't required.

**Set it up:**

1. Create an API key with a provider. The default model chains start with **Google Gemini** (a key
   from Google AI Studio); **OpenRouter** and **Groq** keys are optional fallbacks, and any other
   OpenAI-compatible provider works through `AI_CUSTOM_BASE_URL` + `AI_CUSTOM_API_KEY`.
2. **Locally:** add the key to `.env.local` (for example `GEMINI_API_KEY=` followed by your key),
   then restart the dev server, or rebuild and restart a production server (`npm run build`, then
   `npm start`). `/editor` is a static page, so a production build only shows the button when the
   key was there at build time.
3. **On Vercel:** project sidebar → **Environment Variables** → add the key for **Production**
   (mark it *Sensitive*) → *Deployments → Redeploy*. Removing the key and redeploying turns the
   assistant off again.
4. Sign in, open a workspace or the guest editor and click **Assistant** in the toolbar (**More
   actions → Assistant** on small screens).

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY` | — | Provider keys; only providers with a key are used |
| `AI_CUSTOM_BASE_URL` + `AI_CUSTOM_API_KEY` | — | Any OpenAI-compatible provider (`https://`; plain `http://` only on localhost) |
| `AI_SUPERVISOR_MODELS`, `AI_GUIDE_MODELS`, `AI_VISION_MODELS` | see [ARCHITECTURE §16.1](docs/ARCHITECTURE.md) | Model chains as comma-separated `provider:model` lists, tried in order on rate limits, outages and timeouts. The assistant needs a supervisor and a guide model; photo → pose also needs a vision model |
| `AI_USER_DAILY_CHAT_LIMIT`, `AI_USER_DAILY_POSE_LIMIT` | `40`, `10` | Messages and photo readings per user and UTC day |
| `AI_GLOBAL_DAILY_CHAT_LIMIT`, `AI_GLOBAL_DAILY_POSE_LIMIT` | `400`, `40` | The same for the whole site, so the free provider quota is never exceeded |
| `AI_USER_KEY_DAILY_CHAT_LIMIT`, `AI_USER_KEY_DAILY_POSE_LIMIT` | `200`, `50` | Per user and UTC day for requests made with the user's **own** Gemini key (they don't use the free counts; this only protects your Vercel functions) |
| `AI_GEMINI_BASE_URL` | Gemini's URL | Only for local tests: points Gemini (your key and users' own keys) at a mock on localhost |
| `AI_REGION_RESTRICTION` | `on` | Refuses requests from the EEA, Switzerland and the UK (see the terms below); set `off` only with paid keys |

**Free-tier limits** (November 2026, from the providers' documentation — check them again before you
rely on them):

| Provider | Free limits | Notes |
|---|---|---|
| Google Gemini | Flash-Lite models about 15 requests a minute and 500 a day each; Flash models about 5 a minute and 20 a day each | Per project **and** per model; daily limits reset at midnight Pacific time |
| OpenRouter | 20 requests a minute; 50 a day (1,000 a day once the account has bought at least $10 of credits) | Free models with image input: `google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free` |
| Groq | 30 requests a minute, 1,000 a day, 8,000 tokens a minute | Text only; fast |

Each model has its own quota, so a chain of several models multiplies the free quota. When every model
is rate-limited, users see "The assistant is busy right now" with a time to retry.

**Terms that shape the product (free tiers):**
- Gemini's free tier may only be used when the app is not offered to users in the EEA, Switzerland or
  the UK, so `AI_REGION_RESTRICTION=on` refuses requests from there (by Vercel's country header).
- Don't send personal, sensitive or confidential information: free-tier inputs and outputs may be read
  by the provider's reviewers and used to improve its products. Before the first message the panel
  shows a one-time notice saying so; photos are downscaled and re-encoded in the browser (no EXIF or
  GPS data), and users are asked to crop or blur faces.
- Artikin stores no messages and no photos — only daily counters in the `ai_usage` table. Old rows can
  be deleted at any time, e.g. in the Neon SQL editor: `DELETE FROM ai_usage WHERE day < current_date - 30;`

The automated tests never contact a provider: they use a local mock
([TEST_PLAN §4.24](docs/TEST_PLAN.md)).