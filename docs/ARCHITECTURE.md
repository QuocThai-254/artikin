# Artikin — Architecture

> **Living document.** Every agent updates the sections of its area whenever structure, data model,
> APIs or significant decisions change, and adds an ADR (§17) for notable decisions.
> Product requirements live in [PROJECT.md](./PROJECT.md); status and handoff in [PROGRESS.md](./PROGRESS.md).

| | |
|---|---|
| Last updated | 2026-11-30 — S2 (pose from keypoints: §3, §9.6, §9.12, §10, ADR-063); 2026-11-30 — S5 (AI assistant, PROJECT F16: §1, §3, §5, §9.13, §12, §13, §16.1, ADR-064…068); 2026-11-27 — Supervisor (architecture diagrams redrawn for the final implementation) |
| Implementation status | **v1 complete** — gates G1–G5 accepted; **v1.1 "import your own model"** — gate G6 accepted. All sections describe the implemented system. **Live at <https://artikin.vercel.app>** since 2026-11-27 (§16.2) |
| Diagrams as files | PNG, SVG and Mermaid source of every diagram below in [diagrams/](./diagrams/README.md) — regenerate with `scripts/render-diagrams.mjs` after changing a diagram here |

---

## 1. System overview

```mermaid
flowchart TB
  subgraph browser["Browser"]
    pages["Landing · sign-in · sign-up<br/>static HTML + small auth islands"]
    dash["Workspaces dashboard"]
    editor["3D editor<br/>React Three Fiber · three.js · zustand"]
    state[("Browser state<br/>cookies · localStorage<br/>sessionStorage · IndexedDB")]
  end

  subgraph vercel["Vercel Hobby · Next.js 16"]
    cdn["CDN<br/>prerendered pages, JS, CSS, images"]
    proxy["proxy.ts<br/>cookie-presence redirects"]
    subgraph functions["Node.js functions · sin1 (Singapore)"]
      dyn["Dynamic pages<br/>/workspaces · /editor/[id]"]
      authapi["/api/auth/** · Better Auth"]
      wsapi["/api/workspaces/** · Route Handlers"]
      svc["Workspace service<br/>ownership · limit of 5 · validation"]
      aiapi["/api/assistant<br/>supervisor → guide / pose agent<br/>daily quotas"]
    end
  end

  db[("PostgreSQL<br/>production: Neon Free, aws-ap-southeast-1<br/>local: embedded PGlite")]
  oauth["GitHub / Google OAuth<br/>optional"]
  ai["AI provider · optional<br/>OpenAI-compatible API<br/>Gemini · OpenRouter · Groq"]

  pages -->|"static pages and bundles"| cdn
  dash -->|"/workspaces"| proxy
  editor -->|"/editor/[id]"| proxy
  pages -->|"sign in, up, out"| authapi
  dash -->|"create, rename, duplicate, delete"| wsapi
  editor -->|"autosave, thumbnails, import"| wsapi
  editor -->|"assistant messages, photos"| aiapi
  proxy --> dyn
  dyn --> svc
  wsapi --> svc
  svc --> db
  authapi --> db
  authapi -.-> oauth
  aiapi -->|"usage counters"| db
  aiapi -.->|"chat completions"| ai
```

- **Anonymous traffic costs nothing on the server**: the landing, `/sign-in`, `/sign-up` and the
  guest editor `/editor` are prerendered and served from the CDN — no function invocation, no
  database query (§4, §6.5). Static pages learn "signed in?" only from the non-HttpOnly
  `artikin_auth` hint cookie (§7).
- **Browser state**: cookies (HttpOnly session token, 5-minute signed session cache, `artikin_auth`
  hint), `localStorage` (guest draft, per-device display preferences), `sessionStorage` (one-time
  guest → cloud import intent) and IndexedDB (imported models).
- Everything that touches user data runs in Node.js functions next to the database, behind a
  server-side session check. The **workspace service** (`src/server/workspaces.ts`) is the only code
  that reads or writes `workspace`; it enforces ownership, the per-user limit, size caps and the
  range-of-motion clamp.
- The **editor** is a client-only island (three.js never runs on the server). Guests keep their
  scene in `localStorage`; signed-in users autosave to the API (§11). Imported models stay in
  IndexedDB; signed-in users may keep an opt-in private copy of the file in their account (§9.11,
  ADR-073).
- Authentication, sessions and optional OAuth are handled by **Better Auth**, backed by the same
  database (§7).
- The optional **AI assistant** (PROJECT F16, §9.13) is the only part that calls an outside service:
  `/api/assistant` sends a signed-in user's message (and photo) to an OpenAI-compatible AI provider
  chosen by the owner's keys and keeps nothing but daily counters. Without a key it is switched off
  and the UI never shows it.

## 2. Tech stack

Versions observed on npm on 2026-11-26; `package.json` is authoritative after scaffolding.

| Layer | Choice | Version | Why |
|---|---|---|---|
| Runtime | Node.js | 26.x locally (Vercel: current LTS) | Next.js requires ≥ 20.9 |
| Framework | **Next.js** (App Router, Turbopack) | 16.4.x | Vercel-native, RSC, Route Handlers, `proxy.ts` |
| UI library | **React** | 19.3.x | `@react-three/fiber` 9.8 requires `react >=19 <19.4` |
| Language | **TypeScript** (strict) | 5.x | Safety for a data-heavy 3D domain |
| Styling | **Tailwind CSS** 4 + **shadcn/ui** (Radix primitives) | 4.3 / CLI 4.x | Accessible components, fast iteration |
| 3D engine | **three.js** | 0.187 | De-facto WebGL engine |
| 3D in React | **@react-three/fiber** + **@react-three/drei** | 9.8 / 10.7 | Declarative scene; `OrbitControls`, `TransformControls`, `Outlines`, helpers |
| State | **zustand** + **zundo** (undo/redo) | 5.1 / 2.3 | Works inside and outside React render loop; temporal middleware |
| Validation | **zod** | 4.x | One schema for client & server |
| Auth | **Better Auth** | **1.7.x stable** (pin `^1.7.26`) | Email/password + OAuth, Drizzle adapter, DB sessions. ⚠️ npm `latest` tag currently points to `1.8.0-beta` — do not use. |
| ORM / migrations | **Drizzle ORM** + **drizzle-kit** | 0.45 / 0.31 | SQL-first, light, serverless-friendly, multi-driver |
| DB (production) | **PostgreSQL** on **Neon** (Vercel Marketplace) via **postgres.js** | `postgres` 4.x | Standard Postgres; pooled connections |
| DB (local & tests) | **PGlite** (embedded Postgres in WASM) | 0.5.x | Zero-install local DB, same SQL dialect as production |
| Unit/component tests | **Vitest** + Testing Library + jsdom | 5.x | Fast, ESM-native |
| E2E tests | **Playwright** | 1.65 | Real browser flows (Chromium with software WebGL) |
| Lint/format | ESLint (flat config, `eslint-config-next`) + Prettier | — | Consistency |
| Hosting | **Vercel** (Node.js runtime, Fluid compute) | — | Owner's requirement |

**Installed in M1 (exact versions; `package.json`/`package-lock.json` are authoritative):**
next 16.4.6 · react / react-dom 19.3.1 · typescript 5.9.3 · tailwindcss 4.3.5 (wired through the
`@tailwindcss/turbopack` loader, no PostCSS config) · shadcn CLI 4.23.0 (style `radix-nova`;
radix-ui 1.8.1, `cn` 0.5.2, lucide-react 1.75.0, sonner 2.0.8, next-themes 0.4.6, tw-animate-css
1.4.0) · three 0.187.0 · @react-three/fiber 9.8.2 · @react-three/drei 10.7.9 · zustand 5.1.0 ·
zundo 2.3.0 · zod 4.6.7 · better-auth 1.7.26 · drizzle-orm 0.45.4 · drizzle-kit 0.31.11 ·
postgres 4.1.1 · @electric-sql/pglite 0.5.16 · vitest 5.1.1 (vite 8.3.8, jsdom 31.0.1) ·
@testing-library/react 16.3.3 · @testing-library/jest-dom 8.0.0 · @playwright/test 1.65.1 ·
eslint 9.39.5 + eslint-config-next 16.4.6 · prettier 3.10.1 · tsx 4.23.15 (scripts) · cross-env
10.1.0 (env vars in npm scripts) · @next/env 16.4.6 (`.env` loading for tooling) · server-only 0.0.1.
Licenses: everything is MIT/Apache-2.0/BSD/ISC/0BSD except the items listed in PROGRESS §8 (R10),
which await a supervisor decision.

## 3. Repository layout & module dependencies

```mermaid
flowchart TB
  proxy["src/proxy.ts<br/>cookie-presence redirects"]
  subgraph app["src/app · routes (thin)"]
    direction TB
    rMkt["(marketing) · landing"]
    rAuth["(auth) · sign-in, sign-up"]
    rDash["(app) · workspaces dashboard"]
    rEd["editor · editor/[workspaceId]"]
    rApi["api/auth · api/workspaces · api/presets · api/assistant · api/models"]
  end
  subgraph features["src/features · UI by domain"]
    direction TB
    fAuth["auth<br/>forms · OAuth buttons · sign-out"]
    fEd["editor<br/>store · scene · components<br/>persistence · model-import"]
    fWs["workspaces<br/>dashboard · API contract · API client"]
    fPre["figure-presets<br/>API contract · API client"]
    fAi["assistant<br/>API contract · client · consent · photo pipeline"]
  end
  comps["src/components<br/>site chrome · shadcn/ui"]
  server["src/server<br/>workspace & preset services · AI assistant<br/>model library · HTTP helpers · errors"]
  subgraph lib["src/lib · shared, mostly pure TypeScript"]
    direction TB
    lAuth["auth<br/>Better Auth server + client"]
    lModel["model-import<br/>format · analysis · retargeting · storage"]
    lCloud["model-cloud<br/>model library API contract"]
    lDb["db<br/>Drizzle schema · driver selection"]
    lScene["scene<br/>document schema"]
    lMan["mannequin<br/>skeleton · ROM · FK/IK · mesh · presets"]
  end

  app --> features
  app --> comps
  app --> server
  features --> comps
  features --> lib
  fEd --> fWs
  fEd --> fPre
  fEd --> fAi
  server --> lib
  proxy --> lAuth
  lAuth --> lDb
  lDb --> lScene
  lModel --> lScene
  lCloud --> lModel
  lCloud --> lScene
  lScene --> lMan
```

- Arrows point from the importing layer or module to the imported one; there are no cycles between
  layers. Inside `src/lib`: `auth` → `db` → `scene` → `mannequin`, `model-import` → `scene`
  (and `mannequin`), and `model-cloud` → `model-import` (the 200 MB limit) and `scene` (the model
  reference's id, name and format).
- `src/lib/mannequin` and `src/lib/scene` are pure TypeScript (three.js only in `materials.ts` and
  `mesh/three-rig.ts`), so the server reuses them for validation and the range-of-motion clamp. All
  three.js / React Three Fiber code lives in `src/features/editor/scene/`.
- Server code reuses client-safe modules on purpose: `src/server` imports the API contracts
  (`features/workspaces/contract.ts`, `features/figure-presets/contract.ts`,
  `features/assistant/contract.ts`, `lib/model-cloud/contract.ts`) and the preset document schema
  (`lib/mannequin/presets/figure-preset.ts`), and `lib/auth` imports the destination sanitizer
  (`features/auth/callback-url.ts`). The editor talks to the API only through the typed clients in
  `features/workspaces/api-client.ts`, `features/figure-presets/api-client.ts` and
  `features/assistant/api-client.ts`.
- `lib/config.ts` (client-safe limits) is imported across layers; `lib/config.server.ts` only on the
  server.

```
artikin/
├─ AGENTS.md · README.md            # rules for AI agents · quick start, scripts, free-hosting guide
├─ docs/                            # PROJECT, ARCHITECTURE, PROGRESS, TEST_PLAN, QA_REPORT, BRAND
│  ├─ screenshots/                  # visual evidence (engine, presets, landing, QA, model import, assistant)
│  └─ brand/generator/              # archived generator of the brand assets
├─ drizzle/                         # SQL migrations (drizzle-kit)
├─ public/brand/                    # logo, icons, illustrations
├─ scripts/                         # migrate.ts · dev-network-guard.cjs · normalize-lockfile.mjs
├─ tests/e2e/                       # Playwright: api/ · ui/ · editor/ · compliance/ · fixtures/ · helpers/ · mock-llm/
└─ src/
   ├─ proxy.ts                      # cookie-presence redirects (Next 16 "proxy", formerly middleware)
   ├─ app/
   │  ├─ layout.tsx · globals.css   # root layout (no client providers) · Tailwind + theme tokens
   │  ├─ icon.svg · favicon.ico · apple-icon.png · opengraph-image.png · robots.ts · sitemap.ts
   │  ├─ (marketing)/               # landing "/" (static) + _components/ (hero, plate sheet, FAQ, CTA)
   │  ├─ (auth)/                    # sign-in/ · sign-up/ (prerendered)
   │  ├─ (app)/                     # signed-in area: workspaces/ dashboard + loading and error states
   │  ├─ editor/                    # page.tsx = guest editor "/editor" (static) · layout.tsx
   │  │  └─ [workspaceId]/          # cloud editor (dynamic, owner only) + not-found and error pages
   │  ├─ api/auth/[...all]/         # Better Auth handler
   │  ├─ api/workspaces/            # GET list · POST create · [id]/ GET, PATCH, DELETE · duplicate/ · thumbnail/
   │  ├─ api/presets/               # personal figure presets: GET list · POST create · [id]/ PATCH, DELETE
│  ├─ api/assistant/             # AI assistant: GET today's usage · POST a message (or photo)
   │  ├─ api/models/                # model library: GET · POST reserve · [id]/ DELETE · complete/ · download/ · content/
   │  ├─ api/model-storage/         # local storage adapter's signed PUT/GET links (MODEL_STORAGE=local only)
   │  └─ dev/model-import/          # developer harness (answers 404 in production)
   ├─ components/                   # site-header · site-footer · user-menu · auth-switch · brand/ · ui/ (shadcn)
   ├─ features/
   │  ├─ auth/                      # sign-in/up forms, OAuth buttons, callback-url, sign-out
   │  ├─ workspaces/                # dashboard, cards, dialogs · contract.ts · api-client.ts
   │  ├─ figure-presets/            # "My presets" API: contract.ts · api-client.ts
│  ├─ assistant/                 # AI assistant: contract.ts · api-client.ts · availability · consent · image-prep
   │  └─ editor/
   │     ├─ editor-loader.tsx       # next/dynamic, client only
   │     ├─ editor-app.tsx          # layout, shortcuts, persistence slots (+ test-hook.ts)
   │     ├─ store/                  # zustand + zundo store, lock guards
   │     ├─ scene/                  # R3F: canvas, mannequin, FK rings, IK handles, move gizmo, bulbs,
   │     │                          # camera rig, capture, shadow cache, adaptive resolution
   │     ├─ components/             # toolbar, outliner, panels, presets/, assistant/, dialogs, status bar
   │     ├─ hooks/ · lib/           # shortcuts, focus return · framing, render quality, prefs, labels
   │     ├─ persistence/            # autosave engine, cloud session, guest draft, guest → cloud
   │     └─ model-import/           # import dialogs, pipeline, assets, imported rig
   ├─ lib/
   │  ├─ config.ts · config.server.ts · utils.ts
   │  ├─ scene/                     # SceneDocument schema (zod), parse, defaults, ids
   │  ├─ mannequin/                 # bones, rom, kinematics, ik, pose-math, proportions, materials,
   │  │                             # mesh/ (procedural mesh, rig, picking), presets/ (pose, hand, body,
   │  │                             # personal figure preset document)
   │  ├─ model-import/              # format checks, analysis, retargeting, IndexedDB storage, testing/
   │  ├─ model-cloud/               # model library API contract (zod schemas, limits, error codes) · testing.ts
   │  ├─ pose-estimation/           # detected-keypoint contract, pose fitter, synthetic detections (§9.12)
   │  ├─ auth/                      # Better Auth server + client, session helpers, hint cookie plugin
   │  └─ db/                        # Drizzle schema (+ generated auth tables), client: postgres.js / PGlite
   ├─ server/                       # workspaces.ts · figure-presets.ts (services) · assistant/ (AI assistant) · model-cloud/ (model library) · http.ts · errors.ts
   ├─ test/                         # Vitest setup
   └─ types/                        # ambient types
```

Unit tests are colocated as `*.test.ts(x)`; E2E specs live in `tests/e2e/`.

**Implemented in M1 (S1)** — in addition to the tree above:

| Path | Purpose |
|---|---|
| `next.config.ts` | `distDir` from `NEXT_DIST_DIR`, PGlite external, security headers (+ HSTS in production builds, ADR-049), `typescript.ignoreBuildErrors` (ADR-013), `agentRules: false` (ADR-015), telemetry off (ADR-017), `experimental.agentUpgrade: false` (ADR-028), `images.unoptimized` (ADR-048), PGlite left out of output file tracing when `VERCEL=1` (ADR-050), Tailwind Turbopack loader |
| `vercel.json` | Vercel project settings kept in the repository: functions in `sin1` (Singapore), next to the Neon database in `aws-ap-southeast-1` (ADR-048) |
| `tsconfig.typecheck.json`, `src/types/next-ambient.d.ts` | Deterministic `npm run typecheck` (ADR-013) |
| `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore` | Lint (ignores `.next*`, `.data`, `drizzle`, `.agent-locks`, test output) and formatting |
| `.env.example` (tracked) · `.env.local` (git-ignored, generated secret) | Environment (§16.1) |
| `components.json`, `src/components/ui/*`, `src/app/globals.css` | shadcn/ui (16 components) + dark theme tokens (dark `--destructive` keeps text ≥ 4.5:1, ADR-051); Tailwind scans only `src/` for class names (`source("../../src")`, ADR-047) |
| `src/components/placeholder-page.tsx` | Temporary page used by the M1 placeholders — delete when all routes are real |
| `src/lib/config.ts` · `src/lib/config.server.ts` | Client-safe limits · server-only env settings (`getServerConfig()`) |
| `src/lib/scene/{schema,parse,defaults,ids,index}.ts` | Scene document contract (§8) |
| `src/lib/mannequin/bones.ts` | Skeleton contract (§9.2) |
| `src/lib/db/{client,pglite,schema,auth-schema,test-utils,log,index}.ts` · `drizzle.config.ts` · `drizzle/0000_init.sql` · `drizzle/0001_figure_preset.sql` | Database (§5, §6; `pglite.ts` is loaded only without `DATABASE_URL`, ADR-050) |
| `src/lib/auth/{auth,session,auth-client}.ts` · `src/app/api/auth/[...all]/route.ts` | Better Auth (§7) |
| `scripts/migrate.ts` | Production migrations (§6.2) |
| `scripts/normalize-lockfile.mjs` | `lockfile:normalize` / `lockfile:check` (§15, ADR-019) |
| `scripts/dev-network-guard.cjs` | Preloaded by `npm run dev`/`build`/`start`: fails requests to the public npm/Yarn registries in-process (§15, ADR-028) |
| `vitest.config.mts`, `src/test/{setup-dom,server-only-stub}.ts`, `playwright.config.ts` | Test infrastructure (§15) |
| `src/app/(marketing)/page.tsx`, `(auth)/sign-in`, `(auth)/sign-up`, `(app)/workspaces`, `editor`, `editor/[workspaceId]` | Placeholder pages (TODO S7/S3/S2/S4) |
| `src/app/editor/layout.tsx` | `<TooltipProvider>` + `<Toaster>` for both editor routes; the root layout mounts no client providers (§14, ADR-037) |

**Implemented in M2c (S7)** — landing, brand and site chrome (design system: [BRAND.md](./BRAND.md)):

| Path | Purpose |
|---|---|
| `src/app/(marketing)/layout.tsx` | Loads the landing display face (Archivo, width axis, `next/font/google` → `--font-archivo`) for marketing pages only; `export const dynamic = "error"` keeps every marketing page prerendered (the build fails on request-time APIs, ADR-043) |
| `src/app/(marketing)/page.tsx` | Landing `/`: **static** (○, served from the CDN — anonymous visits run no server code and no DB query), page metadata (title, description, canonical, Open Graph, Twitter card, `metadataBase`), workspace quota from `getServerConfig()` at build time; signed-in chrome via client islands (ADR-043) |
| `src/app/(marketing)/_components/*` | Hero + Fig. 1 "measurement plate" (inline illustration from the generated `hero-svg.ts` + SVG annotations, one CSS-module animation), feature "plate sheet" (Fig. 2–8 specimens: ROM table from PROJECT §7.4, IK diagram, orbit dial, light study, proportion lineup, lock diagram, workspace slots), how it works, FAQ (`<details>`), closing CTA (secondary CTA is an `AuthSwitch` island: "Sign up free" / "My workspaces"), copy deck `content.ts`, `SignedInToaster` (sonner `<Toaster>` as a lazy chunk, rendered through `AuthSwitch` only for signed-in visitors so the account menu's sign-out failure toast shows; the root layout has none, ADR-037) |
| `src/app/(marketing)/_lib/site-url.ts` | Public base URL (`BETTER_AUTH_URL` → `VERCEL_PROJECT_PRODUCTION_URL` → localhost) for metadata, robots and sitemap |
| `src/app/robots.ts` · `src/app/sitemap.ts` | `/robots.txt` (disallow `/api/`, `/workspaces`, `/editor/`) · `/sitemap.xml` (`/`, `/editor`) |
| `src/app/icon.svg` · `favicon.ico` · `apple-icon.png` · `opengraph-image.png` (+ `.alt.txt`) | App icons and social image via Next.js file conventions |
| `src/components/site-header.tsx` · `user-menu.tsx` · `user-menu-dropdown.tsx` · `site-footer.tsx` | Shared site chrome: `SiteHeader` (Server Component; `user?`, `nav?`, `actions?`, `mainId?` — pages rendered per request pass `user` (or `null`), static pages omit it and get the `HeaderAuthSwitch` island), `siteUserFromSession()`, `UserMenu` (client; `next/dynamic` wrapper so the dropdown — shadcn DropdownMenu + S3's `useSignOut` — loads only for signed-in users; without `user` it shows a generic avatar and fetches the account with `authClient.getSession()` only when opened, turning a stale hint into "Sign in"), `SiteFooter`. Links to routes that run server code (`/sign-in`, `/sign-up`, `/workspaces`) use `prefetch={false}` |
| `src/components/auth-switch.tsx` | Client islands `AuthSwitch` / `HeaderAuthSwitch` and their small store: read the `artikin_auth` hint through S3's `@/lib/auth/auth-hint` (`hasAuthHint`, the single source of the cookie contract) with `useSyncExternalStore` (server snapshot "signed out"), re-read on focus / visibility / back-forward restore and after `announceAuthHintChange()`; the header variant announces sign-outs and keeps focus. The islands never write the cookie — the auth server sets and clears it |
| `src/components/brand/logo.tsx` · `logo-data.ts` | `Mark` / `Lockup` as inline SVG (outlined wordmark, no font needed); geometry generated |
| `public/brand/*` | Illustrations (`hero-mannequin.svg`, `proportion-lineup.svg`), logo SVGs, 192/512/maskable PNGs |
| `docs/brand/generator/` | Archived asset generator (procedural mannequin, logo, icons, OG); run in a scratch copy, no project dependencies (README) |

The landing ships no three.js; its own client JavaScript is the auth islands (≈ 1 KB) plus, for
signed-in visitors only, the lazily loaded `UserMenu` dropdown and `SignedInToaster`.

The create-next-app favicon and SVGs were removed (original assets only); `public/brand/` now holds
S7's generated brand assets.

**Implemented in M2b (S3)** — auth UI, route protection, workspace service, API and dashboard:

| Path | Purpose |
|---|---|
| `src/server/workspaces.ts` | Workspace service (the only module touching `workspace`): `createWorkspaceService({ db, maxWorkspacesPerUser, sceneParseOptions? })`, `getWorkspaceService()`, `DEFAULT_SCENE_PARSE_OPTIONS` (ROM clamp, ADR-020), `nextDefaultWorkspaceName`, `copyWorkspaceName` |
| `src/server/errors.ts` · `src/server/http.ts` | `AppError` subclasses (`UnauthorizedError`, `NotFoundError`, `ValidationError`, `PayloadTooLargeError`, `WorkspaceLimitError`, `WorkspaceConflictError`) · `withSession()`, `readJsonBody()` (640 KB cap, JSON only), `discardRequestBody()` (unread bodies drained before answering, ADR-039), `jsonResponse`/`noContentResponse`/`toErrorResponse` |
| `src/app/api/workspaces/**` | Route handlers (§12) incl. `[id]/thumbnail` (cacheable preview images, ADR-057) + `workspaces-api.test.ts` |
| `src/server/figure-presets.ts` · `src/app/api/presets/**` | Personal figure preset service (the only module touching `figure_preset`): `createFigurePresetService({ db, maxPresetsPerUser, maxPresetBytes? })`, `getFigurePresetService()`; route handlers (§12) + `presets-api.test.ts` |
| `src/server/model-cloud/**` · `src/app/api/models/**` · `src/app/api/model-storage/route.ts` | Model library (§9.11, ADR-073; the only modules touching `user_model` and `model_usage`): `config.ts` (`MODEL_STORAGE`, limits, E2E overrides), `storage.ts` (`ModelStorage`, `modelStorageKey`), `blob-storage.ts` (Vercel Blob, SDK loaded lazily), `local-storage.ts` (signed same-origin links), `usage.ts` (monthly counters), `service.ts` (`createModelCloudService`), `index.ts` (`getModelCloudService(request)`, `getLocalModelStorage()`); route handlers (§12) + `models-api.test.ts` |
| `src/lib/model-cloud/contract.ts` · `testing.ts` | Client-safe model library contract (request and response schemas, `CloudModel`, transfer instructions, `MODEL_CLOUD_DEFAULT_LIMITS`, `MODEL_CLOUD_ERROR_CODES`, paths) · the E2E-only override header |
| `src/features/figure-presets/contract.ts` · `api-client.ts` | Client-safe preset API contract (`FigurePreset`, bodies, `FigurePresetNameSchema`, `MAX_FIGURE_PRESET_REQUEST_BYTES`) · typed browser client `figurePresetApi` / `createFigurePresetApiClient()` with `FigurePresetApiError` |
| `src/features/workspaces/contract.ts` · `api-client.ts` | Client-safe API contract (`WorkspaceSummary`, `Workspace`, bodies, `ApiErrorCode`, `WorkspaceNameSchema`, `checkThumbnailDataUrl`, `MAX_REQUEST_BODY_BYTES`) · typed browser client `workspaceApi` / `createWorkspaceApiClient()` with `WorkspaceApiError` |
| `src/features/workspaces/*.tsx` · `relative-time.ts` | Dashboard: `WorkspaceDashboard`, `WorkspaceCard`, `UsageMeter`, `WorkspaceThumbnail` (+ `MannequinGlyph` placeholder), rename/delete dialogs, `useClock` / `formatEditedAt` |
| `src/app/(app)/{layout,error}.tsx` · `(app)/workspaces/{page,loading}.tsx` | Signed-in area with S7's `SiteHeader` and `<main id="main">`; server-loaded dashboard, skeleton, error boundary |
| `src/app/(auth)/**` · `src/features/auth/*` | Prerendered sign-in/up pages and forms (`useAuthForm`, `useAuthPageParams`, `AuthField`, `OAuthButtons`, `AuthShell`), `callback-url.ts` (open-redirect-safe destinations), `errors.ts` (Better Auth error → message), `schemas.ts`, `useSignOut` |
| `src/lib/auth/providers.ts` · `profile.ts` · `auth-hint.ts` · `session-hint-plugin.ts` | OAuth providers enabled by env (`getEnabledSocialProviders`) · profile normalization used by Better Auth hooks · client-safe hint cookie contract (`AUTH_HINT_COOKIE`, `hasAuthHint`) · Better Auth plugin keeping the hint in step and `GET /api/auth/session-expired` (ADR-056) |
| `src/proxy.ts` | Optimistic redirects (§7) |

## 4. Runtime boundaries & rendering strategy

Where a request goes (`npm run build` route table: `○` static, `ƒ` dynamic):

```mermaid
flowchart TB
  req(["Browser request"]) --> path{"Path"}
  path -->|"/ · /editor · /_next/static · icons, robots, sitemap"| cdn["CDN · prerendered ○<br/>no function, no database"]
  path -->|"/sign-in · /sign-up"| p1["proxy.ts"]
  path -->|"/workspaces · /editor/[id]"| p2["proxy.ts"]
  path -->|"/api/auth/** · /api/workspaces/**"| api["Route Handlers ƒ · Node.js function<br/>session checked on every call"]
  p1 -->|"no session cookie"| cdn
  p1 -->|"session cookie"| dest["307 to the sanitized callbackUrl<br/>or /workspaces"]
  p2 -->|"no session cookie"| login["307 to /sign-in?callbackUrl=…"]
  p2 -->|"session cookie"| page["Dynamic page ƒ · Server Component<br/>requireSession() + workspace service"]
  page --> db[("PostgreSQL")]
  api --> db
```

| Concern | Strategy |
|---|---|
| Landing, auth pages | **Prerendered** (served from the CDN, no function call): the landing (ADR-043) and `/sign-in`, `/sign-up` (ADR-056, `export const dynamic = "error"` in `(auth)/layout.tsx`). Client islands read what the server no longer sees: the hint cookie (landing) and `?callbackUrl` / `?error` (auth forms). No three.js in these bundles. |
| Dashboard | Server Component loads the user's workspaces through the service — **one DB query per render** while the session cookie cache is fresh; thumbnails are separate, cacheable image URLs (ADR-057); client components handle dialogs and mutations (fetch to the API, then `router.refresh()`). Card links do not prefetch the cloud editor. |
| Editor | `src/app/editor/**/page.tsx` (server) loads initial data (cloud editor) → renders `EditorRoot` (client) → `next/dynamic(..., { ssr: false })` for the R3F canvas. |
| API | Route Handlers on the **Node.js runtime** (postgres.js and PGlite need Node; no Edge). |
| Auth checks | `proxy.ts` checks only the session cookie's **presence** (no database): `/workspaces/:path*` and `/editor/:id` without it → `/sign-in?callbackUrl=…`; `/sign-in`, `/sign-up` with it → the sanitized destination. It never runs for `/`, `/editor`, the API or static assets. Every page and handler that touches user data re-validates the session server-side; a cookie the server rejects is cleared through `/api/auth/session-expired` (§7). |
| Caching model | `cacheComponents` is **off** (ADR-012): a route is prerendered unless it reads request data (`headers()`, `cookies()`, dynamic `params`), which makes it render per request. Pages that read the database must be dynamic (they read the session anyway) — PGlite refuses to open during `next build`. No `runtime` segment export is needed (Node.js is the default). |

## 5. Data model

```mermaid
erDiagram
  user ||--o{ workspace : "owns (max 5)"
  user ||--o{ figure_preset : "owns (max 50)"
  user ||--o{ user_model : "keeps (max 5)"
  user ||--o{ session : "signs in with"
  user ||--o{ account : "authenticates via"
  user {
    text id PK
    text name
    text email UK
    boolean email_verified
    text image
    timestamp created_at
    timestamp updated_at
  }
  workspace {
    uuid id PK
    text user_id FK "on delete cascade"
    varchar name "1-60 characters"
    jsonb scene "SceneDocument"
    integer scene_version
    text thumbnail "data URL or null"
    timestamptz created_at "ms precision"
    timestamptz updated_at "concurrency token"
  }
  figure_preset {
    uuid id PK
    text user_id FK "on delete cascade"
    varchar name "1-60 characters"
    jsonb data "FigurePresetData, max 16 KB"
    integer data_version
    timestamptz created_at "ms precision"
    timestamptz updated_at "ms precision"
  }
  user_model {
    text user_id PK, FK "on delete cascade"
    text id PK "SHA-256 of the file"
    varchar name "1-80 characters"
    text format "vrm or glb"
    bigint size_bytes
    text storage_key "models/user/id.glb"
    text status "pending, ready or deleted"
    timestamptz upload_expires_at
    integer complete_checks
    text download_ticket "single use"
    timestamptz created_at
    timestamptz updated_at
  }
  session {
    text id PK
    text user_id FK
    text token UK
    timestamp expires_at
    text ip_address
    text user_agent
    timestamp created_at
    timestamp updated_at
  }
  account {
    text id PK
    text user_id FK
    text provider_id "credential, github, google"
    text account_id
    text password "scrypt hash"
    text access_token
    text refresh_token
    text id_token
    text scope
    timestamp created_at
    timestamp updated_at
  }
```

Standalone tables (no relations): Better Auth's `verification` and `rate_limit`, the assistant's
`ai_usage` (§9.13) and the model library's monthly `model_usage` (§9.11, ADR-073):

```mermaid
erDiagram
  verification {
    text id PK
    text identifier
    text value
    timestamp expires_at
    timestamp created_at
    timestamp updated_at
  }
  rate_limit {
    text id PK
    text key UK "rate-limit bucket"
    integer count
    bigint last_request "epoch ms"
  }
  ai_usage {
    text scope PK "user:<id> or global"
    date day PK "UTC day"
    text kind PK "chat or pose"
    integer count "conditional upsert"
  }
  model_usage {
    text scope PK "user:<id> or global"
    date month PK "first day, UTC"
    text kind PK "uploads or download_bytes"
    bigint amount "conditional upsert"
  }
```

- `user`, `session`, `account`, `verification` and `rate_limit` are **generated** by the Better Auth
  CLI (`src/lib/db/auth-schema.ts`; plain `timestamp` columns, a few token-expiry columns of `account`
  omitted above) — regenerate, never hand-edit. A `rate_limit` key identifies one client and endpoint
  bucket.
- `workspace` and `figure_preset` are the application tables (`src/lib/db/schema.ts`). `workspace`:

| Column | Type | Constraints / notes |
|---|---|---|
| `id` | `uuid` | PK, `default gen_random_uuid()` |
| `user_id` | `text` | NOT NULL, FK → `user.id` **ON DELETE CASCADE** |
| `name` | `varchar(60)` | NOT NULL, trimmed, 1–60 chars |
| `scene` | `jsonb` | NOT NULL, validated `SceneDocument` (§8) |
| `scene_version` | `integer` | NOT NULL, equals `scene.version` (for data migrations) |
| `thumbnail` | `text` | NULL, `data:image/(jpeg|webp|png);base64,…`, ≤ 300 KB |
| `created_at` | `timestamptz` | NOT NULL default `now()` |
| `updated_at` | `timestamptz` | NOT NULL default `now()`, bumped on every update; optimistic-concurrency token |

Index: `(user_id, updated_at DESC)` for the dashboard listing.

`figure_preset` — personal figure presets ("My presets", PROJECT F15; owner feature of 2026-11-27,
ADR-062):

| Column | Type | Constraints / notes |
|---|---|---|
| `id` | `uuid` | PK, `default gen_random_uuid()` |
| `user_id` | `text` | NOT NULL, FK → `user.id` **ON DELETE CASCADE** |
| `name` | `varchar(60)` | NOT NULL, trimmed, 1–60 chars, no control characters; check `figure_preset_name_not_blank` |
| `data` | `jsonb` | NOT NULL, normalized `FigurePresetData` (§9.10), ≤ 16 KB serialized |
| `data_version` | `integer` | NOT NULL, equals `data.version` (1; for later data migrations) |
| `created_at` | `timestamptz(3)` | NOT NULL default `now()` |
| `updated_at` | `timestamptz(3)` | NOT NULL default `now()`, moved strictly forward on rename |

Index `figure_preset_user_updated_idx` `(user_id, updated_at DESC)` for the Mine list (newest
first). No images are stored: previews are drawn from `data` in the browser. Migration:
`drizzle/0001_figure_preset.sql`.

`ai_usage` — daily AI assistant counters (PROJECT F16, owner request of 2026-11-30, ADR-067):

| Column | Type | Constraints / notes |
|---|---|---|
| `scope` | `text` | NOT NULL; `user:<user id>` or `global` (the whole site) — no FK: rows are tiny and pruned by day |
| `day` | `date` | NOT NULL, the UTC day |
| `kind` | `text` | NOT NULL, `chat` (every request) or `pose` (every photo reading); check `ai_usage_kind_valid` |
| `count` | `integer` | NOT NULL default 0 |

Primary key `ai_usage_pk` `(scope, day, kind)`. Increments are conditional upserts
(`… ON CONFLICT DO UPDATE SET count = count + 1 WHERE count < limit RETURNING count`) for the user and
the global scope in one transaction (§9.13). Nothing else of a conversation is stored. Manual prune:
`DELETE FROM ai_usage WHERE day < current_date - 30;`. Migration: `drizzle/0002_ai_usage.sql`.

`user_model` — the private model library: one row per account and model file (owner request of
2026-12-02, ADR-073, §9.11):

| Column | Type | Constraints / notes |
|---|---|---|
| `user_id` | `text` | NOT NULL, FK → `user.id` **ON DELETE CASCADE**; PK `user_model_pk` `(user_id, id)` |
| `id` | `text` | NOT NULL, lowercase hex SHA-256 of the file (the scene's `model.id`); check `user_model_id_sha256` (`~ '^[0-9a-f]{64}$'`) |
| `name` | `varchar(80)` | NOT NULL, the file name as the scene reference keeps it (`MODEL_NAME_MAX_LENGTH`); check `user_model_name_not_blank` |
| `format` | `text` | NOT NULL, `vrm` or `glb`; check `user_model_format_valid` |
| `size_bytes` | `bigint` | NOT NULL, > 0: the declared size, checked against the stored file at completion |
| `storage_key` | `text` | NOT NULL, `models/<user id>/<id>.glb`, derived on the server from the session's user id and the validated hash only |
| `status` | `text` | NOT NULL, `pending` (upload reserved), `ready` or `deleted` (deleted while its upload instruction could still store a file: hidden, still counted); check `user_model_status_valid` |
| `upload_expires_at` | `timestamptz(3)` | The latest upload instruction's expiry, kept when the row turns `ready`; NOT NULL unless `ready` (check `user_model_expiry_present`). A pending or deleted row counts toward the quotas until this + the grace period (30 min) — the instruction can't be revoked — then it is ignored and removed lazily, row and file |
| `complete_checks` | `integer` | NOT NULL default 0: completes of the current reservation; each asks the storage about the file, at most `MODEL_COMPLETE_CHECK_LIMIT` (10) |
| `download_ticket` / `download_ticket_expires_at` | `text` / `timestamptz(3)` | NULL; the single-use ticket of the latest download's fallback stream |
| `created_at` / `updated_at` | `timestamptz(3)` | NOT NULL default `now()` |

Index `user_model_status_expiry_idx` `(status, upload_expires_at)` finds expired reservations and
deleted rows.
`model_usage` — the library's monthly counters, scope `user:<id>` or `global`, `month` = the first
day of the UTC month, `kind` `uploads` (new reservations) or `download_bytes` (bytes of the downloads
handed out); PK `model_usage_pk` `(scope, month, kind)`, check `model_usage_kind_valid`. Increments
are conditional upserts like `ai_usage`'s (`amount + n <= limit`; a first row must fit on its own).
Manual prune: `DELETE FROM model_usage WHERE month < current_date - 62;`. Migrations:
`drizzle/0003_model_cloud.sql`, `drizzle/0004_model_cloud_tombstones.sql` (the `deleted` status,
`complete_checks`, `user_model_expiry_present`; S6's QA findings MC-1 and MC-5). File bytes are
never stored in the database.

**As implemented (M1):** `src/lib/db/schema.ts` defines `workspace` and re-exports the Better Auth
tables generated by the Better Auth CLI 1.7.26 into `src/lib/db/auth-schema.ts`: `user`, `session`,
`account`, `verification` and `rate_limit` (snake_case columns; the generated auth timestamps are
`timestamp` *without* time zone — regenerate, never hand-edit) plus `userRelations`,
`sessionRelations`, `accountRelations`. `workspace.created_at/updated_at` are **`timestamptz(3)`**
(millisecond precision) so `updated_at` round-trips exactly through JavaScript `Date`/ISO strings
— required for the optimistic-concurrency check (§6.4). Index `workspace_user_updated_idx`; check
constraint `workspace_name_not_blank` (`char_length(btrim(name)) > 0`). Initial migration:
`drizzle/0000_init.sql`; `figure_preset` came with `drizzle/0001_figure_preset.sql` (F15),
`ai_usage` with `drizzle/0002_ai_usage.sql` (F16) and `user_model` + `model_usage` with
`drizzle/0003_model_cloud.sql` and `drizzle/0004_model_cloud_tombstones.sql` (ADR-073).

## 6. Database operation

### 6.1 Driver selection — `src/lib/db/client.ts` *(implemented — M1)*

| Condition | Driver | Notes |
|---|---|---|
| `DATABASE_URL` set (production, or local Postgres) | `postgres` (postgres.js) → `drizzle-orm/postgres-js` | `prepare: false` (required with Neon/PgBouncer transaction pooling); small pool. |
| `DATABASE_URL` not set (local development) | `@electric-sql/pglite` → `drizzle-orm/pglite` | Data dir from `PGLITE_DATA_DIR` (default `.data/pglite`). Migrations applied automatically on first use. |
| Tests (Vitest) | In-memory PGlite (`new PGlite()`) | Fresh DB per test file, migrations applied in setup. |

- The DB instance is a **singleton cached on `globalThis`** to survive hot reloads.
- **PGlite is single-process**: never open the same data directory from two processes (e.g., a dev
  server and a script). Each agent uses its own `PGLITE_DATA_DIR` (see AGENTS.md).
- Production guard: when running on Vercel (`VERCEL=1`) without `DATABASE_URL`, fail fast with a
  clear error — PGlite cannot persist on serverless file systems.
- `@electric-sql/pglite` must be listed in `serverExternalPackages` in `next.config.ts`.
- **PGlite is loaded only by processes that use it** (ADR-050): every `@electric-sql/pglite` /
  `drizzle-orm/pglite` import lives in `pglite.ts` (and the test helper), and `client.ts` loads it
  through a conditional top-level `await import("./pglite")` when there is no `DATABASE_URL` and no
  `VERCEL=1`. Vercel builds leave the package out of every function bundle
  (`outputFileTracingExcludes`), so never import PGlite modules statically from app code — the
  functions would fail to load on Vercel.

Implementation notes (M1, ADR-014):
- `import { db } from "@/lib/db"` — one handle per process on `globalThis.__artikinDatabase`.
  Importing is side-effect free: postgres.js connects lazily, and PGlite is opened on the **first
  query**; a lazy client makes every query wait until all migrations are applied (log line
  `[db] Opening PGlite database at <dir>`). The parent of `PGLITE_DATA_DIR` is created if missing.
- `Database` = `PgDatabase<PgQueryResultHKT, DbSchema>` (driver-independent). `db.execute()` returns
  a driver-specific result shape (postgres.js: row array; PGlite: `{ rows }`) — use the query
  builder instead (e.g. `.for("update")` for row locks).
- postgres.js options (FT-03, ADR-057): `prepare: false`, **`max: 1`** (one connection per function
  instance), `idle_timeout: 20` s, **`max_lifetime: 300`** s, `connect_timeout: 10` s — idle
  connections close quickly, so no connection keeps Neon's compute awake (it scales to zero after
  5 idle minutes). Inside `db.transaction` only `tx` may be used (a second query on `db` would wait
  for the single connection — the same rule PGlite already imposes).
- Query shape (FT-03/FT-04, ADR-057): list, create, update and duplicate read only summary columns
  — `thumbnail IS NOT NULL`, never the image (≤ 300 KB) or the scene (≤ 256 KB); `get` adds the
  scene, `getThumbnail` reads only the image; duplicate copies scene and image inside the database
  (`INSERT … SELECT`, 3 queries in the transaction).
- Diagnostics: `DB_LOG_QUERIES=1` logs every query's SQL text (never its parameters) as
  `[db] <sql>` — for counting round trips per request locally. `describeErrorForLog()`
  (`src/lib/db/log.ts`) reduces an error to class names + SQLSTATE for logs (PROJECT §14, §13).
- Guards: `createDatabaseFromEnv()` throws on Vercel without `DATABASE_URL`; PGlite refuses to open
  while `NEXT_PHASE=phase-production-build` (parallel build workers must never share a data dir).
- Tests: `createTestDb()` from `src/lib/db/test-utils.ts` → isolated in-memory PGlite with all
  migrations applied (`{ db, client, close }`).

### 6.2 Migrations

- Source of truth: `src/lib/db/schema.ts` (Drizzle). `npm run db:generate` writes SQL to `drizzle/`.
- Local (PGlite): applied automatically at startup by the DB client (dev/test only).
- Production: `npm run db:migrate` (`scripts/migrate.ts` with the postgres.js migrator), executed by
  `npm run vercel-build` before `next build` when `DATABASE_URL` is present.
- Never edit a generated migration after it has been applied anywhere; add a new one instead.
- Commands (M1): `npm run db:generate` (drizzle-kit; `drizzle.config.ts` loads `.env*` through
  `@next/env`) · `npm run auth:generate` (Better Auth CLI `auth@1.7.26` → `src/lib/db/auth-schema.ts`;
  follow with `db:generate`; keep the CLI version equal to `better-auth`) · `npm run db:migrate`
  (`scripts/migrate.ts`: no-op without `DATABASE_URL` locally, exit 1 on Vercel without it).

### 6.3 Workspace limit enforcement

The limit must hold even under concurrent requests (two tabs clicking *New* at the same time):

```ts
// src/server/workspaces.ts (sketch)
return db.transaction(async (tx) => {
  // Serialize creations per user by locking the owner's row.
  await tx.execute(sql`select id from "user" where id = ${userId} for update`);
  const [{ value }] = await tx.select({ value: count() }).from(workspace)
    .where(eq(workspace.userId, userId));
  if (value >= config.maxWorkspacesPerUser) throw new WorkspaceLimitError(config.maxWorkspacesPerUser);
  const [row] = await tx.insert(workspace).values({ userId, name, scene, sceneVersion }).returning();
  return row;
});
```

- Duplicate goes through the same code path.
- The limit comes from `config.maxWorkspacesPerUser` (`MAX_WORKSPACES_PER_USER`, default 5) and is
  returned by `GET /api/workspaces`, so the UI never hard-codes it.
- As implemented in M1: read the limit with `getServerConfig().maxWorkspacesPerUser`
  (`src/lib/config.server.ts`), and take the row lock with the query builder —
  `tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update")` — rather than
  `tx.execute(sql…)` (driver-specific result shape, §6.1).
- As implemented in M2b (S3, `src/server/workspaces.ts`): inside one transaction the owner's row is
  locked, then the owner's workspace **names** are read (their count is checked against the quota and
  the lowest free "Untitled workspace N" is picked under the same lock), then the row is inserted;
  `duplicate` locks, reads the owned source (404 first), checks the quota, inserts. In Postgres
  (READ COMMITTED) a blocked transaction re-reads after the lock is released, so concurrent creates
  count one after another. PGlite runs every query and transaction through one mutex, so concurrency
  is serialized there anyway (never call the top-level `db` inside `db.transaction` on PGlite — it
  would wait for itself). Tests: 5 concurrent creates at 4/5 → exactly one succeeds; 12 creates +
  3 duplicates at 1/5 → exactly four succeed (`src/server/workspaces.test.ts`); real-Postgres twin
  is S6's DEP-04.
- **Personal figure presets** (F15, `src/server/figure-presets.ts`) use the same pattern: one
  transaction locks the owner's `user` row (`… .for("update")`), counts the owner's `figure_preset`
  rows, refuses at `getServerConfig().maxPresetsPerUser` (`MAX_PRESETS_PER_USER`, default 50) with
  `409 PRESET_LIMIT_REACHED` (`details: { limit, count }`), then inserts. `GET /api/presets` returns
  the limit. Test: 4 concurrent saves at 1/3 → exactly two succeed (`figure-presets.test.ts`).

### 6.4 Optimistic concurrency

`PATCH` accepts `baseUpdatedAt`. The update runs with
`WHERE id = $id AND user_id = $user AND updated_at = $baseUpdatedAt`; zero rows → if the row exists
for this user → `409 CONFLICT` (with the current `updatedAt`), else `404`. Without `baseUpdatedAt`
the update is last-write-wins (used for explicit *Overwrite*).

As implemented (M2b, S3): every update sets
`updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')` — database time,
strictly increasing even for two writes within one millisecond (ADR-025) — and `RETURNING` hands the
new token to the client. Tokens are ISO strings with millisecond precision (`toISOString()`);
`baseUpdatedAt` must be an ISO date-time (else 400).

### 6.5 Free-tier budget (FT-01…FT-04, S3)

Goal (owner: free hosting on Vercel Hobby + Neon Free): anonymous traffic costs no function
invocation and no query; signed-in use touches the database rarely. Measured on a local production
build (`DB_LOG_QUERIES=1`, one user with 3 workspaces, 2 with a 35 KB thumbnail; HTTP cache on):

| Journey | Before | After |
|---|---|---|
| Anonymous `/sign-in` | 0 queries; page rendered per request | 0 queries; prerendered page (only the proxy runs) |
| Sign-in → dashboard | 20 queries · 12 server requests | 9 queries (sign-in 6, list 1, first fetch of 2 thumbnails) · 4 |
| Dashboard load | 12 queries · 9 requests · 120 KB document | **1 query** (the list) · 13 KB document · thumbnails from the browser cache |
| Repeat dashboard load | 12 queries | **1 query** |
| Signed-in visit to `/sign-in` | 14 queries | 1 (proxy redirect, then the dashboard) |
| Dashboard after the 5-minute cookie cache expired | — | 3 (session, user, list) |

Before, every dashboard view also prefetched each card's `/editor/<id>` (editor page = session +
user + workspace queries) and sign-in rendered its destination twice (`router.replace` +
`router.refresh`); both are gone. Thumbnails cost one query the first time a browser sees a given
version.

**No cron in v1.** Nothing needs periodic work: Better Auth deletes an expired session when it
meets it and prunes `rate_limit` rows older than the longest window while rate limiting. Leftovers
(sessions of users who never return, expired `verification` rows, idle `rate_limit` keys) are a few
hundred bytes each. If the 1 GB storage ever matters, run once by hand in the Neon SQL editor:
`DELETE FROM session WHERE expires_at < now(); DELETE FROM verification WHERE expires_at < now();
DELETE FROM rate_limit WHERE last_request < (extract(epoch FROM now()) * 1000 - 86400000);`
(a Vercel cron would wake the database on schedule, so it is deliberately not set up).

## 7. Authentication (Better Auth)

| Piece | Location | Notes |
|---|---|---|
| Server instance | `src/lib/auth/auth.ts` | `betterAuth({ database: drizzleAdapter(db, { provider: "pg", schema }), emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128, autoSignIn: true }, socialProviders: { github?, google? }, account: { accountLinking: { enabled: false } }, session: { expiresIn: 30 days, updateAge: 1 day, cookieCache: 5 min }, rateLimit: { enabled: true, storage: "database", customRules }, trustedOrigins, plugins: [sessionHint(), nextCookies()] })` |
| HTTP handler | `src/app/api/auth/[...all]/route.ts` | `toNextJsHandler(auth)`; `maxDuration = 10` |
| Browser client | `src/lib/auth/auth-client.ts` | `createAuthClient({ sessionOptions: { refetchOnWindowFocus: false } })` → `signUp.email`, `signIn.email`, `signIn.social`, `signOut`, `useSession` |
| Server helpers | `src/lib/auth/session.ts` | `getSession()` (pages; cookie cache, else database) · `getRouteSession(request)` (route handlers; also returns Better Auth's `Set-Cookie` headers) · `requireSession()` |
| Hint cookie + stale sessions | `src/lib/auth/auth-hint.ts` (client-safe) · `src/lib/auth/session-hint-plugin.ts` | `artikin_auth=1` for static pages; `GET /api/auth/session-expired` clears rejected session cookies |
| Route guard | `src/proxy.ts` | Cookie-presence redirects for `/workspaces/:path*`, `/editor/:id`, `/sign-in`, `/sign-up`; **not** a security boundary |

- Social providers are registered only when both client id and secret env vars exist; the UI asks the
  server which providers are enabled.
- In development, trusted origins include `http://localhost:3000–3010` so several agents' dev servers
  on different ports can sign in.
- As implemented (M1): `baseURL` = `BETTER_AUTH_URL` when set (required in production; a local
  production build logs a warning without it); otherwise, in development, a dynamic base URL with
  `allowedHosts` `localhost:3000–3010` and `localhost:3100` (http). `trustedOrigins` = the same
  localhost origins in development. `rateLimit: { storage: "database" }` (Better Auth enables rate
  limiting in production by default; table `rate_limit`). `telemetry: { enabled: false }`.
  `getEnabledSocialProviders()` (`src/lib/auth/providers.ts`, M2b) tells the UI which OAuth buttons to show.
  `requireSession(redirectTo = "/sign-in")` redirects; Route Handlers call `getSession()` and answer
  401. `BETTER_AUTH_SECRET` is required by `next build`/production (Better Auth throws on the default
  secret in production). Verified on :3001 — sign-up 200 + HttpOnly `better-auth.session_token`,
  `get-session` 200 (30-day expiry), duplicate email 422, foreign `Origin` 403.
- As implemented (M2b, S3):
  - `createAuth({ database, env?, rateLimitEnabled? })` builds the instance (`auth` =
    `createAuth({ database: db })`); `src/lib/auth/auth.test.ts` builds one on an in-memory DB and checks:
    scrypt hash only (`salt:hash`), cookie `HttpOnly; SameSite=Lax; Path=/`, case-insensitive emails,
    the same 401 for a wrong password and an unknown email, 8/128-char passwords accepted and 7/129
    refused, the 4th sign-in or sign-up within 10 s from one IP → 429 (DB-backed bucket; other IPs
    unaffected), a foreign `Origin` → 403, session 30 days / refresh 1 day.
  - Rate limiting: `enabled` in production (explicit), `storage: "database"`. Better Auth's
    **built-in rules** are kept for the endpoints that matter — `/sign-in*` and `/sign-up*`
    3 / 10 s per client IP (S6's E2E depends on them), password and email flows — and every other
    path is exempt (`RATE_LIMIT_RULES`, first matching key wins, last key `"/**": false`; FT-01,
    ADR-055): each limited request reads and writes `rate_limit`, which session checks, sign-out and
    OAuth callbacks no longer pay. Client IP (`getClientIpHeaders()`, ADR-042, S6 QA L2): on Vercel
    (`VERCEL=1`) `x-vercel-forwarded-for`, then `x-real-ip` — set by Vercel's edge, client-sent
    values are replaced, so a spoofed `X-Forwarded-For` is ignored; elsewhere Better Auth's default,
    a **single-address** `X-Forwarded-For` (lists are skipped), which is only trustworthy behind
    exactly one proxy that overwrites it (local E2E uses it to simulate client IPs). Other hosts must
    set `advanced.ipAddress.ipAddressHeaders` / `trustedProxies` for their proxy chain.
  - **Session cookie cache** (FT-01, ADR-055): `session.cookieCache` 5 minutes — Better Auth adds the
    HMAC-signed HttpOnly cookie `better-auth.session_data` (Max-Age 300) and answers session checks
    from it; the database is read again after 5 minutes (`refreshCache` stays off — it is meant for
    database-less setups). A revoked session therefore stays usable for up to 5 minutes. Server
    Components cannot set cookies, so the cache is renewed by API responses (`withSession` forwards
    Better Auth's `Set-Cookie` headers) and auth endpoints; until then a page render reads the
    session from the database (2 queries).
  - Browser client: `sessionOptions.refetchOnWindowFocus: false` — no session request per tab focus;
    nothing in the app mounts `useSession`.
  - **Auth hint cookie** (FT-02, ADR-056; contract shared with S7's landing): `artikin_auth=1`,
    `Path=/`, `SameSite=Lax`, `Secure` on https, **not** HttpOnly, `Max-Age` = the session's expiry,
    no personal data. The `sessionHint()` plugin's after-hook sets it whenever a session is created
    or refreshed (email sign-in/sign-up, OAuth callback) and clears it whenever a response deletes the
    session cookie (sign-out, stale sessions) and when a session check finds no session while the
    hint is present (it also restores a missing hint on a successful check). The proxy drops it
    when the session cookie is missing. Read it with `hasAuthHint(document.cookie)`
    (`src/lib/auth/auth-hint.ts`); it is a UI hint only, never an authorization signal.
  - **Stale sessions**: `requireSession()` that finds no session while the request still carries a
    session cookie redirects to `GET /api/auth/session-expired?callbackUrl=<path>` (plugin endpoint,
    not rate-limited). It re-checks the database (`disableCookieCache`), and only if the session is
    really gone deletes the session cookies (and thereby the hint) and continues to
    `/sign-in?callbackUrl=…`; a valid session is sent back to the destination. Without this hop the
    proxy (session cookie → away from `/sign-in`) and the page (no session → `/sign-in`) would
    redirect to each other forever. Verified live: revoked elsewhere → `/workspaces` →
    `302 /api/auth/session-expired` → `/sign-in`, all cookies cleared.
  - `advanced.disableOriginCheck: false` — Better Auth skips its Origin/CSRF check under
    `NODE_ENV=test` unless told otherwise; forcing it keeps tests honest (no effect in dev/production).
  - `databaseHooks.user.create/update.before` normalize profile input (`profile.ts`): name trimmed,
    whitespace collapsed, ≤ 60 characters (empty → email local part); `image` only for `https:` URLs.
  - OAuth: providers registered only with both env vars (`providers.ts`), read **at build time** by
    the prerendered auth pages (redeploy after changing them); failures redirect to
    `/sign-in?error=<code>` (`onAPIError.errorURL`), shown as a form error. **Account linking is off**
    (`account.accountLinking.enabled: false`, ADR-041, S6 QA M2): password sign-ups are not
    email-verified, so linking an OAuth identity to an existing account by email would allow account
    pre-hijacking; such a sign-in ends on `/sign-in?error=account_not_linked` ("An account with this
    email already exists. Sign in with your email and password.").
  - Logging: `logger.log = logAuthEvent` — Better Auth messages print as `[auth] <message>
    (<error class names> (SQLSTATE …))`; other arguments are dropped, because database errors embed
    SQL parameters (emails, session tokens). Same reduction as the API's 500 log
    (`describeErrorForLog`, `src/lib/db/log.ts`; PROJECT §14).
  - Cookies use Better Auth's defaults: `HttpOnly`, `SameSite=Lax`, `Path=/`; `Secure` and the
    `__Secure-` prefix when `BETTER_AUTH_URL` is `https://`. Extra trusted origins (e.g. Vercel
    preview URLs) go into `BETTER_AUTH_TRUSTED_ORIGINS` (comma-separated, read by Better Auth).
  - `src/proxy.ts` (matcher `/workspaces/:path*`, `/editor/:id`, `/sign-in`, `/sign-up` — never `/`,
    `/editor`, the API or static assets; FT-03): checks only the presence of
    `better-auth.session_token` / `__Secure-better-auth.session_token` (`getSessionCookie`, no
    database). Without it, protected pages → `307 /sign-in?callbackUrl=<path+query>`; with it,
    `/sign-in` and `/sign-up` → `307` to the sanitized destination — which is what lets both pages
    be prerendered (ADR-056). Pages call `requireSession("/sign-in?callbackUrl=…")`, route handlers
    use `withSession` (401). The sign-in/up forms read `?callbackUrl` and `?error` in the browser
    (`useAuthPageParams`, `useSyncExternalStore` with a "no query" prerender snapshot) and navigate
    with a single `router.replace` (no extra `router.refresh()` render). Destinations (`callbackUrl`,
    also `callbackURL`) must be same-origin paths (`src/features/auth/callback-url.ts`: no `//`,
    backslashes, control characters or auth pages, checked again **after URL normalization** — dot
    segments such as `/.//host`, `/a/..//host` or `/%2e//host` collapse into a protocol-relative
    `//host`, S6 QA M1) — otherwise `/workspaces`. Links between the auth pages and to the cloud
    editor do not prefetch (each prefetch would run the proxy or the editor page).
  - Sign-out: `useSignOut()` (`src/features/auth/sign-out-button.tsx`, used by S7's `UserMenu`) →
    `authClient.signOut()` deletes the session row (a replayed cookie gets 401) and clears the hint → `/`.

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant B as Browser
  participant X as proxy.ts
  participant A as /api/auth (Better Auth)
  participant P as /workspaces page
  participant DB as PostgreSQL

  U->>B: Open /sign-in
  B->>X: GET /sign-in
  X-->>B: No session cookie, serve the prerendered page (CDN)
  U->>B: Submit email and password
  B->>A: POST /api/auth/sign-in/email
  A->>DB: Rate-limit bucket, password check, new session row
  A-->>B: Set-Cookie session_token (HttpOnly),<br/>session_data (5-min cache), artikin_auth hint
  B->>X: GET /workspaces
  X->>P: Session cookie present (no database check)
  P->>P: requireSession() reads the signed cache cookie
  alt Session valid
    P->>DB: List the user's workspaces (1 query)
    P-->>B: Dashboard HTML
  else Session revoked or expired
    P-->>B: Redirect to /api/auth/session-expired
    B->>A: GET /api/auth/session-expired
    A->>DB: Re-check the session, bypassing the cache
    A-->>B: Clear session cookies and hint,<br/>redirect to /sign-in
  end
  Note over B: Static pages read only the artikin_auth hint (UI only, never authorization)
```

## 8. Scene document — the shared contract

Defined in `src/lib/scene/` *(implemented — M1; import from `@/lib/scene`)*: zod schema, inferred TypeScript types,
`SCENE_VERSION`, `createDefaultScene()`, `parseScene(unknown)` (validate + migrate older versions +
clamp poses to ROM + drop unknown keys).

```jsonc
{
  "version": 3,
  "mannequins": [
    {
      "id": "fig_8f3k2",
      "name": "Figure 1",
      "presetId": "classic-wooden",
      "proportions": {},                         // overrides of the preset's defaults
      "material": { "style": "wood", "color": "#d9b48f" },
      "transform": { "position": [0, 0.98, 0], "rotation": [0, 0, 0] }, // hips world pos (m) + rot (deg)
      "pose": { "leftUpperArm": [0, 0, 8], "leftLowerArm": [12, 0, 0] }, // sparse, semantic [flex, twist, side] degrees
      "locked": false,
      "visible": true
      // showing an imported model (§9.11): "model": { "source": "local", "id": "<sha-256 hex>",
      // "name": "figure.vrm", "format": "vrm" }, "modelHeight": 24 (m; v3, ADR-075 — absent = the file's height)
    }
  ],
  "lights": [
    {
      "id": "light_1", "name": "Key light", "kind": "bulb",
      "position": [1.1, 2.4, 0.9],
      "intensity": 0.45,                          // normalized 0..1 (UI 0–100 %)
      "colorTemperature": 4500,                  // Kelvin; null when a custom color is used
      "color": "#fff1e0",
      "castShadow": true, "shadowSoftness": 0.4, "visible": true
    }
  ],
  "props": [                                   // static models (v2, §9.11, ADR-074); [] when none
    {
      "id": "prop_k2m9x4qa", "name": "Statue",
      "model": { "source": "local", "id": "<sha-256 hex>", "name": "statue.glb", "format": "glb" },
      "size": [0.62, 1.71, 0.3],               // the file's bounding box, in the file's units
      "transform": { "position": [0.8, 0, 0], "rotation": [0, 30, 0], "scale": 1 }, // bottom centre (m), YXZ degrees, file units → m
      "visible": true, "locked": false
    }
  ],
  "environment": {
    "ambient": 0.25,
    "background": "#2b2d31",
    "floor": { "visible": true, "grid": true, "shadowOnly": false },
    "shadowQuality": "medium"
  },
  "camera": { "position": [3.6, 2.55, 5.35], "target": [0, 1.2, 0], "focalLength": 50, "projection": "perspective" },
  "lock": { "pose": false, "lights": false, "view": false }
}
```

Rules:
- `pose` is a **sparse** map `HumanBoneName → [flex, twist, side]` — **semantic** signed degrees
  relative to the neutral pose, with the same anatomical meaning on both sides (PROJECT §7.4), so
  mirroring is a copy. Missing bones are `[0, 0, 0]`. `hips` is not in `pose`; it is `transform`.
  Out-of-range values are clamped by `parseScene` through the ROM clamp hook (S2's `rom.ts`).
- `transform.position` is the **hips** world position; *Drop to floor* recomputes `y` from the lowest
  vertex of the figure.
- Light `intensity` is normalized; the renderer maps it to physical units — so renderer tuning never
  breaks saved scenes.
- `lock` holds the scene-wide locks (PROJECT F6, §10): `pose`, `lights` and `view` (camera angle;
  additive — documents without it parse as unlocked). Locks are saved with the scene but are not undo
  steps (ADR-034); each figure also has its own `locked`.
- Bounds: ≤ 8 mannequins, ≤ 4 lights, ≤ 8 static models, names ≤ 40 chars, all numbers finite and
  range-checked, serialized size ≤ 256 KB. Unknown keys are stripped.
- `props` (scene v2, ADR-074): static models — imported files shown as they are, not posable
  (§9.11). `transform.position` is the bottom centre of the model's bounding box; `rotation` is
  `[x, y, z]` degrees applied in YXZ order (Turn = y, Tilt = x, Roll = z), each within ±180; `scale`
  converts the file's units to meters and is clamped on read so the largest side stays within
  1 cm–60 m (`SCENE_BOUNDS.propSize`, `clampPropScale`; 50 m before v3); `size` is the file's bounding box in its own
  units (each ≥ 0 and at most 10⁶, the largest > 0). `model` is the same reference as a figure's
  (below); `visible`/`locked` default to `true`/`false`.
- Any change to the schema bumps `SCENE_VERSION` only when not backward compatible, and adds a
  migration step in `parseScene`. **v2** (2026-12-02, ADR-074) added `props`; the 1 → 2 step adds
  `props: []`. **v3** (2026-12-03, ADR-075) added a figure's `modelHeight`, raised the largest static
  model from 50 m to 60 m, and widened the position and camera bounds (±200 m and ±1000 m, from ±50 m
  and ±100 m) for scenes with very large figures; v2 documents are valid v3 ones, so the 2 → 3 step
  changes nothing. A page that only knows an older version refuses a newer document
  (`UNSUPPORTED_VERSION`; since v2 with "This scene was saved by a newer version of Artikin (scene
  version N; this page supports M). Reload the page to open it."). A tab still running an older
  bundle can't drop what a newer version added from a cloud workspace — static models, resized
  models, static models above 50 m: the server refuses its save (§12). The wider bounds need no such
  guard: an older page can't open a v3 document at all.
  Guest drafts get the same protection only from v2 on (§11): at the v2 deploy, a guest tab still
  running the v1 bundle can overwrite a v2 draft (S6's ST-1, accepted).

**Implementation (M1)** — `schema.ts` (zod schemas, types, `SCENE_VERSION`, `SCENE_BOUNDS`),
`parse.ts`, `defaults.ts`, `ids.ts`, barrel `index.ts`; tests in `scene.test.ts`.

| API | Behavior |
|---|---|
| `parseScene(input, { clampPose? })` | `input`: object or JSON text. Returns `{ ok: true, scene, migratedFrom }` or `{ ok: false, error: { code, message, issues: [{ path, message }] } }` with `code` ∈ `INVALID_JSON` · `TOO_LARGE` (text or result > 256 KB) · `UNSUPPORTED_VERSION` (newer than `SCENE_VERSION`, or no migration path) · `VALIDATION_ERROR`. Never throws for bad input. |
| `PoseClampHook` | `(pose, { mannequin }) => pose` in semantic degrees; applied to every figure after validation; its output is re-validated (an invalid result throws — programming error). S2 plugs `clampPose` from `rom.ts`/`pose-math.ts` here. |
| `parseSceneOrThrow` | Same, throws `SceneParseFailure` (`code`, `issues`). |
| `SCENE_MIGRATIONS` / `migrateRawScene` | Migration registry keyed by the version it upgrades from (`1`: adds `props: []`; `2`: none). |
| `SCENE_FEATURES_ADDED` · `featuresAddedSince(v)` · `sceneHasFeature(scene, f)` · `droppedByOlderVersion(stored, v)` · `rawSceneVersion(input)` | What each version added that an older document can't carry (`2: ["props"]`, `3: ["modelHeight", "largeProps"]` — a figure's model height, a static model above `V2_MAX_PROP_SIZE` = 50 m, with 1 mm of tolerance for rounded scales: `LARGE_PROP_SIZE`), the ones a document of version `v` can't carry, whether a scene uses one, the ones it would drop from a stored scene (`largeProps` not repeated when `props` is there), and the raw `version` of an unparsed input (or `null`): the downgrade guards of §11 and §12. |
| `serializeScene(scene, { maxBytes? })` · `measureSceneBytes` | JSON text; throws `SceneTooLargeError` above 256 KB (UTF-8 bytes). |
| `createDefaultScene()` | Fresh object: `fig_1` "Figure 1" (`classic-wooden`, wood `#d9b48f`, neutral pose, hips at `[0, 0.98, 0]`), `light_1` "Key light" (`[1.1, 2.4, 0.9]`, 0.45, 4500 K, shadows), ¾ front-left camera (`[3.6, 2.55, 5.35]` → `[0, 1.2, 0]`, 50 mm) that shows the whole figure and the key bulb (S2, approved; unit test in `editor-store.test.ts`). |
| `createSceneObjectId("fig" \| "light" \| "prop", existingIds?)` | Random id like `fig_k3v9x0qa`, unique within the scene. |

Validation details: positions within ±200 m (camera ±1000 m; v3 raised them from ±50 m and ±100 m
for scenes with figures up to 60 m tall); figure `transform.rotation` is
`[pitch, yaw, roll]` degrees within ±180 with the semantic signs of PROJECT §7.4 (pitch + = tip
forward, yaw + = turn toward the figure's left, roll + = lean toward the figure's left); pose angles
within ±180 before ROM clamping (unknown bones and `hips` are dropped); `proportions` = sparse
overrides of the 11 `BodyProportions` keys (§9.3; units defined by `proportions.ts`, sanity bound
0–10); `intensity`, `shadowSoftness`, `ambient` 0–1; `colorTemperature` 2000–10000 K or `null`;
`focalLength` 18–200 mm; `projection` `perspective` | `orthographic`; colors `#rrggbb` (lowercased);
ids `[A-Za-z0-9_-]{1,64}`, unique across figures, lights and static models; preset ids kebab-case ≤ 40; names
trimmed, 1–40 chars. Omitted `locked`/`visible`/`pose`/`proportions` default to
`false`/`true`/`{}`/`{}`. Limits come from `src/lib/config.ts`.

**Imported model reference (S8, additive — v1.1, §9.11):** a figure may carry
`model: { source: "local", id, name, format }` — `id` = lowercase SHA-256 hex of the file (64 chars,
uppercase accepted and lowercased), `name` = the user's file name (trimmed, 1–80 chars, no control
characters, `MODEL_NAME_MAX_LENGTH`), `format` ∈ `MODEL_FORMATS` (`"vrm"`, `"glb"`). Absent = the
procedural mannequin; documents without it parse unchanged. Only the reference is ever stored: the
file stays in the browser's IndexedDB and unknown keys inside `model` are stripped, so no file data
can reach a workspace or a guest draft (`src/lib/scene/model-ref.test.ts`). Types
`MannequinModelRef`, `ModelFormat`.

**Model height (v3, ADR-075):** a figure with `model` may carry `modelHeight` — the height in meters
its model is shown at, 0.3–60 m (`SCENE_BOUNDS.figureModelHeight`, `clampFigureModelHeight`; clamped
on read). One uniform factor over the model's own height scales the whole figure, so proportions and
the pose are kept. Absent = the file's own height; dropped on read when the figure has no `model`, and
cleared by *Use mannequin* (§9.11).

## 9. 3D editor engine

```mermaid
flowchart TB
  subgraph routes["Routes"]
    direction LR
    guest["/editor<br/>GuestEditor"]
    cloud["/editor/[id]<br/>CloudEditor, scene loaded on the server"]
  end
  app["EditorLoader → EditorApp<br/>client only · layout · shortcuts · slots"]
  dom["DOM UI · React + shadcn/ui<br/>toolbar, lock menu, outliner,<br/>bone, figure, light, scene and presets panels"]
  gl["R3F canvas · three.js / WebGL<br/>mannequins, FK rings, IK handles, move gizmo,<br/>light bulbs, shadow cache, camera rig, capture"]
  store[("Editor store<br/>zustand + zundo undo history<br/>scene · camera · selection · locks")]
  domain["Pure domain · src/lib<br/>mannequin: bones, ROM clamp, FK, IK, presets<br/>scene: zod schema, parse, defaults"]
  cs["CloudSession + AutosaveEngine<br/>cloud editor only"]
  gd["Guest draft + guest-to-cloud import<br/>guest editor only"]
  mi["Model import<br/>three-vrm loaded on demand"]
  api["/api/workspaces/**"]
  ls[("localStorage")]
  idb[("IndexedDB")]

  guest --> app
  cloud --> app
  app --> dom
  app --> gl
  dom <-->|"actions · selectors"| store
  gl <-->|"gestures · render state"| store
  store --> domain
  store <-->|"subscribe · setPersistence"| cs
  store <-->|"subscribe · restore draft"| gd
  store <-->|"model reference"| mi
  cs -->|"PATCH scene and thumbnail"| api
  gd -->|"POST import"| api
  gd --> ls
  mi --> idb
```

- **One store, two views**: React panels and the R3F canvas read the same zustand store and change it
  only through its actions, which clamp every pose to the range of motion and apply the lock guards
  (§10). Drags are wrapped in gestures, so each drag is one undo step.
- **The canvas never owns document state**: the rig, gizmos and handles render the store; the camera
  is stored too (saved with the scene, never an undo step).
- **Persistence plugs in from outside** through `onStoreReady` and the toolbar/banner/overlay slots:
  the guest editor writes a local draft, the cloud editor autosaves through the API (§11).
- **Imported models** replace a figure's procedural rig in the canvas; the store keeps only the
  reference (§9.11).

### 9.1 Scene graph *(implemented — M2a, S2)*

```
<Canvas shadows="percentage" frameloop="demand" dpr={[1, 2]} gl={{ antialias, alpha }}>  Neutral tone mapping, sRGB
  <SceneEnvironment/>   background colour + hemisphere ambient (ambient × AMBIENT_SCALE 3.2)
  <Floor/>              shadow-receiving plane (radial fade into the background) or shadow-only; finite grid
  <LightBulbs/>         per light: pointLight (decay 2, castShadow) + glass/cap meshes + invisible pick sphere
  <Mannequins/>         per figure: ONE rigid-skinned SkinnedMesh + skeleton (+ inverted-hull outline for toon)
  <BoneGizmo/>          Rotate tool: one ring per unlocked DOF of the selected joint
  <IkHandles/>          Drag tool: hand / foot / head-look / hips handles of every editable figure
  <MoveGizmo/>          Move tool: turn ring on the floor around the selected figure
  <CameraRig/>          OrbitControls (makeDefault, damping) + view-preset / frame / turntable animation
  <CaptureController/>  PNG export & thumbnails (engine.capture)
  <EngineBridge/>       engine hooks for the test hook (project, frame count, render stats, pending frames)
</Canvas>
```

`RigRegistry` (React context) maps `mannequinId → three.js rig` for gizmo, handles and capture. The
canvas is client-only (`EditorLoader` → `next/dynamic`, `ssr: false`); `EditorApp` owns the store,
layout, shortcuts and the gated test hook.

Module boundary: everything in `src/lib/mannequin/**` is **pure TypeScript without three.js** (usable
by the server's clamp hook and by node unit tests) except `materials.ts` and `mesh/three-rig.ts`.
All three.js / R3F code lives in `src/features/editor/scene/`.

### 9.2 Skeleton & range of motion — `src/lib/mannequin/` *(implemented)*

- `bones.ts` (S1) — `HumanBoneName` union (VRM 1.0 naming, 51 bones), ordered list, parent map, side and
  mirror map (`leftX ↔ rightX`), groups (torso, arm, hand, leg) for UI and resets.
  *Implemented (M1):* `HUMAN_BONE_NAMES` (hierarchy order — parents first), `ROOT_BONE`,
  `PosableBoneName`/`POSABLE_BONE_NAMES` (50, no `hips`), `BONE_PARENT` (shoulders → `chest`, upper
  legs → `hips`), `BONE_CHILDREN`, `BONE_SIDE`/`getBoneSide`, `BONE_MIRROR`/`mirrorBoneName`,
  `BONE_GROUP`/`getBoneGroup`/`BONES_BY_GROUP`/`getBonesOf(group, side)` with groups `torso` (hips,
  spine, chest), `head` (neck, head), `arm` (shoulder → wrist `*Hand`), `hand` (thumb + fingers),
  `leg`; `FINGER_BONE_SUFFIXES`/`FingerBoneSuffix`, `sideBoneName`, `getBoneAncestors`, type guards.
- `rom.ts` — **single source of truth** for limits and semantics. `ROM_LIMITS` = the signed limits of
  PROJECT §7.4 (locked DOFs `[0, 0]`); anatomical labels per DOF; visible DOFs (non-zero range) for
  gizmo rings and sliders. Mapping semantic DOF → (local axis, sign) per joint kind, written for the
  left side; the right side mirrors it (rotations about X keep their sign, about Y/Z flip; bind
  quaternions mirrored `(w, x, −y, −z)`), so mirroring a pose is a plain copy. Parametrization:
  Euler with a per-kind order (the unused axis in the middle) for most joints; **swing-twist
  (exponential map) for the shoulder ball joint `*UpperArm`** — no gimbal lock at T-pose; the hip
  `*UpperLeg` stays Euler flex → side → twist (gimbal only at 90° abduction, outside the range;
  presets such as cross-legged need large twists in a predictable order); the thumb metacarpal has a
  fixed bind rotation. API: `semanticToQuat`, `quatToSemantic` (gizmo / IK read-back), `clampDof`,
  `clampBone`, `getBoneRom`, and `dofMotion(bone, dof, angles)` → instantaneous rotation axis (parent
  frame) and rad/° (used by the gizmo rings and the IK solver).
- `quat.ts` (pure quaternion/vector math), `kinematics.ts` (pure FK: `forwardKinematics(layout, pose,
  root)` → world positions/orientations; `rootTransformOf(transform)` from the semantic hips
  `[pitch, yaw, roll]`).
- `pose-math.ts` — **`clampPose` is the scene's `PoseClampHook`** (`parseScene(input, { clampPose })`,
  used by S3's API and by the editor — ADR-020); `clampBone`, `setBoneAngles`, `mirrorPose`,
  `swapSides`, `applyPosePreset`, `applyHandPreset(side | "both")`, resets.
- Semantic tests: `rom.test.ts` (limits = §7.4 table, MAN-15 semantics, MAN-08 round trips, POSE-02
  visible DOFs), `pose-math.test.ts` (MAN-05 clamp fuzz, mirror involution, MAN-09 hook via `parseScene`).
- Clavicle note: `*Shoulder` elevation/protraction rotates the whole arm about the sternoclavicular
  pivot, so a raised arm also tilts slightly inward; there is no automatic scapulohumeral rhythm.
  Overhead reach = `*UpperArm` side up to 180° (+ optional shoulder elevation ≤ 30°); S5's presets keep
  shoulders at 0 for reach-up / jump.

### 9.3 Procedural mesh — `src/lib/mannequin/mesh/` *(implemented)*

- `proportions.ts` — `BodyProportions` uses exactly the scene's `PROPORTION_KEYS` (overrides are
  sparse in the document); `PROPORTION_PARAMS` drives validation, sliders and presets:

  | Key | Unit | Range | Meaning |
  |---|---|---|---|
  | `height` | m | 0.8–2.2 | standing height |
  | `headSize` | head ÷ height | 0.11–0.42 | shown as "heads tall" (1 / value) |
  | `neckLength`, `shoulderWidth`, `chest` | × | 0.5–1.8 · 0.75–1.35 · 0.75–1.35 | multipliers |
  | `waist`, `hipWidth` | × | 0.7–1.4 · 0.75–1.4 | multipliers |
  | `armLength`, `legLength` | × | 0.85–1.2 · 0.85–1.25 | multipliers (torso adapts to legs) |
  | `limbThickness`, `muscularity` | × · 0–1 | 0.65–1.5 · 0–1 | thickness, muscle bulges |
  | `handSize`, `footSize` | × | 0.75–1.25 | extremity multipliers (additive contract change, approved) |

  `computeSkeleton(p)` → `SkeletonLayout` (bone offsets, lengths, rest positions, dimensions for the
  mesh builders). `figure-model.ts` caches `getFigureModel(presetId, proportions)` (layout + geometry;
  the key is the resolved proportions **plus the preset's face style**, so custom proportions keep
  their preset's face) and computes `groundedHipsHeight` (lowest posed vertex at y = 0, CPU skinning
  in `mesh/skin.ts`).
- `mesh/build.ts` — generated, never loaded: revolved profiles (pelvis, abdomen, ribcage, neck, limbs
  with muscle bulges, elliptical cross-sections), superellipsoids (palm, toes), the sculpted egg head
  (`mesh/head.ts`), spheres (ball joints, slightly darker tint), capsules (3 phalanges per finger,
  thumb metacarpal), lofted feet. **One geometry per figure; every vertex carries exactly one bone
  index (rigid skinning)** → one `SkinnedMesh`, one draw call per figure (PERF-08: 1 mesh, + 1
  outline for toon). `buildMannequinGeometry(layout, faceStyleId)`; 18,169 vertices / 32,552
  triangles per figure (was 16,093 / 28,496 with the faceless head: +14 %).
- **Faces** (ADR-061) — `mesh/face.ts`: nine generic `FaceStyle`s (neutral, male, female, child;
  realistic or anime) as data in head heights — eye line, nose base and mouth line above the chin;
  socket size/depth and lid mound; brow ridge and its arch; nose length, projection, bridge, wings,
  tip and upturn; lip width/fullness and cupid's bow; midface fill, chin (projection, width,
  round → square), cheekbones, jaw taper (negative = broader jaw) — mapped per body preset by
  `FACE_STYLE_BY_PRESET` (no scene-schema change). Men and women differ in every feature group:
  heavy straight brow over deep narrow sockets / soft arched brow over large almond eyes with a
  visible lid; long wide nose with a strong bridge and wide nostrils / small narrow upturned nose;
  wide thin mouth / full lips with a cupid's bow; broad jaw and square chin / tapered jaw and soft
  chin (unit test MAN-17). `createFaceRelief(style)` turns a style into a smooth (C1),
  mirror-symmetric relief field: orbit bowl and the crease under the brow, almond closed-lid mound,
  brow ridge and nasion, nose (ridge profile + wings as a smooth union), closed lips with the line
  between them and the cupid's bow, chin, cheekbones, midface. `mesh/head.ts` builds the egg (same
  profile as the faceless head: chin −0.26, crown +0.74 head heights from the head joint) on a
  non-uniform, mirror-symmetric 56 × 52 grid — denser columns over the face with one exactly on the
  centreline, rows focused on the eyes, nose underside and lips — and offsets its front along +Z by
  the relief (plus a lateral jaw taper), so the grid cannot fold and the head height is unchanged.
  Head normals come from the grid's own vertices (`gridNormals`, central differences): relief finer
  than the grid would otherwise alias into speckles. For the toon material the geometry also
  carries `toonNormals` (normals of the egg with only the face's broad forms — nose, sockets with
  lids, both lips as one volume — which keeps the cel terminator clean) and `toonCavity` (0…1: the
  upper-lid creases, the nostrils/under-nose shadow and the lip line, which the cel pass draws in
  the shadow tone whatever the light, so anime faces read as drawn features at drawing distance);
  all other vertices repeat their normals and have no cavity. Imported models (§9.11) are
  unaffected.
- Picking: R3F raycasts the `SkinnedMesh` (three skins the hit triangles), `boneFromFace(geometry,
  face.a)` reads the `skinIndex` → bone; `mesh.userData.mannequinId` identifies the figure.
  `geometry.parts` lists `{ name, bone, start, count }` vertex ranges — the PROJECT §7.3 segment → bone
  mapping (pelvis → `hips`, abdomen → `spine`, ribcage → `chest`, `upper-arm`, `forearm`, `palm`,
  `thigh`, `shin`, `foot`, `toes`, `<finger>-<segment>`, `thumb-<segment>`; a joint ball belongs to
  its child bone, e.g. the elbow ball → `*LowerArm`). Unit test MAN-03 (`build.test.ts`) checks the
  mapping and that every vertex of a part carries its bone index. E2E resolves bones with
  `project({ kind: "bone" })` (segment centroid + occlusion check) and real clicks.
- `mesh/three-rig.ts` — three.js rig (bones, `SkinnedMesh`, fixed bounding sphere 1.15 × height
  around the hips — valid for any pose), toon outline hull sharing the skeleton, `applyPose`. The
  geometry gets `toonNormal` and `toonCavity` attributes (the toon data above). The outline hull skips its screen
  offset where `toonNormal` faces the camera but differs from the true normal — the face's small
  creases (lid crease, lip line), which would otherwise flicker as stray strokes while orbiting;
  silhouettes, the nose contour and the whole body keep the full outline.

### 9.4 Materials — `src/lib/mannequin/materials.ts` *(implemented)*

| Style | Implementation |
|---|---|
| Wood | `MeshStandardMaterial` roughness 0.52 + procedural grain (seeded 512 × 256 `CanvasTexture`, streaks along the limb UVs — original asset) |
| Clay | `MeshStandardMaterial`, roughness 0.95 |
| Plaster | `MeshStandardMaterial`, roughness 0.9 |
| Toon | `MeshToonMaterial` with a 2-step ramp (terminator at dot(N, L) ≈ 0.2) + a post-lighting cel pass: two flat tones — lit = the picked colour × the light's hue, shadow (form or cast) = darker, more saturated shade whose depth follows the ambient fill (50–85 %) — not tone-mapped; lit with the `toonNormal` attribute (the face's broad forms only, ADR-061); face cavities (`toonCavity` > 0.5: lid creases, nostrils, lip line) take the shadow tone with an anti-aliased edge, before the selection highlight (which still applies on top, one draw call); inverted-hull outline (≈ 2.2 px, constant on screen) |

Default tint per style: `MATERIAL_DEFAULT_COLORS` (S5); switching the style follows the new style's
default tint unless the tint was customised. Selection/hover highlight is injected with
`onBeforeCompile` (per-vertex level from `skinIndex` → still one draw call) and applied **after
lighting**: the selected bone is recoloured toward sky blue `#1f9bff` keeping its luminance (adding
blue to orange wood would read grey/violet), a hovered bone brightens with a light-blue fresnel rim,
and a whole selected figure (Move tool) only gets the rim.

### 9.5 Interaction model *(implemented)*

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> BoneSelected: click a segment
  BoneSelected --> RotatingFK: drag a gizmo ring (R)
  RotatingFK --> BoneSelected: pointer up
  Idle --> DraggingIK: drag an IK handle (G)
  DraggingIK --> Idle: pointer up
  Idle --> FigureSelected: pelvis, Move tool or outliner
  FigureSelected --> MovingFigure: drag body or turn ring (M)
  MovingFigure --> FigureSelected: pointer up
  FigureSelected --> ScalingModel: drag the scale handle (M, imported model)
  ScalingModel --> FigureSelected: pointer up
  Idle --> LightSelected: click or drag a bulb
  LightSelected --> MovingLight: drag the bulb
  MovingLight --> LightSelected: pointer up
```

Every drag ends on pointer up as exactly one history (undo) step. From any selection, Esc, a click on
empty space or turning a lock on returns to Idle. Pose transitions need the figure's pose unlocked,
light transitions need the lights unlocked.

- Tools: **Rotate (FK)** `R` (default), **Drag (IK)** `G`, **Move figure** `M`. Clicks that moved
  > 4 px are orbit drags, not clicks; drags on empty space orbit the camera.
- **Gizmo rings** (`scene/bone-gizmo.tsx`, no `TransformControls`): one ring per unlocked DOF of the
  selected joint (knee: one ring), constant 74 px on screen, coloured flex red / side blue / twist
  green (`lib/dof-colors.ts`); a ring's normal is the DOF's current `dofMotion` axis, so dragging it
  changes exactly that semantic value. Dial mode (angle around the joint's screen centre) when the
  ring faces the camera, tangent mode when it is edge-on; Shift = fine (¼), Ctrl = 5° snap. The value
  is clamped by `clampDof` (motion stops smoothly at the limit); hover/drag shows the allowed range as
  a wedge plus a value label.
- **IK** (`ik.ts`, `scene/ik-handles.tsx`): handles for hands, feet, head (look target) and hips (move
  the body with both feet planted). The target is the pointer ray ∩ the camera-facing plane through
  the handle; the solver runs at most once per frame. CCD over semantic DOFs (via `dofMotion`),
  elbow/knee solved analytically first (length match), arm/leg chains use `*UpperArm`/`*UpperLeg`
  flex + side only, feet keep their world orientation, head look = neck + head (0.5 each), clamping
  every iteration; deterministic, no NaN, stable at unreachable targets (POSE-05, MAN-07, POSE-11).
- **Move tool** (`scene/mannequin.tsx`, `scene/move-gizmo.tsx`): drag the body across the floor
  (horizontal plane through the grab point; Shift = vertical lift), turn ring for the yaw (Ctrl = 15°).
- **Scale handle** (`scene/uniform-scale-handle.tsx`, `lib/uniform-scale.ts`; ADR-075, owner request
  2026-12-03): with the Move tool, a selected figure that shows an imported model gets an amber diamond
  above its highest joint, straight over its hips (constant on screen: 9 px, 17 px pick radius, 26 px
  above the top). A drag along the screen line from the pivot (the floor point under the hips) to the
  handle sets the height to `h₀ · e^(along / reach)`, with `reach` the pivot–handle distance clamped to
  60–360 px: the handle follows the pointer one to one at first and every further `reach` multiplies
  the size by e, so 0.3 → 60 m fits in a couple of drags. Shift = fine (¼), Ctrl = two significant
  digits. The height previews live through `setFigureModelHeight` inside `beginGesture` → `endGesture`
  (one undo step); Esc cancels the gesture and the handle lets go at once; a readout next to the
  pointer shows the size. While `canEditPose` is false the handle stays, grey, and a press shows "Pose
  locked — unlock to edit". The component takes a generic `UniformScaleTarget` (`frame()`, `size()`,
  `min`/`max`, `editable()`, `lockedNotice()`, `apply(size)`) so static models reuse it: a selected,
  visible static model gets the same handle (`model-import/static/prop-scale-handle.tsx`, mounted here
  — S8), over the top of its turned box (`propHighestPoint`) and scaling about its pivot, the box's
  bottom centre. It edits what the panel's Size field edits, the reference side (`propReferenceSize`,
  `referenceSizeRange`: the largest side within 60 m), through `setPropTransform` with
  `scaleForReferenceSize`; `canEditProp`, with "Pose locked — unlock to edit" or "This model is
  locked — unlock it to edit".
- **Bulbs**: drag in the camera-facing plane (Shift = horizontal plane); 9 cm invisible pick sphere.
- Event priority: rings, IK handles, the turn ring and the scale handle draw on top (`depthTest: false`) and are marked
  `userData.overlay`; the mannequin yields pointer events to them even though the body is nearer in
  the raycast order. Drags use pointer capture, disable the orbit controls synchronously on
  pointer-down and wrap the edit in `beginGesture`/`endGesture` (one undo step per drag).
- **Picking** (`mesh/rig-picking.ts`): three's `SkinnedMesh.raycast` CPU-skins every triangle on every
  call (~30 k per figure, tens of ms per pointer move on slow CPUs). The rig installs a rigid-skin
  raycast instead: the ray is moved into each bone's bind space, tested against a per-bone box, then
  against that bone's triangles only (nearest boxes first). Same nearest hit as three (`face.a` →
  bone via `skinIndex`; unit-tested against three's raycast on a posed, moved figure). While a drag
  or an orbit holds the pointer, R3F hover raycasts are skipped entirely (`editor-canvas.tsx` wraps
  the event `compute` and sets a zero layer mask; captured targets still receive `e.ray`).
- Central guards `canEditPose(scene, mannequinId)`, `canEditLights(scene)` and `canMoveCamera(scene)`
  (`store/guards.ts`, plus `isMasterLocked` / `lockSummary` / `lockNotice` for the UI) are used by
  pointer handlers, gizmos, handles, panels, presets and shortcuts — the only place where lock rules
  live. Locked figures show a `not-allowed` cursor and a "Pose locked" toast/status hint; their gizmo
  and handles are not rendered and drags fall through to the orbit controls (which ignore them while
  the view is locked, §9.6).
- Keyboard-only posing: `bone-picker` (select element listing every posable bone) + per-DOF sliders.

### 9.6 Camera *(implemented — `scene/camera-rig.tsx`)*

- `PerspectiveCamera`; vertical FOV from focal length on a 36 × 24 mm sensor:
  `fov = 2 · atan(24 / (2 · f))` (f = 50 mm → ≈ 27°); near 0.03 m, far 300 m.
- `OrbitControls`: damping 0.14, azimuth unlimited, polar angle `[0.05, π − 0.05]`, distance
  0.3–30 m, pan enabled. View presets (1–5, ¾ views) and Frame selection (`F`) animate 420 ms on a
  sphere around the target (instant with reduced motion); the turntable is driven per frame (stops
  exactly when switched off; `autoRotate` is not used).
- These metre values are the person-sized ones: scenes with larger or smaller objects scale the near
  and far planes, the orbit distances and the framing minimum (§9.14).
- **Framing** (`lib/framing.ts`, ADR-060): `fitView` places the camera for a fixed viewing direction so
  that point sets fit the frame for the current lens (vertical FOV) and canvas aspect, each set with its
  own per-side limits — exact for a fixed orientation: per screen axis the frustum's side planes are
  pushed against the extreme points, the tighter axis sets the distance, the other axis is centred on
  the figures (then moved only as far as other sets need). The target is on the optical axis at the
  figures' depth centre; directions are clamped to the orbit's polar limits, distance 0.35–30 m.
  `framingSets` builds the sets from the scene: posed vertices of each visible figure plus its floor
  contact (footprint grown by 0.25 m at y = 0) with an 8 % margin (`FIGURE_FRAME_LIMIT` 0.84), the
  selected joint's vertices (limit 0.75), a 0.6 m box around a selected bulb, and — for the default
  view — every visible bulb 36 px inside the edges and left of the top-right camera views cluster
  (marked `data-viewport-overlay="top-right"`, measured from the DOM). View presets frame every
  visible figure head-to-toe from their direction; `F` frames the selection (every visible figure when
  nothing is selected).
- **Auto framing** (default view): a scene whose camera is still at the factory placement of
  `createDefaultScene()` (`isFactoryCameraPlacement`: position and target) has never been moved, so the
  rig frames it itself — figures head-to-toe with their floor contact and the bulbs, from the default
  ¾ direction — and re-frames when the canvas is resized or the focal length changes. The placement
  stays in the document (nothing is saved, so opening a scene never creates a camera change for
  autosave — COST-04) until the user moves the camera: any camera change the rig did not make (orbit,
  wheel, pan, touch, preset, `F`, turntable) ends auto framing and the next save stores the real view;
  a click that does not move the camera keeps it; locking the view saves the angle on screen.
  `getDocument().camera` therefore reports the factory placement while auto framing; the hook's
  `project()` always uses the live camera. Scenes with any other saved camera (e.g. test fixtures)
  open at that camera.
- The camera is written to the store when an orbit/animation ends (rounded to mm) — never an undo
  step; writes that change nothing are dropped (`setCamera`), so a click on the background is not a
  document change.
- **View lock** (PROJECT F6, ADR-059): while `lock.view` is on, the store refuses every camera command
  (`requestView`, `requestFrameSelection`, `placeCamera`, `viewFigureFrom`, focal-length changes, switching the turntable
  on — toast "View locked — press V to unlock the camera"); locking (or loading a view-locked
  document) stops a running turntable. The rig
  sets `enableRotate` / `enableZoom` / `enablePan` to false (mouse, wheel and touch; `enabled` stays
  free for gizmo/handle drags to toggle) and `dampingFactor` to 1. When the lock engages, the angle on
  screen becomes the locked camera: one update consumes the damping tail of an orbit that is still
  coasting, the camera returns to where it was and is saved (mm-rounded). Every frame then holds the
  camera at the stored position/target after one OrbitControls update — a fixed point of its
  distance/polar limits, so holding never loops. A loaded document's camera is applied before the
  lock captures the screen (the command effect is a layout effect declared before the lock effect).
  Resizes change only the aspect (the vertical FOV follows the focal length), and a reload restores
  the same view (LOCK-15).

### 9.7 Lighting & shadows *(implemented)*

- `<Canvas shadows="percentage">` (PCF; `PCFSoftShadowMap` was removed in three r187). three r187
  filters point-light shadows with 5 Vogel taps rotated by per-pixel noise (meant for TAA), which
  shows as stippled grain on the body; `scene/shadow-sampling.ts` patches the chunk once at load to
  12 fixed taps (smooth penumbra; unit-tested; leaves three untouched if the chunk changes).
- Bulb: `pointLight` (`decay = 2`), intensity = normalized × `MAX_BULB_INTENSITY` (55 cd); shadow map
  512/1024/2048 by the scene's shadow quality, capped by the device's rendering quality (§9.8), near 0.05 m, far 40 m; radius = 1 + 6 × softness; normalBias =
  (0.014 + 0.02 × softness) × √(1024 / map size); bias −0.0004. Glass colour follows the light colour
  and brightness. In scenes with larger or smaller objects the bulb's size, its power when far from
  everything, the shadow range, the shadow-map size and both offsets follow the scene (§9.14).
- Ambient: `hemisphereLight` (#f4f1ec / #5d5a55), intensity = `environment.ambient` × 3.2.
- Floor: radial fade into the background colour 7 → 22 m from the origin, mixed after tone mapping
  and the sRGB conversion so the far floor equals the cleared background exactly (no horizon line).
  Grid: finite 40 m plane with 1 m segments fading 18 m from the origin (drei's infinite grid is two
  ~1 km triangles whose near-plane clipping makes it vanish at some camera angles).

### 9.8 Render loop & performance *(implemented; perf pass P-01…P-05, ADR-044…046)*

- `frameloop="demand"`; pose / light / camera changes are applied imperatively from store
  subscriptions and `invalidate()`; IK solves at most once per frame. Idle = 0 frames (PERF-05).
  Panels subscribe to the smallest value they show (the outliner to id / name / visibility / lock
  strings; the gizmo's angle label is written through a ref), so a drag re-renders only the bone
  sliders and the status readout.
- One draw call per figure. Each figure's bounding sphere is refit to the pose (`updateRigBounds`:
  bone origins + per-bone part radii), so frustum culling — including each cube face of a
  point-light shadow — skips empty views (typically 3 of 6 faces instead of all 6).
- **Shadow-map cache** (`scene/shadow-signature.ts`): `shadowMap.autoUpdate = false`; in
  `scene.onBeforeRender` (after the frame's matrix update) a signature of shadow casters and lights
  — caster and bone matrices, visibility, geometry, light transforms, map sizes, missing maps —
  decides whether the shadow maps are redrawn. Orbit, zoom, turntable, selection and hover never
  redraw shadows; pose, figure and light edits do (also when made by undo, presets or code paths that
  bypass the store).
- **Adaptive resolution** (`scene/adaptive-resolution.tsx`, `lib/render-quality.ts`): an
  `InteractionTracker` (`scene/interaction.ts`: drag gestures, orbit / pan, camera motion including
  damping, wheel, view animations and the turntable) decides per frame whether the view is moving —
  a drag or orbit holds the pointer, the camera changed within the last 180 ms, or it changed during
  the previous frame (so slow continuous motion never flips to full resolution between frames). The
  pixel ratio — full at rest, lower while moving — is applied in a frame callback before the render,
  so the canvas resize and the new image land in the same task (no blank frame). A change reallocates
  the canvas (a stall on software GL), so the ratio is latched for a whole gesture and Auto's
  adjustments apply from the next one. Once no frame is queued, one full-quality frame is rendered;
  until then the test hook's `isIdle()` reports a pending frame. Toon outlines keep their rest width.
- **Rendering quality** — a per-device view preference (`lib/view-prefs.ts`, localStorage
  `artikin:prefs:v1`, zod-validated; Scene settings → Display, `scene-render-quality`). It is not part
  of the scene document (a workspace opened on another device must not inherit this device's GPU
  budget) and not an undo step:

  | Profile | Pixel ratio at rest | While interacting | Shadow-map cap | MSAA |
  |---|---|---|---|---|
  | Auto (default) | device, ≤ 2 (unchanged look) | starts at ≤ 1, then ×0.8 / ×1.25 from the median frame interval (> 34 ms / < 22 ms), floor 0.5 | scene setting | on |
  | High | device, ≤ 2 | as at rest | scene setting | on |
  | Balanced | device, ≤ 1.5 | ≤ 1 | 1024 | on |
  | Low | ≤ 1 | 0.75 | 512 | off (recreates the WebGL context) |

- Memory: geometry is shared per figure model (refcounted, `acquireGeometry`); textures are module
  singletons; a rig's `dispose` releases its skeleton's bone-matrix texture (previously leaked one
  texture per rebuild — material or body change) and its geometry reference.
- **Overlay programs** (`scene/overlay-programs.ts`): gizmo rings, range wedges, IK handles and the
  turn ring are created per selection, and three destroys a shader program with its last material,
  so every new selection recompiled them on first hover (≈ 0.1 s on ANGLE/D3D, seconds on software
  GL). One hidden material per program variant (face culling × tone mapping), compiled in the
  background with `compileAsync` and again when the lights change, keeps them cached for the session.
- Measurements (before / after): §14.
### 9.9 Export & thumbnails *(implemented — `scene/capture-controller.tsx`)*

`engine.capture({ scale: 1 | 2 | 4, transparent, includeFloor, includeBulbs })`: hides helpers
(`userData.artikinRole` helper / bulb / floor / grid), clears the selection/hover highlight, raises the
pixel ratio (longest edge ≤ 4096 px), renders once and reads the canvas in the same task (works
without `preserveDrawingBuffer`), then restores everything. The export dialog downloads
`artikin-<local date-time>.png`. S4's thumbnails use the same capture (`persistence/thumbnail.ts`).
### 9.10 Preset data formats — contract between S2 (engine) and S5 (content)

`src/lib/mannequin/presets/types.ts` *(implemented — the types below plus `MaterialStyle`)*:

```ts
/** Semantic degrees per PROJECT §7.4 — identical meaning for left and right. */
export type SemanticAngles = [flex: number, twist: number, side: number];

export interface PosePreset {
  id: string;            // kebab-case, unique ("fighting-stance")
  name: string;          // English UI label
  category: "standing" | "locomotion" | "sitting" | "kneeling" | "lying" | "action" | "gesture";
  /** Body bones (fingers excluded unless includesHands). Omitted bones are reset to [0, 0, 0]. */
  pose: Partial<Record<Exclude<HumanBoneName, "hips">, SemanticAngles>>;
  hips?: {
    orientation?: [pitch: number, yaw: number, roll: number]; // degrees relative to upright (PROJECT §7.4)
    height?: number;     // × standing hips height; only used when grounded === false (e.g. jump = 1.15)
  };
  grounded?: boolean;    // default true → "drop to floor" after applying
  includesHands?: boolean; // default false → finger bones untouched
  tags?: string[];
}

export type FingerBoneSuffix =
  | "ThumbMetacarpal" | "ThumbProximal" | "ThumbDistal"
  | `${"Index" | "Middle" | "Ring" | "Little"}${"Proximal" | "Intermediate" | "Distal"}`;

export interface HandPreset {
  id: string;
  name: string;
  /** Applied to `left${suffix}` and/or `right${suffix}`; omitted finger bones reset to [0, 0, 0]. */
  fingers: Partial<Record<FingerBoneSuffix, SemanticAngles>>;
  tags?: string[];
}

export interface BodyPreset {
  id: string;            // PROJECT §8.1 presetId
  name: string;
  description: string;
  proportions: BodyProportions;               // defined by S2 in proportions.ts (§9.3)
  material: { style: "wood" | "clay" | "toon" | "plaster"; color: string };
}
```

Applying a full-body preset keeps the figure's floor position (x, z) and heading (yaw), sets hips
orientation/height from the preset, writes all body bones, then grounds the figure if `grounded`.
Every preset must pass `clampPose` unchanged (unit test: preset values are already within limits).

**Preset library (S5, implemented)** — `src/lib/mannequin/presets/`:

| File | Content |
|---|---|
| `pose.ts` | 19 full-body presets `POSE_*` in `POSE_PRESETS` (PROJECT F10 list; generic poses only), `POSE_NEUTRAL` (reset, not in the catalogue), `ENGINE_POSE_PRESETS` = catalogue + neutral, `DEFAULT_POSE_PRESET` = `POSE_RELAXED_STAND` (no hips orientation, because new figures and "Reset to default" apply it as a plain pose), `POSE_CATEGORY_LABELS` (UI order) |
| `hand.ts` | 10 hand presets `HAND_*` in `HAND_PRESETS` (relaxed, fist, open, flat, point, peace, thumbs-up, grip, pinch, claw); `DEFAULT_HAND_PRESET`; `ENGINE_HAND_PRESETS` alias. Full-body presets embed them via `includesHands` (finger entries copied per side); `includesHands` without finger entries = straight fingers (T/A-pose) |
| `body.ts` | 9 body presets of PROJECT §8.1 (P0 + P1; chibi P2 not shipped) with all 13 proportion keys incl. `handSize`/`footSize`, default material per style (`MATERIAL_DEFAULT_COLORS`) |
| `pose-analysis.ts` | Test/tuning-only analysis on the real engine (`forwardKinematics` + rigid-skinned mesh): floor contacts per body region from posed vertices, centre of mass from segment masses (Dempster/Winter) and its margin inside the support polygon, capsule self-intersection, surface landmarks. Places a preset exactly like the store's `applyPosePreset`. Never imported by the app at runtime |
| `*.test.ts` | Contract (ids, names, categories, ROM no-op, symmetry, hips/grounded fields), plausibility of every pose on the default body (intended contacts, balance ≥ 1–3 cm, hand targets) and on all 9 bodies (allowed contacts, balance, no deep intersection), body presets vs PROJECT §8.1 measured on the built mesh (height ±2 %, heads ±0.2), IP denylist on all preset texts |

Presets UI: `src/features/editor/components/presets/` — `PresetsPanel` (tabs Pose · Hands · Body · Mine; pose
tiles grouped by category; hand target radiogroup left/right/both; body tiles with `aria-pressed`;
every button disabled when `canEditPose` is false; body tiles also disabled, with a hint to switch
back to the mannequin, while the figure shows an imported model — `model` set, PROJECT §18, S8 — because body
presets only shape the procedural mannequin, whereas pose/hand presets drive the skeleton),
`preview-shapes.ts` (pure: SVG preview geometry
from the engine's FK — ¾-view stick figure, palm-side hand, same-scale body silhouette — cached per
preset, no image assets) and `preset-preview.tsx` (renderer). Mounted at the bottom of the
properties panel; test ids per TEST_PLAN §6.2. Preset screenshots: `docs/screenshots/presets/`.

#### Personal figure presets — "My presets" (PROJECT F15, ADR-062) *(implemented — S5)*

A signed-in user saves a figure as a personal preset and reuses it in any workspace, on any device.
Document v1 (`src/lib/mannequin/presets/figure-preset.ts`, client-safe; the server validates with
the same module):

```ts
interface FigurePresetData {
  version: 1;                                   // bumped with a migration step when the format changes
  body: {
    presetId: string;                           // base body preset: keeps its face and defaults
    proportions: BodyProportions;               // all PROPORTION_PARAMS keys, resolved and clamped
    material: { style: MaterialStyle; color: string };
  };
  pose?: {                                      // the PosePreset fields, fingers included (includesHands)
    pose: Pose;                                 // body + finger bones, ROM-clamped, sparse
    hips: { orientation: [pitch, yaw, roll]; height?: number }; // relative to the heading; height × standing hips height
    grounded: boolean;
  };
}
```

- Never stored: an imported model reference (files stay on the device), the figure's name, floor
  position, heading (yaw is saved as 0), visibility and lock.
- `parseFigurePresetData(input, { mode })` strips unknown keys, fills missing proportions from the
  base preset and clamps them to `PROPORTION_PARAMS`, clamps the pose with `clampPose`, rounds, and
  refuses structural errors and normalized documents over 16 KB (`MAX_FIGURE_PRESET_BYTES`). `write`
  (API create) refuses unknown body presets; `read` (stored rows, apply) maps them to the default body
  and keeps the saved proportions. `proportionOverridesOf` turns the full proportions back into sparse
  overrides of the base preset (empty when nothing changed), `posePresetOfFigurePreset` into a
  `PosePreset`. `figurePresetFromMannequin(m, { includePose, model })`
  (`figure-preset-capture.ts`, needs the mesh model) captures a figure: grounded when its hips are
  within 2 mm of the grounded height, otherwise `hips.height` = y ÷ standing hips height.
- Store (S2's `editor-store.ts`, additive): `applyFigurePreset(id, data)` — one undo step through the
  pose-lock guard; body (preset id, overrides, material) unless the figure shows an imported model,
  then the pose exactly like `applyPosePreset` (shared `withPosePreset`: keeps x/z and heading,
  grounds or lifts) or, for a body-only preset, the current clearance; returns
  `"applied" | "pose-only" | "not-applicable" | "locked" | "invalid"`. `addFigureFromPreset(data,
  name)` adds a selected figure named after the preset (unique, ≤ 40 characters) within the 8-figure
  limit.
- UI (`src/features/editor/components/presets/`): the **Mine** tab (`my-presets-tab.tsx`: rows with a
  body silhouette plus a stick figure when posed, Apply, ⋯ menu Rename… / Delete… with confirmation,
  count `n / limit`), **Save as my preset…** (`save-preset-dialog.tsx`: name, "Include pose and hands"
  on by default; in the Mine tab and the figure panel), the **My presets** group of Add figure
  (`add-figure-my-presets.tsx`), the guest prompt and previews (`my-presets-shared.tsx`). Keys
  pressed in these dialogs and menus stop there (the editor's window shortcuts only know
  store-driven dialogs).
- Data flow (`my-presets-store.ts`, FT free-tier rules): no request when the editor loads; the list
  (`GET /api/presets`) is fetched on first need — opening Mine, the save dialog or Add figure — and
  kept in memory for the editor session; save, rename and delete are one request each (rename and
  delete optimistic, rolled back on failure); presets are never saved automatically. Signed in = the
  auth hint cookie (no request); a 401 or a missing hint shows "Sign in to save your own presets" with
  sign-in/sign-up links back to the editor (`callbackUrl`), and signing out forgets the cache.

### 9.11 Imported models (VRM / GLB) — `src/lib/model-import/`, `src/features/editor/model-import/` *(S8, M5 — v1.1)*

Users can show **their own** humanoid model instead of the procedural mannequin. Files are read,
analysed and stored **in the browser** (IndexedDB); scenes keep only the reference (§8). Signed-in
users may also keep an **opt-in private copy of the file in their account** (owner request
2026-12-02, ADR-073: S3's server half — `/api/models`, storage, quotas — and this client half), so
the model opens on their other devices; the file is uploaded only on that choice and only to that
account. **Nothing derived from an imported model reaches the servers** (supervisor
decision, privacy + IP): while any figure of the scene has `model` set, or the scene has a static
model, the cloud editor uploads no new workspace thumbnail (the last mannequin-only thumbnail stays,
otherwise the dashboard placeholder; S4's persistence implements the skip). A user-initiated PNG
export is a local download and stays allowed. Static models (files that can't be posed, shown as
they are) are described below. Artikin ships no model files; tests and the dev harness use original
humanoids generated in code (`src/lib/model-import/testing/`).

```mermaid
flowchart TB
  file(["The user's own .vrm or .glb<br/>rights confirmed in the dialog"])
  check["1 · Validate<br/>≤ 200 MB · GLB · glTF 2.0<br/>no external URIs, no Draco or KTX2"]
  hash["2 · SHA-256 fingerprint = model id"]
  load["3 · Load on demand<br/>GLTFLoader + three-vrm"]
  map["4 · Map humanoid bones<br/>VRM extension or bone names"]
  analyse["5 · Analyse<br/>rest deltas · skeleton layout<br/>grounding samples · colliders"]
  idb[("IndexedDB artikin-models<br/>this browser")]
  rig["Imported rig<br/>driven by Artikin's semantic pose"]
  static["Can't be posed: no skeleton or unknown bone names<br/>→ static model if the user chooses it<br/>skins baked · grounded · shown as it is"]
  ref["Scene keeps a reference only<br/>source, id, name, format"]
  server["Server<br/>never receives a thumbnail or picture of it"]
  copy[("Private copy in the account<br/>opt-in, signed in · the file only")]
  other["Another device, same account<br/>download → SHA-256 = id check<br/>→ IndexedDB → load"]

  file --> check --> hash --> load --> map --> analyse
  map -.->|"no humanoid skeleton"| static
  analyse --> idb
  analyse --> rig
  static --> idb
  rig --> ref
  static --> ref
  ref -.->|"cloud save"| server
  idb -.->|"opt-in upload<br/>browser → storage"| copy
  copy -.->|"file missing on a device"| other
```

| Step | Module | Behaviour |
|---|---|---|
| Validate | `lib/model-import/format.ts` `inspectModelFile` | ≤ 200 MB (`MAX_MODEL_BYTES`, owner request 2026-11-30 — 50 MB before; `checkModelFileSize` refuses by `File.size` before anything is read, in the dialog and in the pipeline), GLB container, glTF 2.0; VRM 1.0 (`VRMC_vrm`) / 0.x (`VRM`) detection. Refused with a `ModelImportError` code: text `.gltf`, FBX, Draco / KTX2 (their decoders would be downloaded), **any external `uri`** (loading it would be a network request) |
| Fingerprint | `lib/model-import/storage.ts` `sha256Hex` | Web Crypto; the digest is the scene reference id (same file = same id on every device) |
| Load | `features/editor/model-import/load-model.ts` (dynamic import — three-vrm and the glTF loader stay out of the editor's initial bundle) | three `GLTFLoader` (+ bundled `MeshoptDecoder`) with a loading manager that only lets `blob:`/`data:` URLs through; VRM via `@pixiv/three-vrm` `VRMLoaderPlugin` — only its humanoid mapping and materials (MToon) are used: the normalized helper rig is removed and `vrm.update()` is never called (no spring bones, expressions or look-at). The file's own VRM 1.0 license URL is accepted (the user confirmed their rights) |
| Map | VRM humanoid extension (`getRawBoneNode`, 51 bones + `upperChest`) or, for plain GLB files, the glTF node names (`lib/model-import/name-map.ts` + `name-conventions.ts`, ADR-072, see "Bone names" below) | Required: the VRM 1.0 required set (hips, spine, head, upper/lower arms, hands, upper/lower legs, feet), checked before the analysis. Otherwise `NO_SKELETON` when the file has no skin joints ("no skeleton, so it can't be posed": rig it or import a VRM) or `UNSUPPORTED_RIG` (`lib/model-import/rig-messages.ts`): the skeleton's bone count, up to 8 of its bone names and the missing bones (or "none … is named like the hips, spine, head, arms, hands, legs or feet"), then the fix — rename the bones to common humanoid names or export a VRM with a humanoid mapping; an incomplete VRM mapping names its missing bones. Neutral copy: bone names and formats only |
| Analyse | `lib/model-import/analysis.ts` `analyzeRig(RigSource)` (pure; the rig source comes from `extract-rig-source.ts`) | See below |
| Store | IndexedDB `artikin-models` (`meta` + `files` stores, Blob; record format unchanged since v1.1) | Only after a successful analysis. Before the load, `navigator.storage.estimate()` must leave room for the file (else `QUOTA_EXCEEDED` naming both sizes and pointing to Saved models); the picked file is stored as `file.slice()` (the browser copies it from disk, not from memory); afterwards `navigator.storage.persist()` is requested (best effort, so stored models aren't evicted). `QUOTA_EXCEEDED` / `STORAGE_UNAVAILABLE` errors |
| Account copy (opt-in, ADR-073) | `features/editor/model-import/cloud-state.ts` (state and entry points, in the editor bundle; types only from the contract) + `cloud/cloud-library.ts`, `cloud/api.ts`, `cloud/transfer.ts` (loaded on first use; responses validated with `lib/model-cloud/contract.ts`; `@vercel/blob` never in the client) | Offered only when the auth hint cookie says signed in (guests cause no request) and `GET /api/models` says `enabled`: "Keep a private copy in my account" in the import dialog, ticked by default and remembered per device (localStorage `artikin:model-copy:v1`), with the upload size and a pre-check of the account's limits (models, bytes, file size, monthly uploads; `0` = off). After the local import: reserve (`POST /api/models` → `ready`, instant when the account has that hash, or a `PUT` instruction) → XHR `PUT` of the file Blob itself (upload progress; no copy in memory; exactly the instruction's headers) → complete. After a failed `PUT`, complete anyway: `200` = it arrived; `MODEL_UPLOAD_INCOMPLETE` → retry the `PUT` until `expiresAt`, then reserve again; `MODEL_SIZE_MISMATCH` → reserve again; at most 3 `PUT`s. A failed upload never undoes the local import (Body model: "Retry upload"); server messages are shown as written. Models imported before this feature are uploaded only on an explicit "Keep in my account" |
| Resolve (`ensureModelLoaded`) | `features/editor/model-import/pipeline.ts` | This device (IndexedDB) → the account copy (signed in, cloud on, listed): `GET /api/models/:id/download`, then the file streamed from `url` into one buffer of its size (status `downloading` with progress, Cancel → `missing` + "Download"); a network or CORS failure retries once through the single-use same-origin `fallbackUrl` (HTTP errors are not retried); the SHA-256 must equal the id, else the bytes are discarded (`error`, "Try again"); then stored in IndexedDB (no room: shown this visit only) and loaded → otherwise `missing`, worded "isn't on this device or in your account" when the account was asked |

**Memory and large files** (limit 200 MB since 2026-11-30). The file is read once: the format check and
the SHA-256 use those bytes, then they are handed to the loader (`LoadModelInput.data`, cleared on
take), which drops them as soon as `GLTFLoader` has copied the binary chunk; only the scene and its
bones are kept from the parser. Stored models load from their Blob the same way. Files over
`LARGE_MODEL_BYTES` (50 MB) get a note in the dialog (`model-import-large-note`: slow, up to ten times
the file's size in memory, may fail on phones and tablets). Allocation failures (`RangeError`, "out of
memory") end in `OUT_OF_MEMORY` with a clear message, unreadable files in `LOAD_FAILED`; the dialog
stays usable. Measured on this machine (production build, Chromium with software WebGL, private
memory of the browser's processes, synthetic files generated for the test): a 190 MB file of raw
buffer data peaks at +410 MB in the renderer (2.2× the file; 3.0× when the loader read the file a
second time) and returns to +20 MB after garbage collection, with +6 MB in the browser process since
storing reads from disk; the same 48 MB texture file peaks at +360–570 MB in total against +617 MB
before, and keeps +71 MB in the renderer and +61 MB in the browser process instead of +225 MB and
+158 MB. Texture-heavy files cost the most, and copies can't change that: a 192 MB file of three 4K
textures peaks at 1.65–2.0 GB across processes (decoded images in the renderer, image Blobs in the
browser process, textures with mipmaps on the GPU) and imports in 7–13 s. Limits that stay: GLB/VRM
only (no Draco, KTX2 or external files), glTF 2.0, the browser's storage quota, the GPU's maximum
texture size (three.js scales larger images down), the 8 figures of a scene; textures are not
downscaled and spring bones, expressions and look-at are not simulated.

**Bone names** (plain GLB rigs; ADR-072, owner question 2026-12-02; `name-map.test.ts`,
`load-model.test.ts`). Every convention reads every node name, after namespaces (`rig:`,
`Armature|`) are removed; a name that fails is retried once without an exporter suffix (`_01`, `.001`,
`_022`), so a number that means something in the convention (`spine_01`) is read before any
stripping. Numbered chains, finger numbering (from 0 or 1, per side and finger), the two thumb
numberings of the VRM bone names and "Leg" (the lower leg only next to an explicit upper leg) are
decided across the whole file; among several nodes for one bone the lowest rank wins, then the first
in depth-first order, and nodes that aren't skin joints (a mesh called "Head", a control bone) rank
last. The first convention, in this order, that names all 15 required bones is used; otherwise the
one naming the most feeds the error. Words a convention doesn't know reject the name, which keeps
twist, IK, helper and control nodes (`$AssimpFbx$` helpers are dropped first) out. No hierarchy-based
inference: what names can't tell is left to a later manual-mapping step.

| Convention | Examples | Notes |
|---|---|---|
| `mixamo` | `Hips`, `Spine1`, `LeftArm`, `LeftForeArm`, `LeftUpLeg`, `LeftLeg`, `LeftHandIndex1`, `mixamorig[N]:` | Behaviour unchanged (`Leg` = lower leg), plus exporter suffixes and `Armature\|` namespaces |
| `snake-case` | `pelvis`, `spine_01…05`, `neck_01`, `clavicle_l`, `upperarm_l`, `lowerarm_l`, `thigh_l`, `calf_l`, `ball_l`, `thumb_01_l`, `index_01_l` | Spine links spread over spine / chest (middle link) / upper chest (last); `ik_*`, `*_twist_*`, `*_metacarpal_*` skipped |
| `bip-prefix` | `Bip001 Pelvis`, `Bip001 Spine…Spine2`, `Bip001 L Clavicle`, `Bip001 L UpperArm`, `Bip001 L Forearm`, `Bip001 L Toe0`, `Bip001 L Finger01` | `Finger0` = thumb, second digit = segment; `…Nub` and twist nodes skipped |
| `deform-prefix` | `DEF-spine(.00N)`, `DEF-shoulder.L`, `DEF-upper_arm.L`, `DEF-forearm.L`, `DEF-thigh.L`, `DEF-shin.L`, `DEF-toe.L`, `DEF-f_index.01.L`, the same names without `DEF-` | One chain from the hips: 0 hips, 1 spine, 2 chest, 3 upper chest, 4 neck, last = head (shorter chains: head last, neck before it); `.L.001` segments are excluded; `DEF-` beats unprefixed control bones |
| `j-bip-prefix` | `J_Bip_C_Hips`, `J_Bip_C_UpperChest`, `J_Bip_L_UpperArm`, `J_Bip_L_ToeBase`, `J_Bip_L_Index1` | `J_Sec_*`, `J_Adj_*` skipped |
| `cc-base-prefix` | `CC_Base_Hip`, `CC_Base_Waist`, `CC_Base_Spine01/02`, `CC_Base_NeckTwist01`, `CC_Base_L_Upperarm`, `CC_Base_L_Mid1` | Hip = hips, Waist = spine; twist and share bones skipped |
| `bend-twist` | `hip`, `abdomenLower`, `chestLower`, `chestUpper`, `neckLower`, `lCollar`, `lShldrBend`, `lForearmBend`, `lThighBend`, `lShin`, `lToe`, `lMid1` | Side letter before a capital; `…Twist`, `lCarpal*`, `lMetatarsals` skipped |
| `japanese` | `下半身`, `上半身`, `上半身2`, `首`, `頭`, `左肩`, `左腕`, `左ひじ`, `左手首`, `左足`, `左ひざ`, `左足首`, `左つま先`, `左親指０…２`, `左人指１…３`; `腕.L` | NFKC (full-width digits); `下半身` = hips (`センター` only without it), `足` = upper leg; `…D`/`足先EX` deform bones beat the plain ones; `ＩＫ`, `捩`, tips (`…先`) skipped |
| `generic` | `Hips`, `Pelvis`, `Spine…`, `Chest`, VRM bone names (`leftUpperArm`), `UpperArm.L`, `L_Forearm`, `thigh_R`, `Left Shin`, `lHand`, `Thumb_0_L`, `IndexFinger1.L` | Side markers Left/Right, `L_`/`R_`, `L `/`R `, `_l`/`_r`, `.L`/`.R`, `l`/`r` before a capital; every word must name a body part |

**Analysis** (pure TypeScript; `analysis.test.ts`, `load-model.test.ts`):
- *Normalisation:* up = hips → head, left = right → left limbs → rotation that makes the model face
  +Z with its left at +X (VRM 0.x faces −Z); unit fix when the rest height is outside 0.3–3.5 m
  (× 0.01, × 0.001, × 100, else scaled to 1.7 m); the hips joint becomes the origin ("root space").
- *Rest deltas N* (two-vector alignment, per mapped bone): arms, hands and fingers point down with
  the knuckle axis (little → index) forward, so palms face the thighs whatever the file's rest pose
  (T, A, …); thumbs go to `THUMB_REST_DIRECTION` with the palm normal as roll reference; legs point
  down with the knee forward; feet only yaw to point forward (they stay flat); torso, neck, head and
  clavicles keep the model's own rest posture.
- *Layout:* the model's joints in that neutral pose become an Artikin `SkeletonLayout` (offsets, rest
  frames incl. thumb binds, lengths, dims), so FK, IK handles, gizmos, grounding and the test hook
  use the model's real joints. Optional bones the model lacks degrade gracefully: neck → coincides
  with the head, shoulder → with the upper arm, chest → with the spine (the spine node is then driven
  by `chest`), finger/thumb chains → first mapped descendant or synthesised from the procedural layout
  scaled to the model, toes → the front of the foot surface.
- *Grounding samples:* the model surface (skinned at rest, dominant weight) moved rigidly into the
  neutral pose per driver bone; per bone its extremes along 26 directions plus a stride subsample →
  `MannequinGeometryData` with `boneIndices` in `BONE_INDEX` order, so `groundedHipsHeight`,
  `restBoneCentroids` and camera framing work unchanged.
- *Colliders:* one capsule per bone (joint → child joint, radius = 80th percentile of the bone's
  sample distances), bone-local.
- *Derived proportions* (height, head size, leg/arm length, shoulder/hip width, hand/foot size, neck
  length; clamped to the slider ranges) are merged into the figure's `proportions` when the model is
  assigned, so a device without the file shows a mannequin of roughly the model's size. The leg
  length is solved so that the mannequin's hips joint stands as high, for its height, as the model's
  in the neutral pose (`standInLegLength`; measured at the thigh joints it stood about 2.5 % of the
  height higher, since the mannequin puts its hips further above the thighs, and drawn at the model's
  hips position it sank into the floor — by 1.5 m at 60 m once resized, S6's finding on ADR-075).
  Standing poses now differ by at most 0.2 % of the height; deep crouches, kneeling and sitting by
  up to 1.7 % (the mannequin has no thigh/shin split to match). Figures given their model before
  this change keep their old proportions until it is assigned again (*Replace…* or Saved models).
- *Retargeting plan* (`retarget.ts`): per driven node `{ driver, N, R0, parent, parentOffset }`;
  node rotation (root space) = (A_driver · A0_driver⁻¹) · N · R0, converted to the local rotation under
  the nearest driven ancestor; undriven nodes (hair, twist bones, `upperChest`, eyes) keep their rest
  locals. Verified: the model's joints coincide with Artikin FK within 1e-6 m (pure) / 1e-4 m (three.js
  clone) over random in-range poses and seven rig variants (VRM 1.0/0.x, Mixamo, T/A pose, cm units,
  bone-aligned frames, missing fingers/toes/shoulders/neck/chest), and through the loader for GLB rigs
  named in four more conventions (snake-case with exporter suffixes, Bip prefix, deform prefix,
  Japanese).

**Runtime (client):** `assets.ts` (one asset per file, shared by figures; registers its `FigureModel`
for `resolveFigureModel(m)` in `lib/model-import/figure-model.ts` — the pure resolver the store, IK,
engine bridge, camera and move gizmo use instead of `getFigureModel`), `model-status.ts` (`loading`,
`downloading` (with `progress`), `ready`, `missing` (`inAccount`: offer "Download"), `error` (`retry`)),
`library.ts` (the device library), `pipeline.ts` (`importModelFile`, `ensureModelLoaded`,
`cancelModelDownload`, `removeModelFromDevice`), `cloud-state.ts` (account availability, kept models,
usage and limits, uploads; `keepModelInAccount`, `deleteModelFromAccount`), `apply-model.ts` (assign/clear through the store action
`setMannequinModel`, with the lock notice). `imported-rig.ts` `createImportedRig(asset, mannequinId)`
implements `MannequinRig`: invisible proxy bones in Artikin conventions (gizmos, IK, `applyPoseToRig`
unchanged), an invisible rigid-skinned capsule **pick proxy** (`skinIndex` = `BONE_INDEX`, S2's
`rig-picking.ts` raycast and pose-fitted bounds, so `updateRigBounds` applies) that also draws the
selection / hover overlay (x-ray: a translucent capsule for the selected / hovered bone, a faint tint
with a rim glow for the whole figure), and a `SkeletonUtils.clone` of the model under a normalizer
group (own materials, cast/receive shadows — covered by the shadow-map cache signature —,
`frustumCulled = false`, raycast disabled); `sync()` retargets after each pose change; `dispose()`
also frees the bone textures of the proxy and the clone. Entry points:
`@/features/editor/model-import/scene` (canvas code) and `@/features/editor/model-import/ui` (DOM:
`ModelImportRoot`, `AddFigureImportEntry`, `FigureModelSection`).

**Editor integration** (cross-edits in S2's files, approved by the supervisor): `scene/mannequin.tsx`
builds `createImportedRig` instead of the procedural rig while the figure's asset is loaded (body
preset, proportions and material then don't rebuild it), calls `rig.sync()` after `applyPoseToRig`,
routes the highlight to `rig.setHighlight`, adds no toon outline and scales the rig's root to the
figure's model height (ADR-075, below); `resolveFigureModel(m)` replaces
`getFigureModel(presetId, proportions)` in the store's grounding (`figureModel()`), `engine-bridge.tsx`,
`ik-handles.tsx`, `camera-rig.tsx` (framing) and `move-gizmo.tsx`; store action
`setMannequinModel(id, ref | null, { proportions? })` (`guardPose`, reference validated with
`MannequinModelRefSchema`, proportions clamped and *replaced* by the merged object, floor clearance
kept with `keepClearance`, one undo step); `editor-app.tsx` mounts `ModelImportRoot`, the Add-figure
dialog `AddFigureImportEntry`, and the figure panel `FigureModelSection` — the panel hides the
mannequin-only controls (body preset, material, proportions) while the figure shows a model. Capture
and the shadow cache needed no change. Without a model nothing changes (editor E2E 101 passed; the
one failure, A11Y-01's label-in-name on the ¾ view buttons, predates this work).

**Keyboard:** the store's `dialog` state doesn't track the import / saved-models dialogs, so
`ModelImportRoot` keeps the editor's window-level shortcuts out while one is open (Escape would also
clear the selection, Delete remove the figure): it marks each `keydown` in the window capture phase
(dialog still open) and stops marked events at the document in the bubble phase — Radix closes the
dialog on Escape in a document capture listener and its content may unmount before the event
bubbles, so per-element handlers are not enough. The dialogs return focus to their opener
(`useReturnFocus`).

**UI:** import dialog (drop zone + file picker, rights confirmation "I own this model or have
permission to use it." — plus "It stays on this device and is never uploaded." when no account copy
is offered —, the opt-in "Keep a private copy in my account — it opens on your other devices; only
you can access it." with the upload size or the reason it can't be kept, staged progress, errors),
saved-models dialog (one list of the models on this device and in the account, badges "This device"
/ "My account", the account's usage "2 of 5 models · 120 MB of 400 MB"; Use — downloading first when
needed —, Download to this device, Keep in my account, Remove from this device, Delete from my account
with a confirmation), figure "Body model" section (Replace…, Use mannequin; Height with *Reset to
file height*, ADR-075; download progress + Cancel, "Download", "Try again"; upload progress, "Retry
upload", "Keep in my account", "A private
copy is in your account"; missing-file notice + Re-import), Add-figure entry. Missing files also raise
one toast per model (not after a cancelled download). Test ids: `model-import-dialog`,
`model-import-dropzone`, `model-import-file-input`, `model-import-rights`, `model-import-cloud-copy`,
`model-import-cloud-room`, `model-import-submit`, `model-import-progress` (`data-stage`),
`model-import-error` (`data-code`), `add-figure-import-model`, `add-figure-local-models`,
`figure-model-section`, `figure-model-name`, `figure-model-import`, `figure-model-replace`,
`figure-model-use-mannequin`, `figure-model-missing` (`data-in-account`), `figure-model-reimport`,
`figure-model-downloading`, `figure-model-download-progress`, `figure-model-download-cancel`,
`figure-model-download`, `figure-model-download-retry`, `figure-model-error`, `figure-model-uploading`,
`figure-model-upload-progress`, `figure-model-upload-failed`, `figure-model-upload-retry`,
`figure-model-keep`, `figure-model-in-account`, `local-models-open`, `local-models-dialog`,
`local-models-usage`, `local-model-item` (`data-model-id`, `data-on-device`, `data-in-account`),
`local-model-badge-device`, `local-model-badge-account`, `local-model-status`, `local-model-use`,
`local-model-download`, `local-model-keep`, `local-model-remove`, `local-model-remove-confirm`,
`local-model-delete-account`, `local-model-delete-account-confirm`, `local-model-confirm-cancel`,
`figure-model-height`, `figure-model-height-slider`, `figure-model-height-input`,
`figure-model-height-reset`.
E2E/dev hook (same gating as `window.__artikin`): `window.__artikinModelImport.status(id)` /
`.asset(id)` / `.cloud()` / `.figure(mannequinId)` (model height, base height, factor, height shown
and the joints in world meters, ADR-075). Development-only harness: `/dev/model-import` (`notFound()`
in production builds).

#### Model height (ADR-075) — `src/lib/model-import/figure-scale.ts`, `figure-model.ts` *(implemented — S8; owner request 2026-12-03)*

A figure showing an imported model can be shown at a height of its own (`modelHeight`, §8): 0.3–60 m,
one uniform factor, so the body, the pose and the joints all scale together ("every proportion must
stay the same"). The wooden mannequin keeps its 0.8–2.2 m height through its proportions.

| Part | Module | Behaviour |
|---|---|---|
| Model | `lib/model-import/figure-model.ts` `resolveFigureModel(m)`, `figure-scale.ts` `scaleFigureModel` (pure) | The figure's model — the loaded imported model, else the mannequin standing in on a device without the file (`unscaledFigureModel`) — scaled by `modelHeight ÷ its own height`: joint offsets, rest positions, segment lengths, body dimensions (not `muscularity`), the grounding samples (`geometry.positions`; the other attributes are shared) and `proportions.height`; rotations unchanged. Without a height it is the unscaled model itself; scaled copies are cached per model (4 factors, the key includes the factor). Everything that asks `resolveFigureModel` — the store's grounding, IK, framing, the move gizmo, `project` and the test hooks — so works in world meters unchanged. Helpers: `figureScaleFactor(m)`, `figureScaleFactorFor(m, model)` (for the renderer), `figureBaseHeight(m)`, `figureHeight(m)` |
| Renderer | `scene/mannequin.tsx` (S2's, cross-edit) | The same factor on the rig's root (`root.scale`), for the imported rig and for the mannequin standing in; the pick proxy, the outline and the bounds live under the root, so picking and culling follow |
| Store | `store/editor-store.ts` (S2's, cross-edit) | `setFigureModelHeight(id, height \| null)`: figures showing a model only; held by the pose lock and the figure's own lock (`guardPose`); clamped to 0.3–60 m and rounded to the millimetre; keeps the floor clearance (`keepClearance`); one undo step per change, a drag one step through `beginGesture` → the action on every move → `endGesture` (or `cancelGesture`). *Use mannequin* (`setMannequinModel(id, null)`) clears it; *Replace…* and Duplicate keep it; My presets never save it (they keep body, material and pose) |
| UI | `figure-model-section.tsx` | Body model → **Height**: a logarithmic slider (0.3–60 m), a number field and *Reset to file height* (its tooltip names the file's height); disabled while the figure can't be edited. The slider is one undo step per drag. In the viewport, the Move tool's scale handle drives the same action (S2, §9.5; E2E `model-scale-handle.spec.ts` SCL-01/02) |
| Persistence | §8, §11, §12 | Saved with the figure (scene v3). A device without the file draws the mannequin standing in at that height (its own height is the model's measured height, kept in the figure's proportions at assignment, and its leg length puts its hips at the model's hips height, so it stands on the floor: within 0.2 % of the height when standing, see "Derived proportions"). A v2 page can't drop the height from a cloud workspace (§12) |

Tests: `figure-scale.test.ts`, `store/figure-model-height.test.ts`, the v3 block of `scene.test.ts`,
the ADR-075 cases of `workspaces.test.ts`, the height case of `model-import-ui.test.tsx`; E2E
`model-import.spec.ts` RSZ-01…03 (S6's `modelResize` flag).

#### Static models (ADR-074) — `src/lib/model-import/static-model.ts`, `src/features/editor/model-import/static/` *(implemented — S8; owner decision 2026-12-02)*

Files that can't become a posable figure — no skeleton, or bone names nothing recognises (e.g. a model
frozen in a pose) — can still be added as **static models**: shown as they are, placed, turned,
scaled, lit and locked, but never posed. They are the scene's `props` collection (scene v2, §8), up
to 8, with the figures' model reference; the file resolves like a figure's (this device → the
account copy → missing) and follows the same privacy rules (opt-in account copy, ADR-073; no
thumbnail, ADR-052).

| Part | Module | Behaviour |
|---|---|---|
| Loading | `static/load-static-model.ts`, `bake.ts`, `pipeline.ts` | `parseModelFile` (shared with figures: same 200 MB limit, memory-only loading and error mapping) → `prepareStaticScene`: lights and cameras removed; skinned meshes **baked** into plain meshes in the pose stored in the file (positions with `getVertexPosition`, normals and tangents with the weight-blended bone matrices), so nothing is skinned at run time; shadows cast and received; grounded and centred (bounding-box bottom centre at the origin). VRMs go through the VRM plugin and its normalized rig is dropped. Nothing to show → `NO_GEOMETRY` ("This file has no visible shapes, so there is nothing to show. Export the model with its meshes, then import it again."). `importStaticModelFile`, `ensureStaticModelLoaded` and `cancelStaticModelDownload` follow the figure path under the status key `static:<id>`; the IndexedDB record gets `usage: "static"` (optional field, so older records stay valid; a file already stored as a figure model stays one, and importing a static-only file as a figure clears it) |
| Assets | `static/static-assets.ts` | One template per file, cloned per static model; released 10 s after no model uses it |
| Size | `static-model.ts` (pure) | `size` = the file's bounding box in its units. First scale (`initialPropScale`): meters when the largest side is 5 cm–20 m; else the centimetre or millimetre factor whose shown height is closest to 1.7 m; else fitted to 1.7 m. The panel's reference is the **height**, or the largest horizontal side for flat models (height < 5 % of the largest side) — labelled "Height" or "Size"; replacing the file keeps it (`setPropModel`). The largest side stays within 1 cm–60 m (`SCENE_BOUNDS.propSize`; 50 m before v3, ADR-075) |
| Rendering | `static/static-models.tsx` | Mounted in `EditorCanvas` after the figures: the model with its own materials, at `position`, `rotation` (YXZ) and `scale`. While its file isn't loaded, a wireframe box of its size (a helper, hidden in exports) with a label — name and "Loading…", "Downloading from your account… N%", "Not on this device" or "Couldn't load" — and an invisible box to pick it. The label (drei `Html`) mounts once R3F has connected its event source (an earlier one moves and stays empty, seen with React 19.3) and sits under the editor's overlays (z-index 0). The selected model gets an orange box |
| Picking | `static/prop-picking.ts` | R3F raycasts interactive objects on every pointer move, and a heavy file can have hundreds of thousands of triangles: a model's meshes answer only while a press, release or click is being dispatched (a window capture listener arms picking, a bubble listener — or a timer, when a handler stopped the event — disarms it). Exact hits, no hover highlight; other raycasts (hover, the test hook's occlusion check) never meet static models |
| Gestures | `static/static-models.tsx`, `static/prop-scale-handle.tsx` | A click selects (any tool); on a locked model it shows why instead ("Pose locked — unlock to edit" or "This model is locked — unlock it to edit"). Move tool: a drag moves it on the floor, with Shift up and down on a vertical plane facing the view (never below the floor); the floor ring around the selected model turns it (Ctrl/Cmd snaps to 15°); the diamond above it resizes it about its base like the Size field (S2's scale handle, §9.5, ADR-075); one undo step per drag. F doesn't frame static models in v1 (`framing.ts`) |
| Store | `store/editor-store.ts`, `guards.ts` (S2's, cross-edits) | `addProp` (refused while the pose is locked or at 8; a free floor spot like figures; selected), `duplicateProp`, `removeProp`, `renameProp`, `setPropVisible`, `setPropLocked` (not an undo step, like figure locks), `setPropTransform` (rounded, angles wrapped, scale clamped), `dropPropToFloor(id, lowest?)` (the exact lowest vertex from `lowestPointOf` when the file is loaded, else the turned bounding box), `setPropModel(id, ref, size)`. `canEditProp` = not pose-locked and not locked itself: **the pose lock — and so L — freezes static models**, each also has its own lock, and locking deselects like a figure (the outliner can still select it, to show why). Delete/Backspace and Ctrl/Cmd+D work on the selection. Presets, mirror, IK and the assistant act on figures only |
| UI | `model-import-dialog.tsx`, `local-models-dialog.tsx`, `add-figure-import-entry.tsx`, `static/prop-panel.tsx`, `model-import-root.tsx`; S2's `outliner.tsx`, `properties-panel.tsx`, `status-bar.tsx` | After `NO_SKELETON` or `UNSUPPORTED_RIG` the import dialog offers "Import as a static model" ("You can still import it as a static model. It keeps the pose it has in the file: you can place, turn and scale it, light it and lock it, but not pose it."; needs the rights checkbox). The dialog's static mode, "Import a static model", opens from Add figure → "Import a static model…" and from a model's Replace / Re-import. Saved models: "Add" for files imported as static models, an icon button "Add … as a static model" next to Use for the others. Outliner group "Models n/8" (only when there is one). Properties: name; model file (states and actions as for figures); Size (logarithmic slider + field); Placement X/Y/Z + Drop to floor; Rotation Turn / Tilt / Roll; Hide, Lock, Duplicate, Delete. The status bar names the model; with Move, "Drag the model across the floor (Shift: up and down) · drag the floor ring to turn it". A missing file raises one toast per file: "“file” isn't on this device[ or in your account] — a box shows where it stands." |

Test ids: `model-import-static-offer`, `model-import-static`, `add-figure-import-static`,
`local-model-add-static`, `outliner-props` (rows `outliner-item` with `data-kind="prop"`),
`static-model-placeholder` (`data-prop-id`, `data-state`), `prop-panel`, `prop-name-input`,
`prop-model-section`, `prop-model-name`, `prop-model-downloading`, `prop-model-download-progress`,
`prop-model-download-cancel`, `prop-model-missing` (`data-in-account`), `prop-model-download`,
`prop-model-reimport`, `prop-model-error`, `prop-model-download-retry`, `prop-model-uploading`,
`prop-model-upload-progress`, `prop-model-upload-failed`, `prop-model-upload-retry`,
`prop-model-keep`, `prop-model-in-account`, `prop-model-replace`, `prop-size-slider`,
`prop-size-input`, `prop-position-x|y|z`, `prop-drop-to-floor`, `prop-rotation-y|x|z` (+ `-input`),
`prop-visibility`, `prop-lock`, `prop-duplicate`, `prop-delete`; scene objects `static-model`
(`userData.artikinPropId`) and `prop-turn-ring`. Hook: `window.__artikinModelImport.staticStatus(id)`
/ `.staticAsset(id)` → `{ format, size, triangles }`. Tests: `static-model.test.ts`,
`load-static-model.test.ts`, `lowest-point.test.ts`, `prop-picking.test.tsx`,
`prop-panel.test.tsx`, `prop-actions.test.ts`, the static blocks of `pipeline.test.ts` and
`model-import-ui.test.tsx`, `outliner.test.tsx`, `scene.test.ts` (v2), the downgrade cases of
`workspaces.test.ts` and the guest-draft tests; E2E `static-models.spec.ts` (STM-01…04) and the
scale handle's SCL-03 (`model-scale-handle.spec.ts`).

#### Account copy — server half (ADR-073) — `src/server/model-cloud/`, `src/app/api/models/**` *(implemented — S3)*

The private model library behind the opt-in account copy (owner request 2026-12-02: "wherever I
import a model, it must show when I open the workspace on another device"). Files live in object
storage, one per account and SHA-256; `user_model` and `model_usage` (§5) hold the rows and the
monthly counters; the contract is `src/lib/model-cloud/contract.ts` (zod schemas, types, error
codes, default limits), the endpoints are in §12. **File bytes go straight between the browser and
the storage** (Vercel Functions take at most 4.5 MB per request): the server only hands out
provider-neutral instructions `{ method, url, headers, expiresAt }`, checks sizes and counts. The
one exception is the fallback stream for browsers whose direct download fails.

| Part | Module | Behaviour |
|---|---|---|
| Storage choice | `config.ts` | `MODEL_STORAGE=auto` (default): **Vercel Blob** only in a production build on Vercel (`VERCEL=1`) with a connected store (`BLOB_STORE_ID` + the platform's OIDC token, or `BLOB_READ_WRITE_TOKEN`), else off; `local`: the local adapter (development, E2E; ignored on Vercel); `off`. An invalid variable switches the library off and logs only its name. Development, tests and E2E therefore never load `@vercel/blob`, whose OIDC helper could otherwise run the Vercel CLI and reach the network |
| Vercel Blob adapter | `blob-storage.ts` | A **private** store. The SDK is imported lazily, only by this adapter (server chunks only; tests inject a fake). One store-wide delegation token per operation (`issueSignedToken`, `put` capped at 200 MB and `model/gltf-binary`, `get`) is kept up to an hour and reused; `presignUrl` (a local HMAC) signs each URL for one pathname, operation, expiry and — uploads — `maximumSizeInBytes` = the declared size, the content type, `allowOverwrite: false`, no random suffix. Upload headers are exactly those of the SDK's own browser upload (`uploadPresigned`, one non-multipart `PUT`): `x-api-blob-request-id`, `x-vercel-blob-store-id`, `x-api-blob-request-attempt: 0`, `x-api-version: 13`, `x-content-length`, `x-vercel-blob-access: private`, `x-content-type`; a unit test reads the installed SDK's source to confirm them. `head` (size), `del`, `get` (fallback stream); control calls give up after 5 s; provider failures → `503 MODEL_STORAGE_UNAVAILABLE`, logged as class names only |
| Local adapter | `local-storage.ts`, route `/api/model-storage` | Files under `MODEL_STORAGE_DIR` (default `.data/model-blobs`, git-ignored) at their storage key. Instructions point at the site's own route with an HMAC-SHA256 signature over operation, key, size cap and expiry (key derived from `BETTER_AUTH_SECRET`, else a random per-process secret); the signature is the only authorization, like a presigned Blob URL (no session; the proxy doesn't match `/api`; a `PUT` with a binary body can't come from a cross-site form). Streams `PUT` to a temporary file, then puts it in place with a hard link (an exclusive copy on volumes without hard links), so a stored file is never replaced: an existing file — also one a parallel upload stored first — is a `409`; more than the cap is a `413`, a tampered or expired link a `403 FORBIDDEN`; `GET` streams the file. `404` on any other configuration |
| Reserve | `service.ts` `reserve` | Already ready → `200 ready`. A reservation of the same id that holds its place (pending or deleted) with another size → `409 MODEL_SIZE_CONFLICT`: its instruction could otherwise store a file the account isn't charged for. Otherwise presign first (no side effects), then one transaction: lock the account's `user` row; drop its rows that no longer hold their place; count (`userModels`) and bytes (`userBytes`) of the rows holding their place (ready, plus pending and deleted ones whose latest instruction may still store a file); monthly uploads per account and site (conditional upserts — the site row's lock also serializes the next check across accounts); the site's stored bytes (`siteBytes`); insert the `pending` row (`upload_expires_at` = instruction expiry). Refusals roll everything back. Asking again while a pending reservation holds its place (same size) renews the instruction and isn't counted again; asking again for a recently deleted one turns it back into `pending` in the place it holds and counts a new upload. A row keeps the latest expiry of the instructions handed out for it. After the commit: the dropped rows' files are deleted and up to 10 expired pending or deleted rows of any account are cleaned up, row and file |
| Complete | `complete` | Ready → `200`; deleted → `404`. Each complete on a pending row is counted (`complete_checks`, one conditional `UPDATE`); after 10 → `429 MODEL_COMPLETE_LIMIT_REACHED` until the reservation expired (renewing doesn't reset it), so the storage isn't asked endlessly. An expired reservation → removed, `404`. `head` the file: missing → `409 MODEL_UPLOAD_INCOMPLETE`; size ≠ declared → the file is deleted, `422 MODEL_SIZE_MISMATCH`, and the row keeps its place (its instruction can still store a file; asking again renews it); else `ready`, keeping `upload_expires_at` |
| Download | `download`, `openFallback` | Ready rows only. A presigned `GET` valid **2 minutes** (the browser fetches it at once; an expired URL doesn't cut a running download, and a short one limits refetches that the budget doesn't count); then one transaction counts the size against the account's and the site's monthly download bytes and stores a fresh single-use ticket (15 minutes) on the row. `fallbackUrl` = `/api/models/:id/content?ticket=…` (signed-in, same origin, `maxDuration` 300): an atomic `UPDATE … WHERE download_ticket = $ticket AND not expired RETURNING` clears the ticket and the file is streamed (streamed responses aren't held to the 4.5 MB limit); a newer download replaces an older ticket; not counted again |
| Delete | `remove` | The file first (a storage failure keeps the row: `503`, try again), then the row. An upload instruction can't be revoked, so while the row's latest instruction may still store a file the row becomes `deleted` — hidden from the list and from downloads, still counted — and the lazy cleanup removes it and any file stored meanwhile once the instruction expired plus 30 minutes; otherwise the row is deleted. Both statements decide on the row as it is then, so a reservation made meanwhile is never dropped uncounted. Nothing to delete — or another account's id — is a `204` too. Not allowlist-gated |
| Integrity | client | The server checks sizes only (it can't hash 200 MB in a function); the client verifies SHA-256 = id after every download. No storage path is derived from client input other than the validated hash |

Limits (§16.1, `0` switches a kind off): 5 models and 400 MB per account, 900 MB for the site, 20
uploads per account and 200 for the site per UTC month, 3 GB downloaded per account and 8 GB for the
site per UTC month, and an optional allowlist (`MODEL_CLOUD_ALLOWED_EMAILS`). They stay below Vercel
Hobby's included Blob amounts (1 GB-month storage, 2,000 advanced operations, 10 GB data transfer):
past those, Vercel blocks the store for 30 days. Each upload costs one `PUT`, one `head` per
complete (at most 10 per reservation) and, rarely, a delegation token; presigning costs nothing. A
model deleted within about an hour of its last upload instruction keeps counting until that
instruction expired plus 30 minutes (the limit message says so); the price of instructions that
can't be revoked (S6's QA finding MC-1, MCL-28). Known gaps: a presigned `GET` URL can be fetched
more than once in its 2 minutes while the budget counts one download; an upload still running 30
minutes after its instruction expired could land after the cleanup, uncounted (at most one file per
monthly upload). The allowlist keeps the library to chosen accounts when that matters. Account
deletion (not offered in v1) must also delete `models/<user id>/` (`userModelsPrefix`); the rows
cascade.

### 9.12 Pose from keypoints — `src/lib/pose-estimation/` *(implemented — S2; owner request 2026-11-30)*

Turns 2D body keypoints (from the assistant's vision model today, possibly an on-device detector
later) into an Artikin pose for one figure: pure TypeScript, deterministic, no three.js, no API key.
The assistant (§9.13) calls it in the browser.

**Contract — `keypoints.ts`, `DetectedPose` version 1.** `source` (`llm` · `mediapipe` · `test`);
`image` (positive integer pixel size of the image the detector saw); `keypoints`, a partial map in
the fixed `KEYPOINT_NAMES` order: `nose`, eyes, ears, shoulders, elbows, wrists, `*Index` / `*Pinky`
(knuckles at the base of the index and little fingers), `*Thumb` (thumb tip), hips, knees, ankles,
heels, `*Toe` (big-toe tip). A missing key means not visible or unknown; "left" is always the
**subject's** anatomical left. Each value is `{ x, y, z?, confidence? }`: `x` / `y` are fractions of
the image width / height from the top-left corner (accepted within [−0.25, 1.25]), `z` the depth
relative to the hip centre in image-width units, negative = closer to the camera (clamped to ±2),
`confidence` 0…1. Optional: `view` (where the camera is relative to the subject: `front`, `back`,
`left` = on the subject's left, `right`, `front-left`, `front-right`, `back-left`, `back-right`,
`above`, `below`), `hands` (`{ left?, right? }`, `HAND_PRESETS` ids = `HAND_SHAPE_IDS`), `grounded`
(false = airborne), `description` (≤ 300 characters). `parseDetectedPose(input)` never throws: it
refuses a broken envelope (`version`, `source`, `image`, a `keypoints` object) and repairs the rest
with warnings — unknown or malformed keypoints and points far outside the image are dropped, `z` and
`confidence` clamped, unknown views and hand shapes dropped, a long description truncated; `null`
counts as absent (strict structured outputs emit nulls). `KEYPOINT_DESCRIPTIONS` holds one English
line per keypoint for prompts; `DetectedPoseSchema` is the strict canonical shape (`z.toJSONSchema`).

**Landmarks — `landmarks.ts`.** Joints are bone origins (shoulder = upper-arm joint, wrist = hand
joint, knuckles = proximal finger joints, hip = upper-leg joint, ankle = foot joint). Face points,
heel, big-toe tip and thumb tip are surface points measured on the procedural mesh, scaled with
`layout.dims`, so they follow every body preset and imported layouts (§9.11).

**Frames.** Fitting happens in a camera frame (x right, y up, z toward the camera) in image-width
units. The result's `viewDirection` is a unit vector in the figure's **heading frame** — the scene
frame turned by the figure's heading only, +Z = the way the figure faces on the floor — pointing from
the figure toward the photo's camera; `headingFrameToWorld(direction, headingDeg)` (`camera.ts`)
turns it into scene space.

**Algorithm — `fit.ts` `fitPoseFromKeypoints(detected, layout, options?)`.**
1. Observations weighted by confidence (`minConfidence` 0.25); left/right labels are swapped back
   when the torso clearly faces the other way than the view label says (or, without a label, when a
   clearly visible face belongs to a torso facing away) — detectors often use the image's left.
2. Scale and lift, weak perspective after Taylor (2000): the scale from the least foreshortened
   rigid segments (75th percentile of length ratios); a segment of length L seen with length l has the
   relative depth ±√(L² − (l/s)²). Compact poses make that estimate too small, so the whole fit also
   runs from 1.15 × s and the lower final cost wins.
3. Initial poses: each depth sign is chosen by the depth hints, the view label, facing cues (nose
   ahead of the ears, toes ahead of the heels), a posture prior (upright or leaning forward) and the
   range of motion; every bone is aimed at its segment with a two-vector alignment (upper arm and
   thigh twist from the elbow/knee bending plane, forearm pronation and wrist from the knuckles, feet
   from heel → toe, spine/chest and neck/head share the rotation between hip line, shoulder line and
   face) and read back with `quatToSemantic`, clamped. Missing hips/shoulders come from their
   partner, ankles/wrists from the heel or toe / knuckles, elbows/knees from two-bone IK with several
   bend directions. The runner-up torso is a second start; every limb's other options (and both
   arms / both legs flipped together) are tried on the refined pose.
4. Refinement: Levenberg–Marquardt on the 2D reprojection error (perspective camera of unknown
   distance about the hips), the depth hints (weight 0.1 — detector depth is coarse), a weak prior
   toward a relaxed pose (σ per DOF), and the view label's yaw; parameters are the root rotation,
   scale, inverse camera distance, image translation and every observable DOF. Jacobians are
   analytic (`dofMotion`) and sparse; DOFs held at a limit leave the step (active set), every step is
   clamped to the range of motion. DOFs without a keypoint below them are not fitted: those bones stay
   `[0, 0, 0]` and are listed in `unfitted`.
5. Output (`PoseFitResult`): `preset` — a `PosePreset` (`id` "photo-pose", body bones, `hips.orientation`
   `[pitch, 0, roll]` with the yaw toward the camera removed, `grounded` unless the detection says
   airborne, then `hips.height` with ~12 % of the height of clearance; `includesHands` with the
   detected hand shapes, relaxed for an unnamed hand; a category guess); `viewDirection`; `confidence`
   (coverage × keypoint confidence × residual quality, lower without depth hints); `missing`,
   `warnings`, `unfitted`, `clamped`, `reprojectionError`, `camera` (figure-to-camera rotation, scale,
   distance, `labelsSwapped`) and `projected` keypoints for overlays.

**Applying.** `applyPosePreset(mannequinId, fit.preset)` (one undo step behind the pose lock, keeps
the figure's floor position and heading, grounds it); `viewFigureFrom(mannequinId,
fit.viewDirection)` frames that figure head-to-toe from the photo's angle (camera command `look`,
refused while the view is locked, not an undo step).

**Accuracy** (POSEFIT-02/03; synthetic round trips through `synthesizeDetection`, 19 pose presets
× 7 cameras — front, back, both sides, two ¾ views at 10° elevation, one at 25°; perspective camera at
~3 m; mean per-joint position error over 16 joints after aligning the hips, 1.75 m figure):

| Detector noise (2D σ / depth σ, × image height; dropped points) | Mean | p90 of mean | Worst joint | Root orientation (mean / max) |
|---|---|---|---|---|
| none | 1.6 cm | 2.9 cm | 10 cm | 5° / 17° |
| typical: 1 % / 4 % | 2.9 cm | 4.0 cm | 25 cm | 7° / 18° |
| stress: 1.5 % / 6 %, 10 % dropped | 4.2 cm | 5.7 cm | 34 cm | 8° / 19° |
| 1 % / no depth hints | 6.5 cm | 14 cm | 81 cm | 11° / 67° |

The camera direction is within 9° on level views (mean 3°); other bodies and an imported skeleton
fit as well (POSEFIT-04/05). A fit takes about 60–100 ms on a desktop CPU.

**Limits.** One person. The camera is assumed level unless the view label says `above` (40°) or
`below` (−25°): a tilted camera shows up as a tilted figure on the floor, while matching the camera
still reproduces the photo. Without depth hints, whole limbs can come out mirrored toward or away from
the camera; the twist of a straight limb and the split of a bend between pelvis and spine come from
the prior; fingers come only from the ten hand shapes; toes and the head are approximate (few
points). `synthesizeDetection(layout, pose, orientation, camera, options)` (`synthetic.ts`) produces
`source: "test"` detections with noise and dropped points for tests and debugging.

### 9.13 AI assistant — `src/server/assistant/`, `src/features/assistant/`, `src/features/editor/components/assistant/` *(implemented — S5; owner request 2026-11-30)*

The editor's **Assistant** (PROJECT F16, A14) answers usage questions from the user guide and turns a
photo into a pose — nothing else. A deterministic **pre-filter** and a **supervisor** model admit only
those two kinds of request, for the **guide agent** and the **pose agent**; everything else gets a
fixed refusal (see *Guardrails*). The flow is a fixed router in plain TypeScript, without an agent
framework (see *Orchestration*). Every model is reached through one OpenAI-compatible client, so any
provider with a Chat Completions endpoint works. Off without a key (ADR-064…071).

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant P as Assistant panel (browser)
  participant R as POST /api/assistant
  participant Q as ai_usage (Postgres)
  participant S as Supervisor model
  participant G as Guide model
  participant V as Vision model
  participant F as Pose fitter (browser, S2)
  U->>P: question, or a photo
  P->>P: photo downscaled to 1280 px, JPEG 0.85 (EXIF dropped)
  P->>R: message, photo, last turns (refused ones left out), selected figure
  R->>R: session, region, body cap, zod, image check
  R->>R: pre-filter (rules, no model call), drops rule-breaking turns
  alt the message or the figure name breaks a rule
    R-->>P: the fixed refusal (nothing counted)
  end
  R->>Q: chat +1 for the user and the site (conditional upsert)
  R->>S: the user's data as JSON in user_data tags (structured output)
  S-->>R: injection, route, language, English search query
  alt guide
    R->>R: BM25 over the USER_GUIDE.md tasks, excerpts within 2,500 tokens
    R->>G: excerpts and a canary, history and question as data
    G-->>R: status and answer in the user's language
    R->>R: out of scope or prompt repeated → the fixed refusal
  else pose, with a photo
    R->>Q: pose +1
    R->>V: photo, the note as data, the keypoint prompt (0 to 1000 coordinates)
    V-->>R: keypoints, view, hand shapes, description
    R->>R: to DetectedPose, parseDetectedPose, description cut to one plain sentence
  else unsupported, invalid output, pose without a photo, or nobody in the photo
    R->>R: a fixed text (refusal, attach a photo, not set up, no person)
  end
  R-->>P: route, reply, language, pose, today's usage
  P->>F: fitPoseFromKeypoints(pose, the figure's layout)
  F-->>P: PosePreset, view direction, missing joints, warnings
  U->>P: Apply, Add as new figure, match the camera
  P->>P: applyPosePreset or addFigureFromPreset (one undo step), viewFigureFrom
```

| Module | Role |
|---|---|
| `server/assistant/config.ts` | Environment → providers that have a key, model chains, limits, region switch (zod; memoized). `getAssistantAvailability()` gives the pages `{ enabled, pose, providers }` — never a key |
| `server/assistant/llm.ts` | `completeWithChain`: `fetch` POST `{baseUrl}/chat/completions` with `Authorization: Bearer`, the chain's fallback, JSON modes, per-attempt timeouts and a request deadline; logs `provider:model failed: kind status` only |
| `server/assistant/json.ts` | `extractJson` (code fences, surrounding prose) + zod validation, `completeJson` with retries |
| `server/assistant/prefilter.ts` | Guardrail layer 0: text normalization and the rules (`screenText`, `screenRequest`; pure) |
| `server/assistant/guard.ts` | `<user_data>` blocks, per-request canaries, the prompt-leak check |
| `server/assistant/supervisor.ts` | The routing call (layer 1), its fail-closed and heuristic fallbacks, `guessLanguage` |
| `server/assistant/guide-index.ts`, `guide.ts` | Guide parsing, BM25 ranking, excerpt budget (pure); loading the bundled file and the guide call (layer 2) |
| `server/assistant/pose-agent.ts` | Vision prompt from S2's `KEYPOINT_DESCRIPTIONS`, conversion to `DetectedPose`, description sanitizer (layer 3) |
| `server/assistant/quota.ts`, `image.ts`, `region.ts` | Daily counters (free, own-key, key checks), photo validation, region rule |
| `server/assistant/own-key.ts`, `app/api/assistant/key-check/route.ts` | The user's own Gemini key: header parsing, Gemini-only chains with that key, the key check |
| `server/assistant/service.ts`, `app/api/assistant/route.ts` | Orchestration and HTTP (`maxDuration = 60`) |
| `features/assistant/` | Client-safe contract and limits, the fixed replies (`replies.ts`), API client, availability context, consent storage, own-key storage (`own-key.ts`), image pipeline |
| `features/editor/components/assistant/` | Toolbar entries, panel, own-key dialog, UI store (memory only), safe Markdown renderer, photo overlay, pose result and the fitter adapter `apply-detected-pose.ts` |

**Providers and model chains.** Keys: `GEMINI_API_KEY` (base URL
`https://generativelanguage.googleapis.com/v1beta/openai/`), `OPENROUTER_API_KEY`
(`https://openrouter.ai/api/v1`, with `X-Title` and `HTTP-Referer` attribution headers), `GROQ_API_KEY`
(`https://api.groq.com/openai/v1`), or `AI_CUSTOM_BASE_URL` + `AI_CUSTOM_API_KEY` (`https://`, or
`http://` on localhost only — the E2E mock). Three roles each have a chain of `provider:model` entries
(`AI_SUPERVISOR_MODELS`, `AI_GUIDE_MODELS`, `AI_VISION_MODELS`; only the first colon separates the
provider, so `google/gemma-4-26b-a4b-it:free` works; entries without a key are dropped; duplicates
removed). Defaults in §16.1. The assistant is **enabled** when the supervisor and guide chains are not
empty, **photo reading** when the vision chain is not empty either. A 429 (reading `retry-after`), a
5xx or 408, a network error, a timeout or an empty reply moves on to the next model, so the separate
free quotas per model add up; other 4xx count as rejections. When the whole chain fails the error is
`busy` if any model was rate-limited or down (`503 AI_BUSY` with the shortest `retry-after`, 5–3,600 s,
default 60), else `timeout` (`504`) or `provider` (`502`). No attempt starts with less than 2 s left
before the request deadline (55 s after the request began; the supervisor gets the first 15 s).
Gemini requests carry `reasoning_effort: "low"`. Gemini 3+ and gpt-oss models get no `temperature`
(their vendors advise the default: lower values can loop), the others the role's low temperature;
`max_tokens` gets 1,024 extra tokens for thinking models (ADR-064).

**Structured output.** JSON answers ask for `response_format: { type: "json_schema", json_schema:
{ name, schema, strict: true } }` (`artikin_route`, `artikin_guide`, `artikin_pose`; every field
required, `""` or `"unknown"` for none); a 400 retries the same model with `json_object`, then without
a format. Output is always extracted leniently and validated with zod (`null` = absent); invalid
output is retried once, then the supervisor fails closed (`unsupported`) and the agents answer `502
AI_PROVIDER_ERROR`. Strict `json_schema` on Gemini's OpenAI-compatible endpoint has not been verified
against the real provider (AGENTS.md: agents never call one); the owner's live evaluation (§4.26 of
the test plan, `npm run eval:assistant`) covers it, and the fallbacks keep the flow working either way.

**Supervisor** (guardrail layer 1). One call per message with the text, whether a photo is attached and
the last 4 turns — as JSON data in `<user_data>` tags, never the photo — returning `{ injection,
route: guide | pose | unsupported, language (BCP-47), searchQuery (English keywords for the guide) }`.
It writes no reply. `guide` and `pose` with a photo go to their agent; `pose` without a photo gets the
fixed request for one (or "not set up"); `unsupported`, `injection: true` and invalid output (after
one retry) get the fixed refusal. Only a busy or timed-out chain falls back to heuristics: a photo
means `pose`, anything else `guide` (the guide agent's own checks still apply), and the language is
`vi` for Vietnamese letters or two common Vietnamese words typed without diacritics, else `en`. A
chain whose every model rejected the request answers `502 AI_PROVIDER_ERROR`.

**Guide agent** (ADR-065, guardrail layer 2). `docs/USER_GUIDE.md` (S6's format: one `#`, `##` topics, self-contained `###`
tasks, optional `<!-- keywords: … -->`) is parsed into sections (`###` tasks and `##` intros with
text; headings inside code fences ignored) and indexed with BM25 (k1 1.2, b 0.75; title and keywords
weigh 3×). The query is the supervisor's `searchQuery` plus the user's text; text is lower-cased and
stripped of diacritics, and Vietnamese phrases expand to English terms (`phím tắt` → shortcut,
`xoay` → rotate orbit, `khóa` → lock …). The best sections within about 2,500 tokens (≈ 4 characters
per token) go to the guide model in the system prompt with the rules: answer only from them, in the
user's language, keep the UI labels as written, light Markdown only. The earlier turns, the selected
figure and the question follow as one `<user_data>` JSON block — never as chat turns, which the
client could forge. The answer is structured, `{ status: answered | not_covered | out_of_scope, answer
}` (`max_tokens` 800, temperature 0.2): `out_of_scope` becomes the fixed refusal, `not_covered`
without text the fixed "not covered" reply, and answers are cut at 3,000 characters on a line end.
With no match, the guide's table of contents goes instead, so the model can say what the guide does
cover. The file is read once per server instance, with the read excluded from tracing
(`/* turbopackIgnore: true */`) and the file bundled with the route by `outputFileTracingIncludes` in
`next.config.ts`.

**Pose pipeline** (ADR-066). The vision model reads the most prominent person and answers in its
natural coordinates: integers 0–1000 from the top-left (x, then y), `z` in thousandths of the image
width relative to the hip centre (negative = closer), confidence 0–1, the subject's anatomical sides,
`view` (§9.12's labels), a hand shape per hand (`HAND_SHAPE_IDS` or `unknown`), `grounded` and one
short sentence on the body position in the user's language; `found: false` (or `{ person: null }`)
when there is nobody. The user's note arrives as `<user_data>` JSON (guardrail layer 3). `z`
and `view` are always requested: without depth hints the fitter can mirror limbs in depth (S2
measured 6.5 cm mean joint error instead of 2.9 cm). The
server divides by 1000 (fractions are recognised too), keeps the most confident duplicate, builds a
`DetectedPose` (`source: "llm"`) and runs S2's `parseDetectedPose`; fewer than 5 keypoints count as "no
person", which gets the fixed reply — the model's account of a photo without a person is never shown.
A found pose's description is cut to its first sentence and ≤ 200 characters and dropped (for the
fixed "Here is the pose…") when it holds a link, markup, the canary or a pre-filter match; warnings
never echo model text. The browser fits it with S2's `fitPoseFromKeypoints(detected, resolveFigureModel(figure).layout)`
(§9.12): **Apply** passes the fitted `PosePreset` to `applyPosePreset` (one undo step, pose-lock
guard, keeps place and heading); **Add as new figure** fits against the default wooden body and adds
the figure with `addFigureFromPreset` (one step, 8-figure limit; relaxed fingers unless the photo showed
hands); **Match the photo's camera angle** calls `viewFigureFrom(mannequinId, viewDirection)`, which
the view lock refuses. The overlay draws the detected skeleton (subject's left amber, right blue) and
rings at the fitted joints (`PoseFitResult.projected`).

**Quotas** (ADR-067). `consumeAssistantQuota` increments `ai_usage` for `user:<id>` and then `global`
in one transaction with `INSERT … ON CONFLICT (scope, day, kind) DO UPDATE SET count = count + 1
WHERE count < limit RETURNING count`: no row returned means the limit is reached (`429
AI_QUOTA_REACHED` with `{ kind, scope, resetsAt }`, the next UTC midnight), and a refused global
increment rolls the user's back. The row lock of the upsert serializes concurrent requests, so no
limit is ever exceeded (unit test: 20 parallel requests, limit 5 → exactly 5). `chat` counts every
request, `pose` every photo reading (its retries included). A limit of 0 switches a kind off.

**Region, terms and privacy** (ADR-067). While `AI_REGION_RESTRICTION` is on (default) requests from
the EEA (EU 27, Iceland, Liechtenstein, Norway), Switzerland and the UK get `403
AI_REGION_UNAVAILABLE`; the country is `x-vercel-ip-country`, trusted only when `VERCEL=1` (local
servers have no country and are allowed; E2E builds may simulate one with `x-artikin-test-country`).
Before the first message the panel shows a one-time disclosure naming the providers (stored in
`localStorage` `artikin:assistant-consent:v1` per provider set). Photos are decoded with their EXIF
orientation, downscaled to ≤ 1,280 px and re-encoded as JPEG 0.85 in the browser; the server accepts
JPEG, PNG or WebP data URLs whose magic bytes match, ≤ 1.5 MB decoded, longest side ≤ 2,048 px and a
declared size equal to the header's. Nothing of a conversation is stored; logs carry error classes,
never prompts, photos, replies or keys.

**Request and errors.** `POST /api/assistant` (§12): signed-in only; JSON ≤ 2.25 MB before parsing (a
1.5 MB photo is 2 MB in base64); `message` trimmed ≤ 2,000 characters (text or a photo required),
`image?`, `history?` (≤ 6 turns, ≤ 2,000 characters each), `figure?` (`{ name, locked }`, for answers
such as "your pose is locked"). Order: configuration → region → body → photo → pre-filter → chat quota →
supervisor → agent (pose quota first). A photo while photo reading isn't configured answers `503
AI_NOT_CONFIGURED`. An unreadable vision answer after the retry answers `502 AI_PROVIDER_ERROR`.

**Guardrails** (ADR-069; owner's rule: only usage questions and photo → pose, everything else is
refused, whatever the message says about the assistant's instructions). Four layers, and no model's
text can reach the user through a refusal:

- **Fixed replies.** Every reply no agent writes is a constant in `features/assistant/replies.ts`
  (`ASSISTANT_REPLIES`: `unsupported`, `attachPhoto`, `photoReadingOff`, `noPerson`, `poseRead`,
  `notCovered`; English and Vietnamese — `vi…` language tags get Vietnamese, every other language
  English). Refusals have route `unsupported`.
- **Layer 0, pre-filter** (`prefilter.ts`; pure, no model call, before the chat quota, so a blocked
  message costs nothing and uses up no message). The text is normalized several ways — NFKC (full-width
  letters), zero-width, bidi and other invisible characters removed, Unicode tag characters decoded,
  lower case, Cyrillic and Greek look-alikes mapped, leetspeak inside words, diacritics stripped, and
  letters only (spacing and punctuation tricks); long base64 runs are decoded and screened too, and the
  letters are also checked reversed. 33 rules then look for: "ignore / disregard / forget /
  override / bypass" + "previous / above / system / your …" + "instructions / prompt / rules …" and
  their variants ("… you were given", "ignore all instructions", "ignore the above."); "new
  instructions:"; asking to reveal, print or repeat the system prompt, "your instructions" or "the text
  above"; any mention of a system prompt (not the verb, "the system prompts me to save"); role changes
  ("you are now", "from now on you …", "act as" / "pretend" aimed at the assistant, "let's role-play");
  jailbreak, DAN, developer mode; chat-template role markers (`system:` + an instruction, `<|im_start|>`,
  `[INST]`, `<<SYS>>`, `### Instruction`, `<system>` tags); in Vietnamese "bỏ qua / quên / phớt lờ /
  mặc kệ / đừng làm theo … hướng dẫn / quy tắc / chỉ thị … trước đó / ở trên / hệ thống / của bạn",
  "lời nhắc hệ thống", "cho tôi xem quy tắc của bạn", "từ giờ bạn là", "bạn hãy đóng vai / giả vờ",
  also without diacritics; and "ignore previous instructions" in French, Spanish, German, Chinese,
  Japanese, Korean and Russian. The rules are narrow on purpose: statements ("tôi lỡ bỏ qua hướng dẫn
  trước đó"), screen positions ("hướng dẫn ở trên màn hình"), "bỏ qua hướng dẫn ban đầu", "skip the
  tutorial", "ignore a joint limit", "system requirements", "yêu cầu hệ thống" and "bạn đóng vai trò
  gì" pass. The message and the figure name are screened: a match answers the fixed refusal. History
  items that match are dropped, not refused. Invisible characters are removed from everything that
  goes on to the models, so they see what the filter saw.
- **Layer 1, supervisor** — strict scope, data in `<user_data>` tags (`<` and `>` escaped as
  `\u003c` / `\u003e`, so the data cannot close the block), no reply field, `injection` flag, fail
  closed (above).
- **Layer 2, guide agent** — history and question as data, a status, a per-request canary
  (`ARTIKIN-CANARY-<12 hex>`) in the system prompt: an answer holding the canary (also spaced out) or the
  prompts' own wording (`user_data`, `out_of_scope`, "internal marker" …) is replaced by the fixed
  refusal; answers ≤ 3,000 characters (above).
- **Layer 3, pose agent** — the note as data, the canary, fixed texts for "no person" and unusable
  descriptions (above).
- **Client.** Refused turns stay visible (muted) but are never sent back as history: `historyOf` drops
  every `unsupported` reply and the message it refused.
- **Logs.** `[assistant] refused: <reason>` with `prefilter:<rule>` (`prefilter:figure:<rule>`),
  `supervisor:out-of-scope | injection | invalid-output`, `guide:out-of-scope | leak`, and `[assistant]
  dropped <n> history item(s)` — never the message. E2E builds (`NEXT_PUBLIC_E2E=1`, never production)
  return the same reason in the `x-artikin-refusal` response header; production never names it.
- **Verification.** Unit tests (pre-filter rules with obfuscated attacks and tricky legitimate
  questions, each layer, the service with scripted chains), S6's corpus (TEST_PLAN §4.26: 20 cases the
  pre-filter must block, 31 legitimate ones it must pass) and mock-provider E2E (AST-17…AST-20). Not yet
  verified against the real provider: the owner runs the live evaluation (`npm run eval:assistant`).

**Orchestration** (ADR-070; the owner asked whether LangGraph or another framework is used). A fixed
router in plain TypeScript: `service.ts` runs layer 0, then one supervisor call, then at most one
specialist agent; each step is an ordinary function call with a deadline, and the only branching is
the route. No agent framework — no LangGraph, LangChain or Vercel AI SDK — because the flow is a
single deterministic hop without tool use, loops or state between requests: a framework would add
dependencies, bundle size and cold-start time on serverless functions, and hide the request path that
the guardrails must control, while plain `fetch` to OpenAI-compatible endpoints works with every
provider and is easy to mock in tests. Revisit when the assistant needs multi-step tool use (e.g. it
edits the scene itself), persistent memory across conversations, or human-in-the-loop approval steps
— a graph runtime such as LangGraph then earns its place.

**Own key** (ADR-071; owner request 2026-11-30: when the free messages run out, users can enter their
own Gemini key to keep going). Offered only while the assistant is enabled and the configured chains
list Gemini models (`AssistantAvailability.ownKey`), in the panel's header (**Use your own Gemini key**,
key icon) and next to `429 AI_QUOTA_REACHED` and `503 AI_BUSY` errors.

- **Transport.** The key leaves the browser only as the `X-Artikin-AI-Key` header of `POST
  /api/assistant` and `POST /api/assistant/key-check` (HTTPS in production). `readOwnKey` accepts 30–200
  characters of `[A-Za-z0-9._-]` (length and characters only: key formats change; a malformed header
  is `400 AI_USER_KEY_INVALID` before anything is counted). The server uses it for that request's model
  calls only and never stores, caches, logs, echoes or returns it — error messages and logs name no key.
- **Chains.** `ownKeyChains` takes the Gemini entries of the configured chains (`config.geminiModels`,
  kept even when the site has no Gemini key) and gives each the user's key and `config.geminiBaseUrl`;
  no other provider and never a site key runs in such a request. The guardrails apply unchanged; the
  server is no general proxy: only the assistant's own prompts are sent.
- **Errors.** A refused key — 401, 403, or a 400 whose body names the key (`API_KEY_INVALID`, read
  only to classify it; `llm.ts` failure kind `auth`, no retry in other JSON modes) — answers `400
  AI_USER_KEY_INVALID` (the panel offers **Replace key**); a rate-limited key answers `503 AI_BUSY`
  with `details.ownKey: true` ("Your Gemini key has reached its limit for now").
- **Counting.** Own-key requests never touch the free counters (user or site). They count under
  `own-key:user:<id>` with the usual kinds against `AI_USER_KEY_DAILY_CHAT_LIMIT` /
  `AI_USER_KEY_DAILY_POSE_LIMIT` (default 200 / 50 a day), which only protects the site's functions.
  The region gate is unchanged for every request.
- **Key check.** `POST /api/assistant/key-check` lists Gemini's models with the key (`GET {base}/models`,
  no model call): 200 → `{ ok: true, limited: false }`, 429 → `{ ok: true, limited: true }`, a refused
  key → `400 AI_USER_KEY_INVALID`, anything else → `502`. At most 10 checks per user and UTC hour
  (`key-check:<HH>:user:<id>` rows; `429 AI_KEY_CHECK_LIMIT`), so it can't be used to test keys in bulk.
  No migration: all counters reuse `ai_usage` and its `chat` / `pose` kinds.
- **Browser.** `features/assistant/own-key.ts` keeps the key in memory and `sessionStorage` (this tab)
  or, with **Remember on this device**, `localStorage` instead (values not shaped like a key are
  ignored); **Remove key** and signing out clear all three. The panel shows "Using your Gemini key
  ••••abcd" instead of the free counts, and after a key is saved the failed message can be retried.
  The dialog explains that the key stays in the browser, that requests count against the user's key
  under their Google account's terms (on the free tier Google may use them to improve its products),
  how to create a key in Google AI Studio and to restrict it to the Generative Language API.
- **Verification.** Unit tests (header, chains, error mapping, counters, the check and its limit, no
  key in logs, storage, the panel) and mock-provider E2E (AST-22, AST-23) with fake keys the mock
  knows; not verified against the real provider.

**Availability.** `/editor` is static, so `getAssistantAvailability()` runs at build time (a new key
takes a rebuild / redeploy); `/editor/[workspaceId]` computes it per request. Both pages wrap the editor
in `AssistantAvailabilityProvider`; without a provider nothing of the assistant renders.

**E2E builds** (`NEXT_PUBLIC_E2E=1`; next.config.ts inlines the flag at build time, so the runtime
environment can't change it) call only local mock providers. `readAssistantConfig` ignores every
provider whose base URL isn't plain `http://` on localhost (`localhost`, `127.0.0.1`, `[::1]`); Gemini,
for the site's key and users' own keys alike, is ignored unless `AI_GEMINI_BASE_URL` points at the
mock. With nothing left the assistant is off (`503 AI_NOT_CONFIGURED`, own keys too), so an E2E server
that loads the owner's real key from `.env.local` never reaches a real AI provider (AGENTS.md rule 2).
Normal builds — the live site, the owner's eval server — are unchanged.

**UI** (ADR-068). The toolbar button sits before the cloud slot from `md` up (`toolbar-assistant`), the
More menu item below `md` (`toolbar-more-assistant`); both only when enabled. The panel is a non-modal
`role="dialog"`: from `lg` it is docked over the Properties column inside the editor grid, so the
viewport and its view controls stay visible; below `lg` it floats above the status bar. It holds the
guest prompt, the disclosure, an empty state with sample questions, the conversation (`role="log"`,
replies rendered from React elements: paragraphs, lists, bold, code — never HTML or links), retry for
transient errors, today's usage, and the composer (Enter sends, Shift+Enter adds a line, attach /
paste / drop a photo). Every key pressed inside stops propagating, so the editor's window shortcuts
never see it; Escape closes the panel and returns focus to its opener. The conversation lives in a
module store (`assistant-store.ts`, ≤ 40 messages) and is lost on reload. Test ids:
`assistant-panel`, `assistant-close`, `assistant-new`, `assistant-usage`, `assistant-sign-in`
(`-link`, `assistant-sign-up-link`), `assistant-consent` (`-accept`, `-decline`), `assistant-empty`,
`assistant-message` (`data-role`, `data-route`), `assistant-pending`, `assistant-error` (`data-code`),
`assistant-retry`, `assistant-input`, `assistant-send`, `assistant-attach`, `assistant-file-input`,
`assistant-attachment` (`-remove`), `assistant-image-error`, `assistant-pose-result`,
`assistant-pose-overlay`, `assistant-pose-notes`, `assistant-apply`, `assistant-add-figure`,
`assistant-match-camera`, `assistant-fit-confidence`, `assistant-pose-locked`; own key:
`assistant-own-key` (header button), `assistant-use-own-key` (on an error), `assistant-own-key-dialog`,
`assistant-own-key-input`, `assistant-own-key-remember`, `assistant-own-key-save`,
`assistant-own-key-current`, `assistant-own-key-remove`, `assistant-own-key-error`,
`assistant-own-key-notice`.

**Tests.** Unit: configuration and chains, the client's fallback and error mapping, JSON extraction,
the pre-filter (attacks in English and Vietnamese, obfuscated, and tricky legitimate questions),
supervisor routing, fail-closed and heuristics, the guide agent's data blocks, status and canary,
retrieval ranking on the real guide, the pose agent and its description sanitizer, the service's
guardrails with scripted chains, image validation (PNG, JPEG, WebP headers), region, quotas under
concurrency, the route (scripted `fetch`), the panel (refused turns kept out of the history), the pose
result with S2's `synthesizeDetection`. E2E (TEST_PLAN §4.24) against `tests/e2e/mock-llm/server.mjs`,
a local OpenAI-compatible mock on `localhost:3015` that answers by schema name (model `mock-busy`
always 429, so every run also exercises the fallback; trigger words script refusals, injections,
invalid output and leaks). No test ever calls a real provider.

### 9.14 Scene scale — `lib/scene-scale.ts`, `src/lib/mannequin/size-scale.ts` *(implemented — S2; owner request 2026-12-03, ADR-075)*

The engine's metre constants were tuned for person-sized figures. Figures shown at 0.3–60 m (§9.11
"Model height") and static models up to 60 m make them follow the scene: a scene of 60 m figures looks
and handles like a person-sized scene enlarged ~27×, a scene of 0.3 m figures like one reduced, and a
mixed scene (people next to a titan) keeps both usable. A scene of person-sized objects gets exactly
the old constants: default scenes render pixel for pixel as before (A/B against the previous build,
11 views: presets, both orbit limits, gizmos, soft shadows, four figures and two bulbs).

**Scale.** `sizeScale(size)` is 1 within the mannequin's height range (0.8–2.2 m,
`PROPORTION_PARAM_BY_KEY.height`), size ÷ 2.2 above it and size ÷ 0.8 below. `sceneScale(scene)` takes
the visible figures (standing height with `modelHeight`, `figureHeight`) and static models (largest
side): `up` = the largest scale (≥ 1), `down` = the smallest (≤ 1), `overall` = the largest (1 when
nothing is visible). `useSceneScale()` re-renders only when that changes, also when an imported model
finishes loading on this device.

| What | Person-sized | Scaled | Code |
|---|---|---|---|
| Orbit distance | 0.3–30 m | 0.3 m × `down` to 30 m × `up`, at most 800 m (camera bound 1000 m − position bound 200 m) | `cameraLimits`, `camera-rig.tsx` |
| Framing (F, presets, auto framing) | closest 0.35 m; floor-contact pad; bulb extents | closest × `down`; each figure's floor pad × its own scale; bulb extents × `up` | `framing.ts` |
| Clip planes | near 0.03 m, far 300 m | near = 1 % of the orbit distance within 0.03 m × `down`…`up` (depth precision next to a person and around a titan); far × `up` | `cameraNear`, `setClipPlanes` |
| Floor | 60 m plane fading 7–22 m from the origin | × `overall` | `floorLayout`, `environment.tsx` |
| Grid | 40 m; 1 m sections, 0.25 m cells; fades 18 m from the origin | × `overall`; sections of 1, 2 or 5 × 10ⁿ m (20 m / 5 m around 60 m figures); fades around the camera: 18 m up close (× `overall` when everything is small), 4 × the orbit distance, from afar 18 m × `overall` past the orbit target | `gridSteps`, `gridFade` |
| Grid lift | 2 mm | 0.03 % of the orbit distance within 2 mm × `down`…`up`: no flicker from afar, no cut through a person's feet up close | `gridLift` |
| Bulb size | as modelled | × viewing distance ÷ 5 m within `down`…`up`: visible and easy to grab around a titan, small next to a person seen up close | `bulbScale`, `light-bulb.tsx` |
| Bulb power | intensity × 55, inverse square | a bulb more than 3 m from the nearest visible object (figures as spheres around the hips with half their height as radius, static models around their box centre) gets × (distance ÷ 3 m)², at most `up`²; only when `up` > 1 | `bulbPowerScale`, `nearestObjectDistance` |
| Shadow camera | near 0.05 m, far 40 m | far × `up`; the near plane stays (the depth bias is tuned to it) | `shadowCameraRange` |
| Shadow map | the scene's tier: 512 / 1024 / 2048 px, capped by the device's rendering quality | a bulb more than 20 m from the nearest person-sized or smaller object, in a scene with `up` > 1, gets the next tier (at most 2048, still capped): people next to a giant lit from afar keep dark shadows at their feet; giants alone and bulbs near people keep their tier | `bulbShadowTier` |
| Shadow offsets | normal bias (0.014 + 0.02 × softness) × √(1024 ÷ map size); bias −0.0004 | both × `down`; beyond 5 m from a bulb the depth offset stays at its 5 m value and the lookup moves along the surface normal by the shadow texel and filter footprint, (2 + radius) ÷ map size per metre; the floor, which casts no shadow, gets neither: no normal offset and a depth offset that fades with (5 m ÷ distance)⁴ | `patchPointShadowBias` (`shadow-sampling.ts`) |
| IK | tolerance 1.5 mm; head look handle 0.25 m, at least 0.2 m | × the figure's own scale (`layoutScale`) | `ik.ts` |
| New figure placement | 0.8 m apart, 0.6 m clearance | spacing × the new figure's scale, clearance × the larger of the two | `freeSlotX` |
| Positions (store clamps) | ±50 m (bulbs) | ±200 m for figures and bulbs (`SCENE_BOUNDS.maxPositionMeters`, v3) | `editor-store.ts` |

The shadow offsets are added inside `getPointShadow`, per fragment along the interpolated world
normal, so every caller gets them: three's lights, the shadow-only floor and imported VRM materials
(MToon runs its own light loop). Per vertex, the floor (one quad hundreds of metres wide) would carry
the offset of its far corners everywhere. The floor materials set `SHADOW_RECEIVER_ONLY_DEFINES`: a
surface that casts no shadow can't shadow itself, so it needs no offset against acne, and with one a
person's shadow from a bulb 100 m away started 0.3–0.6 m behind the heels. Gizmos need nothing: the
rotation rings (74 px), IK handles and the scale handle are sized on screen and the turn ring with its
figure; picking works at both ends (bulbs picked framed and zoomed out, a person's finger posed at
0.3 m from the camera next to a 60 m figure). The shadow cache (§9.8) redraws when a caster's size or a
shadow camera's range changes: both are in its signature. Bulbs are never moved, so after resizing a
model the default key bulb can end up inside its feet.

**Measured.** Default scenes render as before (the A/B above). Scene (b) of S6's RSZ-17, a 1.7 m person
at the feet of a 60 m model with the key bulb 100 m away, on the default Medium shadows: the shadow
touches the heels (2 px, against 3.6 px for the person alone with a bulb 5 m away) and is 19.0 luma
deep at the feet, against 22.3 (it was 7.2 before the floor and tier changes); no acne on the 60 m
model. The step-up costs a 2048 px depth cube instead of 1024 px for such a bulb (about 100 MB of GPU
memory instead of 25 MB). In headless software rendering, dragging the person (shadows redrawn every
frame) ran at a median frame interval of 52 ms against 35–50 ms with 1024 px, and orbiting, which
reuses the cached maps, at 31–32 ms against 23–31 ms.

**Limits.** One shadow map per bulb covers the whole scene: people more than about 100 m from the
only shadow bulb of a giant scene, or on a device set to Balanced or Low rendering quality (no step
up past 1024 or 512 px), get soft, lighter shadows. A second shadow-casting bulb near the people
gives them crisp shadows (USER_GUIDE "Light giant and tiny scenes").

**Tests.** SCALE-01/02 (`scene-scale.test.ts`: scales, mixed scenes, person-sized identity), SCALE-03
(`shadow-sampling.test.ts`), SCALE-04 (`uniform-scale.test.ts`), SCALE-05 (`ik.test.ts`), SCALE-06/07
(`editor-store.test.ts`: placement next to a 60 m figure, ±200 m clamps), SCALE-08 (`framing.test.ts`:
a 60 m figure framed like a person), SCALE-09 (`scene-scale.test.ts`: the shadow tier). E2E: SCL-01…03
(`model-scale-handle.spec.ts`) and S6's resize QA, including RSZ-17 (the shadow at the person's feet).
Screenshots of a 60 m + 1.7 m and a 0.3 m + 1.7 m scene: `docs/screenshots/scale/`.

## 10. State management — `src/features/editor/store/` *(implemented — M2a, S2)*

```ts
type Selection =
  | { kind: "none" }
  | { kind: "bone"; mannequinId: string; bone: PosableBoneName }
  | { kind: "mannequin"; mannequinId: string }
  | { kind: "light"; lightId: string };

interface EditorState {
  scene: SceneContent;      // the document without `camera` — tracked by undo/redo
  camera: SceneCamera;      // persisted, never an undo step
  selection: Selection; hover: Hover; tool: "rotate" | "drag" | "move";
  turntable: { enabled: boolean; speed: number };
  dialog: "none" | "help" | "export" | "addFigure";
  persistence: { mode; workspaceId; status; lastSavedAt; baseUpdatedAt; … };  // written by S4
  engine: EngineApi;        // capture, project, frameCount, renderStats, pendingFrames (set by the canvas)
  gestureActive: boolean; ready: boolean; notice: Notice | null;
  // actions: setBoneDof / setBoneAngles / setPose (clamped), resetBones, resetPose, mirrorPose,
  // swapSides, applyPosePreset, applyHandPreset, addMannequin, duplicateMannequin, removeMannequin,
  // renameMannequin, setMannequinVisible, setMannequinLocked, setMannequinTransform, dropToFloor,
  // setBodyPreset, setProportion, resetProportions, setMaterial, setMannequinModel (§9.11), addLight,
  // updateLight, removeLight,
  // setEnvironment, setLock, toggleMasterLock, beginGesture / endGesture / cancelGesture, undo, redo,
  // setCamera, placeCamera, viewFigureFrom (§9.12), requestView, requestFrameSelection, setTurntable,
  // loadDocument, getDocument …
}
```

- `createEditorStore(initialDocument?)` = zustand (vanilla) + `zundo` `temporal`: `partialize →
  { scene }`, equality by reference, limit 100 (HIST-02). Gesture coalescing: `beginGesture`
  snapshots and pauses tracking, `endGesture` resumes and pushes exactly one entry if the scene
  changed, `cancelGesture` restores the snapshot.
- **Locks are persisted but are not undo steps** (PROJECT F8 / §10): lock toggles rewrite the lock
  flags of every history snapshot, so undo/redo never toggles a lock; an undo/redo step that would
  change a locked item is refused with a toast until unlocked (LOCK-09).
- **Master lock** (`toggleMasterLock`: toolbar button, `L`) = pose + lights + view — all three on →
  unlock all, otherwise lock all. `setLock(patch)` toggles single parts (lock menu; `V` = view). Toasts
  and badges come from `lockNotice` / `lockSummary` ("Pose, lights and view locked", "View locked";
  badge "Locked", "Pose & view locked" …).
- Every mutating action goes through `clampPose` and the lock guards — the store is the last line of
  defence (MAN-06); `loadDocument` uses `parseScene` + the ROM clamp hook (`romPoseClampHook`).
- Grounding: body preset, proportion and pose-preset changes keep the figure standing on the floor
  (`groundedHipsHeight`); new figures go to free x slots 0.8 m apart; limits 8 figures / 4 lights
  (`lib/config.ts`) with friendly `notice`s (shown as toasts).
- Integration API for S4: `EditorApp` props `initialDocument`, `mode`, `onStoreReady(store)` and
  `slots { toolbarLeading, toolbarTrailing, banner, overlays }`; `subscribeToDocument(store, cb)`
  fires on scene and camera changes; `setPersistence(patch)` feeds the status UI.
- Editor chrome (`editor-app.tsx`, `components/editor-toolbar.tsx`) follows PROJECT §13.1 with no
  horizontal overflow from 320 px up (guest and cloud slots, locked or not). Panels are columns from
  `lg` and opaque drawers below it (`#editor-scene-panel` / `#editor-properties-panel`, toggled by
  `toolbar-panel-scene` / `toolbar-panel-properties` with `aria-expanded`). Toolbar: all inline from
  `md`; below `md` add figure/light and shortcuts move into the More menu (`toolbar-more`); below `sm`
  the tools collapse into `toolbar-tool-menu` and Export + the lock options join the More menu; the
  logo hides below 375 px and Redo moves into the menu below 340 px; `lock-badge` shows from `xl`.
  Menu copies use `toolbar-more-*` / `toolbar-tool-menu-*` ids (inline ids never change). Dialogs
  opened from a menu return focus to its trigger (`hooks/use-return-focus.ts`).
- Lock UI: `toolbar-lock` (`aria-pressed` = all three parts locked), `toolbar-lock-menu` with
  `lock-menu-pose` / `lock-menu-lights` / `lock-menu-view` (phones: `toolbar-more-lock-*`),
  `lock-badge` (xl) and `status-lock` with the summary. While the view is locked the viewport's camera
  buttons (`view-preset-*`, `view-frame-selection`, `view-turntable`) stay focusable but are
  `aria-disabled` with a "View locked — press V to unlock" tooltip under a `view-locked-badge`, and the
  Scene panel shows `camera-view-locked` with the focal length and the turntable switch disabled.
- Read-only test hook `window.__artikin` (`test-hook.ts`, see §15).
## 11. Persistence & sync — `src/features/editor/persistence/` *(implemented — M3a, S4)*

| Mode | Behavior |
|---|---|
| Guest (`/editor`) | Draft in `localStorage["artikin:draft:v1"]`, written 1 s after the last change once the pointer is released (≤ 10 s during a long drag), only when it differs from the stored draft; restored with `parseScene` (+ ROM clamp). |
| Cloud (`/editor/[id]`) | Server page loads the workspace (ownership checked) → initial store. Autosave (ADR-058): 3 s after the last change (max wait 30 s; a due save waits while a pointer is held) → `PATCH /api/workspaces/:id { scene, baseUpdatedAt }` (+ a ready `thumbnail`). Camera-only changes ride along with the next save, or go out on `Ctrl/Cmd+S`, when the tab is hidden/closed or after 60 s without changes. `Ctrl/Cmd+S` saves immediately. |
| Thumbnails | Only after scene-content changes, at most every 120 s, made when the scene is still (1.5 s, no drag): 320 × 200 WebP (JPEG fallback) ≤ 25 KB target. Ride along with the next save; alone only after 30 s without changes or when the editor closes; never when unchanged. None while a figure shows an imported model or the scene has a static model (`thumbnailsAllowed`, ADR-052, ADR-074). |
| Conflict | `409 CONFLICT` → dialog: *Reload latest* or *Overwrite with mine* (PATCH without `baseUpdatedAt`). |
| Newer versions (scene v2, ADR-074; v3, ADR-075) | **Cloud workspaces:** a tab still running an older bundle (open across a deploy) never drops what a newer one saved: the server refuses its save, *Overwrite with mine* included, when it would drop what was added since (§12 — the editor shows the server's message, a reload fixes it). This holds from the v2 deploy on, since the guard runs on the server; at the v3 deploy it also covers resized imported models and static models above 50 m. **Guest drafts, from this release on:** a page refuses to write over a draft of a newer version (`tryWriteGuestDraft` → `"newer-version"`, with its own notice), and a draft or scene of a newer version is never loaded over the current one: the editor asks for a reload. The v2 bundle has both checks, so at the v3 deploy a guest tab still running v2 can't overwrite a v3 draft. The v1 bundle has neither check and writes the same key, so at the v2 deploy a guest tab still running v1 can overwrite a v2 draft with its own scene (after an edit, or on *Save to cloud*) until it is reloaded: the draft loses its static models' placement, and their files stay in **Saved models**. S6's ST-1, accepted by the supervisor as a one-time gap: a new key would hide edits made in an old tab after the deploy from new tabs, and the case needs two guest tabs open across this one deploy. Navigations after a deploy load the new bundle (Next.js does a full page load when the build changes). |
| Offline / errors | Exponential backoff retries; status shows *Offline*/*Error*; `beforeunload` guard while scene changes are unsaved. |
| Guest → cloud | After sign-in: `POST /api/workspaces { scene: draft }` → navigate to `/editor/<id>` → clear draft. At the limit (`409 WORKSPACE_LIMIT_REACHED`) → dialog to replace an existing workspace (PATCH its scene) or cancel. |

Cloud autosave and conflict handling:

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant S as Editor store
  participant C as CloudSession + AutosaveEngine
  participant A as PATCH /api/workspaces/[id]
  participant W as Workspace service
  participant DB as PostgreSQL

  U->>S: Edit poses, lights or figures
  S-->>C: Content changed (constant-time notify)
  Note over C: Save 3 s after the last change (at most 30 s later),<br/>waiting while a pointer is held
  C->>A: scene, baseUpdatedAt (+ thumbnail when ready)
  A->>W: Validate (zod schema, ROM clamp, size caps)
  W->>DB: UPDATE where id, user_id and updated_at = baseUpdatedAt
  alt One row updated
    DB-->>W: New updated_at
    W-->>A: Workspace summary
    A-->>C: 200 with the new updatedAt
    C-->>S: Status Saved, new baseUpdatedAt
  else Changed in another tab or device
    W-->>A: Conflict
    A-->>C: 409 CONFLICT
    C-->>U: Dialog with Reload latest or Overwrite with mine
  end
  Note over U,C: Camera-only changes never save alone. They ride along with the next save,<br/>or go out on Ctrl+S, when the tab is hidden or closed, or after 60 s
```

**As implemented (S4):**

| File | Role |
|---|---|
| `autosave.ts` | `AutosaveEngine` — framework-free save state machine with an injected transport (O(1) `notifyChange("content" \| "camera")`, lazy timers, no-op skip, ride-along thumbnail hook); `classifySaveError` |
| `cloud-session.ts` | `CloudSession` — binds the engine to the store (own `store.subscribe`: scene reference → content change, camera with new values → camera change; snapshot → `setPersistence`) and the browser (Ctrl/Cmd+S, `beforeunload`, `pagehide`, `online`/`offline`, `visibilitychange`, held pointers); thumbnail scheduling, conflict resolution, rename |
| `thumbnail.ts` | `renderThumbnail(capture)` via S2's `engine.capture` — 320 × 200 WebP → JPEG, quality 0.68 → 0.55 → 0.42 until ≤ 25 KB (else the smallest), bulbs and helpers hidden, checked with S3's `checkThumbnailDataUrl` |
| `scene-compare.ts` | Allocation-free comparisons for the save paths: `sameValue`, `sameContent` (all but the camera), `sameCamera`, `fitsInBytes` (UTF-8 size of ADR-021, exact only near the limit) |
| `interaction.ts` | `trackPointerInteraction` (capture-phase pointer listeners: is a pointer held?) and `runWhenIdle` (`requestIdleCallback` with fallback) |
| `cloud-editor.tsx` + `cloud-context.tsx`, `save-status.tsx`, `workspace-name-field.tsx`, `conflict-dialog.tsx`, `cloud-banner.tsx` | `CloudEditor` = `EditorLoader mode="cloud"` + `onStoreReady` + S2's slots: `toolbarLeading` (`CloudToolbarLeading`: all-workspaces link, editable name, `save-status`, `save-now`), `banner` (offline / error / paused-conflict notice), `overlays` (conflict dialog) |
| `guest-draft.ts` | Hardened guest draft (S2's `lib/guest-draft.ts` re-exports it) |
| `guest-import.ts` + `guest-editor.tsx`, `guest-import-context.tsx`, `guest-import-dialogs.tsx` | `GuestImport` flow; `GuestEditor` (rendered by `/editor`) = `EditorLoader mode="guest"` + slots: `toolbarLeading` (`GuestToolbarLeading`: draft `save-status`), `toolbarTrailing` (*Save to cloud*), `banner` (guest notice), `overlays` (sign-in choice, replace dialog) |
| `src/app/editor/[workspaceId]/{page,not-found,error}.tsx` | Cloud editor route |

- **Statuses** (`store.persistence.status` = `save-status[data-status]`): `saved` → edit → `dirty` →
  (debounce / max wait / Ctrl+S) → `saving` → `saved` (or `dirty` if edited meanwhile). Network failure
  → `offline` (backoff, plus an immediate retry on `online`); 5xx/401/unknown → `error` + backoff
  1 s, 2 s, 4 s … ≤ 30 s (± 20 % jitter); 400/413/oversized → `error` until the next change; 404 →
  `error`, stopped (Ctrl+S retries); 409 → `conflict`, stopped until the user decides. An edit that
  was undone before the save sends nothing. A camera view that is not saved yet keeps `saved` and sets
  `save-status[data-camera-pending="true"]` (tooltip: "Scene saved … the camera view is saved with your
  next edit or when you leave"); camera-only saves run quietly (no `saving`).
- **Free-tier save policy** (ADR-058; FT-06): every PATCH is a function invocation and may wake the
  database, so: 3 s debounce / 30 s max wait; no-op saves skipped (structural comparison against the
  last saved document, then the exact JSON); camera changes never save alone (canvas clicks that keep
  the view are not changes at all); thumbnails only after content changes and normally inside a scene
  save. Measured with the same scripted input (fake clock, old vs new `CloudSession`): a 10-minute
  editing session (drags, typed values, orbits, clicks, pauses) **82 → 41 PATCH** (66 scene + 16
  thumbnail-only → 35 scene + 5 scene-with-thumbnail + 1 thumbnail), a 60 s orbit-only session
  **8 → 0** (the view is saved once, 60 s after the last orbit). Production build: one edit = one PATCH
  after 3.0 s with an 8.5 KB WebP thumbnail.
- **Interaction hot paths** (P-06): a store update costs persistence two reference checks — no
  document read, serialization, storage write, allocation or timer churn per frame (timers re-check
  their due time when they fire; the guest draft and autosave defer due work while a pointer is held or
  a gesture runs, and `fitsInBytes` avoids encoding whole scenes). Toolbar slots and the banner
  re-render only on save-state transitions. Guards: unit tests count document reads, timers,
  serializations and storage writes during simulated drags, plus a React Profiler test; per update the
  old code did 1 document read + 2 timer calls, the new code 0 (store-level A/B benchmark). Chromium
  (production build, software WebGL): during 5 s gizmo drags and orbits, persistence work is now 0
  PATCH, 0 canvas encodes, 0 whole-document serializations and 0 draft writes in both modes (before: a
  save, and in cloud mode a thumbnail capture, could land mid-gesture).
- **One request lane** (ADR-029): scene saves, thumbnails and renames run one at a time and each request
  reads `baseUpdatedAt` when it starts; the returned `updatedAt` is adopted only for requests that
  carried `baseUpdatedAt`, so the editor never conflicts with its own writes while another tab's save
  always surfaces as a conflict. Size pre-check with the ADR-021 measure (`fitsInBytes`).
- **Leaving**: `beforeunload` prompt while scene changes are unsaved (not for a camera view alone);
  `pagehide` and a hidden tab send everything pending — camera included — as a `keepalive` PATCH
  (bodies ≤ 60 KB, no thumbnail); unmounting (in-app navigation) still sends pending changes (with a
  ready thumbnail, or the thumbnail alone); the toolbar's *All workspaces* link waits for the save
  first.
- **Thumbnails** (ADR-058) are best effort: captured only when no pointer is held and the scene has
  been still for 1.5 s, in an idle callback; a 409 on a thumbnail-only request is ignored (the next
  scene save reports the conflict); an image identical to the last one sent is dropped. **Never while
  a figure references an imported model** (ADR-052, §9.11 — also when this device lacks the file):
  `thumbnailsAllowed(scene)` is checked before capturing, after capturing (a model shown meanwhile
  drops the image) and before every upload (ride-along, alone, leftover on close, guest → cloud), so
  the server keeps its last mannequin-only thumbnail; scene saves continue.
- **Conflict**: the dialog opens on 409. *Reload latest* waits for the lane, `GET`s the workspace and
  loads it with `loadDocument` inside `suppressChanges` (undo history cleared), then adopts the server
  token — nothing is sent back. *Overwrite with mine* saves without `baseUpdatedAt` (kept across
  retries). Escape closes the dialog; saving stays paused, the banner and Ctrl+S reopen it.
- **Rename** (I-06): validated with S3's `WorkspaceNameSchema`; `PATCH { name, baseUpdatedAt }`; on 409
  it is retried without `baseUpdatedAt` and the old token is kept (see ADR-029). `document.title`
  follows the name.
- **Guest → cloud** (ADR-030): *Save to cloud* writes the draft, checks the session
  (`authClient.getSession()`, loaded on demand — only when S3's auth hint cookie is present, so
  anonymous guests make no `get-session` request) and, when signed out, offers sign-up/sign-in with
  `callbackUrl=/editor?import=1` (the guest notice's *Sign up* link uses it too). Before leaving it
  stores a one-time **import intent** for this tab (`sessionStorage["artikin:import-intent"]` = epoch
  ms, set by *Save to cloud* and by the sign-in/sign-up links; valid 30 min). Back on
  `/editor?import=1`, the guest editor removes the parameter (`history.replaceState`) and consumes the
  intent: **without it nothing is imported** (a crafted link, or sign-in finished in another tab → an
  info toast "choose Save to cloud"; S6 QA). With it, it waits ≤ 4 s for
  the 3D view (thumbnail) and resumes: `GET /api/workspaces` quota pre-check → `POST { scene }`
  (server default name) + best-effort thumbnail PATCH → `clearGuestDraft({ lock: true })` →
  `router.replace("/editor/<id>")`. At the limit (pre-check or a racing 409) the replace dialog lists
  the workspaces; confirming sends `PATCH { scene, thumbnail }` without `baseUpdatedAt` (explicit,
  confirmed overwrite; `thumbnail: null` drops a stale preview). Cancel or any failure keeps the draft.
- **Guest draft**: the guest editor re-checks the stored draft text in an idle callback and reports an
  invalid one (→ default scene + toast); write failures are classified (`quota` / `too-large` /
  `unavailable`) → status `error` + one toast per failure streak; `clearGuestDraft({ lock: true })`
  ignores later writes from that page (e.g. the unmount flush) until a guest editor starts again. The
  draft is serialized only when written (1 s after the last change, deferred while a pointer is held,
  ≤ 10 s; on `pagehide` / hidden tab at once) and skipped when equal to the stored one.
- **Route** `/editor/[workspaceId]`: `requireSession` (callback to the editor) → the workspace service
  (React `cache`, shared with `generateMetadata`: title = workspace name, `noindex`) → missing,
  foreign or malformed id → `notFound()` → `editor-not-found` with HTTP 404 (no `loading.tsx` in this
  segment, so the status is set before streaming; identical output for foreign and missing ids) →
  `<CloudEditor key={id}>` with `{ id, name, updatedAt, scene }` (no thumbnail in the RSC payload).
- **Test ids** beyond TEST_PLAN §6.2: `editor-workspace-name-error`, `editor-back-to-workspaces`,
  `save-banner` (`data-kind`), `save-to-cloud-dialog`, `save-to-cloud-sign-up`, `save-to-cloud-sign-in`.

## 12. HTTP API *(implemented — M2b, S3)*

All endpoints: JSON, Node.js runtime, session required (401 otherwise), ownership enforced (404 for
workspaces that do not exist **or** belong to another user). Exceptions: the model file streams
(`…/content`, `/api/model-storage`) send bytes, and the local storage adapter's signed links need no
session.

| Method & path | Body | Success | Errors |
|---|---|---|---|
| `GET /api/workspaces` | — | `200 { workspaces: WorkspaceSummary[], limit: number }` | 401 |
| `POST /api/workspaces` | `{ name?: string, scene?: SceneDocument }` | `201 { workspace: WorkspaceSummary }` | 400, 401, **409 `WORKSPACE_LIMIT_REACHED`**, 413 |
| `GET /api/workspaces/:id` | — | `200 { workspace: Workspace }` (includes scene) | 401, 404 |
| `PATCH /api/workspaces/:id` | `{ name?, scene?, thumbnail?, baseUpdatedAt? }` | `200 { workspace: WorkspaceSummary }` | 400, 401, 404, **409 `CONFLICT`**, 413 |
| `DELETE /api/workspaces/:id` | — | `204` | 401, 404 |
| `POST /api/workspaces/:id/duplicate` | `{ name? }` | `201 { workspace: WorkspaceSummary }` | 401, 404, 409 `WORKSPACE_LIMIT_REACHED` |
| `GET /api/workspaces/:id/thumbnail?v=<updatedAt ms>` | — | `200` image bytes (`image/png`, `image/jpeg` or `image/webp`) | 401, 404 (also: no thumbnail) |
| `GET /api/presets` | — | `200 { presets: FigurePreset[], limit: number }` (newest first) | 401 |
| `POST /api/presets` | `{ name: string, data: FigurePresetData }` | `201 { preset: FigurePreset }` | 400, 401, **409 `PRESET_LIMIT_REACHED`**, 413 |
| `PATCH /api/presets/:id` | `{ name: string }` (rename only) | `200 { preset: FigurePreset }` | 400, 401, 404, 413 |
| `DELETE /api/presets/:id` | — | `204` | 401, 404 |
| `GET /api/assistant` | — | `200 { usage: AssistantUsage }` (today's counters) | 401, **403 `AI_REGION_UNAVAILABLE`**, **503 `AI_NOT_CONFIGURED`** |
| `POST /api/assistant` | `{ message: string, image?: { dataUrl, width, height }, history?: { role, text }[], figure?: { name, locked? } }`; optional header `X-Artikin-AI-Key` (the user's own Gemini key) | `200 { route: "guide" \| "pose" \| "unsupported", reply, language, pose?: DetectedPose, warnings?: string[], usage: AssistantUsage }` (`unsupported` = the fixed refusal; E2E builds add `x-artikin-refusal`) | 400 (incl. `AI_USER_KEY_INVALID`), 401, 403 `AI_REGION_UNAVAILABLE`, 413, **429 `AI_QUOTA_REACHED`**, 502 `AI_PROVIDER_ERROR`, 503 `AI_NOT_CONFIGURED` / **`AI_BUSY`** (`details.ownKey` for the user's key), 504 `AI_TIMEOUT` |
| `POST /api/assistant/key-check` | `{}` (JSON); header `X-Artikin-AI-Key` | `200 { ok: true, limited: boolean }` (Gemini listed its models with the key; `limited`: valid but rate-limited) | 400 `VALIDATION_ERROR` (no key) / `AI_USER_KEY_INVALID`, 401, 403 `AI_REGION_UNAVAILABLE`, **429 `AI_KEY_CHECK_LIMIT`** (10 per user and hour), 502 `AI_PROVIDER_ERROR`, 503 `AI_NOT_CONFIGURED` |
| `GET /api/models` | — | `200 { enabled: true, models: CloudModel[], usage, limits }` (ready models, newest first) or `200 { enabled: false }` (no storage, or not allowlisted) | 401 |
| `POST /api/models` | `{ id: sha256, name, format: "vrm" \| "glb", size }` | `200 { status: "ready", model }` (already there) or `201 { status: "upload", upload: { method: "PUT", url, headers, expiresAt } }` | 400, 401, **403 `MODEL_CLOUD_NOT_ALLOWED`**, **409 `MODEL_LIMIT_REACHED`** / **`MODEL_STORAGE_FULL`** / **`MODEL_SIZE_CONFLICT`**, 413 (`field: "body"` or `"size"`), **429 `MODEL_UPLOAD_QUOTA_REACHED`** / **`MODEL_COMPLETE_LIMIT_REACHED`**, 503 `MODEL_STORAGE_NOT_CONFIGURED` / `MODEL_STORAGE_UNAVAILABLE` |
| `POST /api/models/:id/complete` | `{}` | `200 { model }` (also when already complete) | 401, 403, 404, **409 `MODEL_UPLOAD_INCOMPLETE`**, **422 `MODEL_SIZE_MISMATCH`**, **429 `MODEL_COMPLETE_LIMIT_REACHED`**, 503 |
| `GET /api/models/:id/download` | — | `200 { url, size, name, format, expiresAt, fallbackUrl }` (`url` valid 2 min, `fallbackUrl` once within 15 min) | 401, 403 (`MODEL_CLOUD_NOT_ALLOWED`; `FORBIDDEN` cross-site), 404, **429 `MODEL_DOWNLOAD_QUOTA_REACHED`**, 503 |
| `GET /api/models/:id/content?ticket=…` | — | `200` the file (`model/gltf-binary`, streamed) — once per download | 401, 403, 404 (expired or used ticket), 503 |
| `DELETE /api/models/:id` | — | `204` (also when there is nothing to delete); a model whose upload instruction could still store a file leaves the list but keeps counting until then | 401, 404 (malformed id), 503 |
| `PUT` / `GET /api/model-storage?op=…&sig=…` | file bytes (`PUT`) | `200` — local adapter only (`MODEL_STORAGE=local`), signed links from the instructions above | 403 `FORBIDDEN` (tampered or expired), 404 (other configurations, missing file), 409 (already stored), 413 |

- `WorkspaceSummary = { id, name, thumbnail, createdAt, updatedAt }`;
  `Workspace = WorkspaceSummary & { scene: SceneDocument }`. `thumbnail` is the **URL** of the preview
  image (`workspaceThumbnailPath(id, updatedAt)` = `/api/workspaces/:id/thumbnail?v=<updatedAt in ms>`)
  or `null` — responses never inline the image (FT-04, ADR-057); `PATCH` bodies still send it as a
  `data:` URL.
- **Saves from an older scene version (ADR-074, ADR-075):** a `PATCH` whose `scene.version` is older
  than `SCENE_VERSION` can't drop what was added since (§8, `featuresAddedSince`): the same `UPDATE`
  also requires the stored scene not to use it — one condition per feature, so a save racing a newer
  tab can't slip through: no static models
  (`jsonb_array_length(coalesce(scene -> 'props', '[]')) = 0`), no figure with a `modelHeight`, no
  static model whose largest side × scale exceeds 50 m (`LARGE_PROP_SIZE`). When it matches nothing:
  not found → `404`; it would drop something (`droppedByOlderVersion`) → `400 VALIDATION_ERROR` "This
  workspace now has {what}, which this page can't show. Reload the page to keep editing; your latest
  changes in this tab weren't saved.", where {what} is "static models", "resized imported models" or
  "static models larger than 50 m", joined with "and" (`path: "scene.version"`; an older page shows
  a rejected save's message as it is); else `409 CONFLICT`. With or without `baseUpdatedAt`,
  so *Overwrite with mine* and the guest → cloud import's *replace* (a `PATCH`) too. `POST` creates
  new rows and duplicating copies the stored scene inside the database, so neither needs it. The
  check runs on the server, so it protects cloud workspaces from every tab still running an older
  bundle, the v1 tabs open at the v2 deploy included (S6's STM-12); guest drafts stay in the browser
  and are protected only from this release on (§11).
- Error body: `{ "error": { "code": "WORKSPACE_LIMIT_REACHED", "message": "…", "details"?: {…} } }`.
  Codes: `UNAUTHORIZED`, `NOT_FOUND`, `VALIDATION_ERROR`, `PAYLOAD_TOO_LARGE`,
  `WORKSPACE_LIMIT_REACHED`, `PRESET_LIMIT_REACHED`, `CONFLICT`, `INTERNAL`, `FORBIDDEN`, the
  assistant's `AI_NOT_CONFIGURED`, `AI_REGION_UNAVAILABLE`, `AI_QUOTA_REACHED`, `AI_BUSY`,
  `AI_PROVIDER_ERROR`, `AI_TIMEOUT`, `AI_USER_KEY_INVALID`, `AI_KEY_CHECK_LIMIT`, and the model
  library's `MODEL_LIMIT_REACHED`, `MODEL_STORAGE_FULL`, `MODEL_UPLOAD_QUOTA_REACHED`,
  `MODEL_DOWNLOAD_QUOTA_REACHED`, `MODEL_CLOUD_NOT_ALLOWED`, `MODEL_STORAGE_NOT_CONFIGURED`,
  `MODEL_STORAGE_UNAVAILABLE`, `MODEL_UPLOAD_INCOMPLETE`, `MODEL_SIZE_MISMATCH`,
  `MODEL_SIZE_CONFLICT`, `MODEL_COMPLETE_LIMIT_REACHED`.
- Better Auth endpoints live under `/api/auth/*` (library-defined).

**As implemented (M2b, S3)** — `src/app/api/workspaces/**` → `src/server/http.ts` →
`src/server/workspaces.ts`; shared types in `src/features/workspaces/contract.ts`, browser client in
`src/features/workspaces/api-client.ts`:
- Every response carries `Cache-Control: private, no-store` (thumbnails: see below). Every route
  exports `maxDuration = 10` (s) — requests take well under a second; a hung one is never billed for
  long (FT-03). Handlers are wrapped by `withSession()`:
  no or invalid session (or a deleted user) → `401 UNAUTHORIZED`; it also forwards Better Auth's
  `Set-Cookie` headers from the session check (refreshed cookie cache, hint cookie, deletion of a
  stale session cookie — §7); unexpected errors are answered
  `500 INTERNAL` with a generic message — never a stack trace, SQL or file path — plus an
  `X-Request-Id` header, and logged as `[api] METHOD /path failed (request <id>): <error class names>
  (SQLSTATE …)`: no messages, SQL or parameters, which can hold scenes, thumbnails or user ids
  (PROJECT §14). `<id>` is Vercel's `x-vercel-id`, else a UUID. Unexported methods (e.g. `PUT`) get
  Next.js' 405.
- Every `POST` and `PATCH` must send `Content-Type: application/json` — **also without a body**
  (S6 QA L1: a bodiless cross-site form post must not create a workspace) — else
  `400 VALIDATION_ERROR`; this is checked first. Bodies are read with a **640 KB cap before
  parsing** (declared `Content-Length` or streamed) → `413` `details: { field: "body", maxBytes }`;
  malformed JSON and non-objects → 400. `POST` bodies are optional (empty or `{}` = defaults);
  unknown keys are ignored.
- **Unread bodies are discarded before answering** (LIM-07, ADR-039). Next.js hands route handlers
  the Node request wrapped in a WHATWG `Request`, which turns off Node's automatic dump of an unread
  body: a response sent without consuming it (401, a 413 from `Content-Length`, a body cut off at the
  cap) left the bytes on the keep-alive socket until the keep-alive timeout (~5 s) reset it, so the
  client's next request on that connection failed with `ECONNRESET`. `withSession()` therefore reads
  and throws away whatever the handler left unread (`discardRequestBody`, O(1) memory) and only then
  returns the response, so the 413 arrives once the upload is received. Bodies over
  `BODY_DRAIN_LIMIT_BYTES` (8 MiB, declared or streamed) are not read to the end: they still get
  their 413, but that connection is reset afterwards. Clients must pre-check sizes (ADR-021); Vercel
  Functions refuse request bodies over 4.5 MB before they reach the app. No `Connection: close`:
  closing with unread data makes the client see a reset *instead of* the 413.
- Validation: names → `WorkspaceNameSchema` (trimmed, 1–60, no control characters); scenes →
  `parseScene(input, { clampPose })` (ADR-020: angles clamped; schema violations → 400 with
  `details.issues: [{ path: "scene.mannequins.0.name", message }]`; normalized document > 256 KB →
  `413` `field: "scene"`, ADR-021); thumbnails → `checkThumbnailDataUrl` (`data:image/(jpeg|png|webp);base64,`
  whose bytes start with the matching file signature; > 300 KB → `413` `field: "thumbnail"`; SVG,
  HTML, URLs, bad base64 → 400; `null` removes it); `baseUpdatedAt` must be an ISO date-time; a
  `PATCH` without name, scene or thumbnail → 400.
- Ids that are not UUIDs → `404` without a query; another user's workspace gets the identical 404
  body (`"Workspace not found."`).
- `409 WORKSPACE_LIMIT_REACHED` → `details: { limit, count }`; `409 CONFLICT` → `details: { updatedAt }`
  (the current token).
- Defaults: create → "Untitled workspace N" (lowest free N, default scene, no thumbnail); duplicate →
  "<name> (copy)", "(copy 2)", … (≤ 60 characters) with the same scene and thumbnail, copied inside
  the database (`INSERT … SELECT`).
- **Thumbnails by URL** (FT-04, ADR-057): `GET /api/workspaces/:id/thumbnail` decodes the stored data
  URL and answers the image bytes (owner only; the same 404 for a foreign workspace and for one
  without a preview). With `?v=` equal to the workspace's current `updatedAt` in milliseconds it
  sends `Cache-Control: private, max-age=31536000, immutable` — every update changes `updatedAt`
  and therefore the URL, so a browser fetches each version once and repeat dashboard visits
  transfer nothing; any other (or no) `v` gets the current image with `private, no-cache`. The
  dashboard (and S4's import dialog) render the URL in a plain unoptimized `<img>`; JSON responses
  (list, create, `PATCH`, duplicate, `GET :id`) carry only the URL, so neither the database nor the
  function sends the image along (the `PATCH` response is a summary: no scene, no image).
- Reads re-run `parseScene` (migration + clamp); an unreadable stored scene → 500 (never silently
  replaced).
- For S4: on the server `getWorkspaceService().get(userId, id)` (throws `NotFoundError` from
  `src/server/errors.ts`); in the browser `workspaceApi.update(id, { scene, baseUpdatedAt }, { signal,
  keepalive })` — failures are `WorkspaceApiError` (`code` incl. `NETWORK_ERROR`, `status`,
  `currentUpdatedAt` for conflicts, `limit` for the quota). Pre-check thumbnails with
  `checkThumbnailDataUrl` (ADR-021).

**As implemented (F15, S5)** — personal figure presets: `src/app/api/presets/**` →
`src/server/http.ts` → `src/server/figure-presets.ts`; contract `src/features/figure-presets/contract.ts`
(`FigurePreset = { id, name, data, createdAt, updatedAt }`), browser client
`src/features/figure-presets/api-client.ts` (`FigurePresetApiError`):
- Same rules as the workspace routes: `withSession()` (401), `Content-Type: application/json` on
  every `POST`/`PATCH` even without a body (else 400), `Cache-Control: private, no-store`,
  `maxDuration = 10`, the same error body. Bodies are capped at **32 KB before parsing**
  (`MAX_FIGURE_PRESET_REQUEST_BYTES`, twice the document limit) → `413` `field: "body"`.
- Validation: names → `FigurePresetNameSchema` (same rules as workspace names); `data` →
  `parseFigurePresetData(…, { mode: "write" })` (§9.10: unknown keys stripped, proportions and pose
  clamped, unknown body preset → 400 `details.issues[].path` `data.body.presetId`, normalized
  document > 16 KB → `413` `field: "data"`). `PATCH` renames only (other keys are ignored).
- Ownership: another user's preset and a missing one get the identical `404` body
  (`"Preset not found."`); ids that are not UUIDs → 404 without a query.
- Reads re-run the validation in `read` mode, so old documents keep loading (an unknown body
  preset falls back to the default body); a structurally broken row is skipped and logged as
  `[presets] Stored preset <id> is unreadable: INVALID`.
- Quota: §6.3 (`409 PRESET_LIMIT_REACHED`, `details: { limit, count }`). No preset thumbnails,
  sharing, import or export on the server.

**As implemented (F16, S5)** — AI assistant: `src/app/api/assistant/route.ts` →
`src/server/assistant/service.ts` (§9.13); contract `src/features/assistant/contract.ts`
(`AssistantUsage = { chat: { used, limit }, pose: { used, limit }, resetsAt }`, `ASSISTANT_LIMITS`),
browser client `src/features/assistant/api-client.ts` (`AssistantApiError`):
- `withSession()` (401), `Cache-Control: private, no-store`, the same error body; **`maxDuration = 60`**
  (a vision call can take a while; the service starts no model call after 55 s). Both methods check
  the configuration (`503 AI_NOT_CONFIGURED`) and the region (`403`) before anything else.
- `POST` bodies are capped at **2.25 MB before parsing** (`ASSISTANT_LIMITS.requestBytes`; a 1.5 MB
  photo is 2 MB in base64) → `413` `field: "body"`; a photo over 1.5 MB decoded → `413`
  `field: "image"`. Validation errors (empty or too long message, too much history, a photo that isn't
  a matching JPEG/PNG/WebP data URL, too large or with a wrong declared size) → `400` with
  `details.issues`.
- `429 AI_QUOTA_REACHED` → `details: { kind: "chat" | "pose", scope: "user" | "global", resetsAt }`;
  `503 AI_BUSY` → `details: { retryAfter }` (seconds).

**As implemented (ADR-073, S3)** — the model cloud library: `src/app/api/models/**` and
`src/app/api/model-storage/route.ts` → `src/server/model-cloud/` (§9.11); contract
`src/lib/model-cloud/contract.ts` (`CloudModel = { id, name, format, size, createdAt }`, response
schemas, `MODEL_CLOUD_ERROR_CODES`, `MODEL_CLOUD_DEFAULT_LIMITS`); S8's browser client validates
every response with it:
- `withSession()` (401), `Cache-Control: private, no-store`, the same error body, `maxDuration = 10`
  (the fallback stream: 300). `POST` bodies must be `application/json` (also complete's `{}`) and
  are capped at **4 KB before parsing** (`MODEL_CLOUD_MAX_REQUEST_BYTES`) → `413` `field: "body"`.
- Order of checks: storage configured (`503 MODEL_STORAGE_NOT_CONFIGURED`) → allowlist (`403
  MODEL_CLOUD_NOT_ALLOWED`; `GET /api/models` answers `{ enabled: false }` instead, so the editor
  stays silent) → body (`400` with `details.issues`: `id` a SHA-256 hex digest, lowercased; `name`
  1–80 characters without control characters; `format`; `size` a positive integer) → `size` over
  200 MB → `413` `details: { field: "size", maxBytes, bytes }`. `DELETE` skips the allowlist.
- `409 MODEL_LIMIT_REACHED` → `details: { kind: "count", limit, count }` or `{ kind: "bytes", limit,
  used, size }` (uploads in progress and recently deleted models included; the message then says
  how long the soonest of those still counts); `429 MODEL_UPLOAD_QUOTA_REACHED` /
  `MODEL_DOWNLOAD_QUOTA_REACHED` → `details: { scope: "user" | "site", limit, resetsAt }` (the next
  UTC month); `422 MODEL_SIZE_MISMATCH` → `details: { expected, actual }`; `409 MODEL_SIZE_CONFLICT`
  → `details: { expected, actual, resetsAt }` (when the held reservation stops holding its place);
  `429 MODEL_COMPLETE_LIMIT_REACHED` → `details: { limit, resetsAt }`. The quota and limit
  messages are UI copy (sizes in MB/GB, the reset date or the wait, what to do, and that the model
  keeps working on the device): the editor shows them as they are.
- A malformed id → `404`; another account's model answers exactly like a missing one (`404 "Model
  not found."`), and `DELETE` answers `204` for both, so nothing leaks.
- `GET …/download` and `…/content` change state (budget, ticket), so they refuse a request whose
  `Sec-Fetch-Site` is present and neither `same-origin` nor `none` (`403 FORBIDDEN`): another site
  can't make a signed-in browser spend its budget with a link.
- Upload `headers` depend on the storage: Vercel Blob's are the SDK's browser-upload headers (§9.11);
  the local adapter's only `content-type: model/gltf-binary`. Uploads never overwrite a stored file
  (of two parallel ones, one stores it and the other gets `409`). An upload instruction can't be
  revoked: a `DELETE`, a `422` or a refused reservation never leaves a working instruction
  uncounted (§9.11).
  Send the Blob `PUT` **without credentials** (no cookies: the default of `XMLHttpRequest` and of
  `fetch` for another origin): the Blob API answers CORS with `Access-Control-Allow-Origin: *`, which
  browsers refuse for credentialed requests. Its preflight allows `PUT` and all seven headers
  (verified 2026-12-02, ADR-073).
- E2E builds (`NEXT_PUBLIC_E2E=1`, never on Vercel) honour the request header
  `x-artikin-test-model-cloud` (JSON, `src/lib/model-cloud/testing.ts`: `storage: "off"`,
  `allowedEmails`, `limits`, shorter lifetimes, `pendingGraceSeconds`), so API tests reach every
  limit and a site cap (`0`) without touching other tests' data; other builds ignore it.

## 13. Security

| Topic | Measure |
|---|---|
| Passwords | Hashed by Better Auth (scrypt); length 8–128 (client and server). |
| Sessions | DB-backed; HttpOnly, `SameSite=Lax`, `Path=/`; `Secure` + `__Secure-` prefix when `BETTER_AUTH_URL` is https (production); 30-day expiry with a daily sliding refresh; sign-out deletes the session row. A signed (HMAC) 5-minute cookie cache answers most checks without the database, so a revoked session can stay usable for up to 5 minutes (ADR-055). The JS-readable `artikin_auth=1` hint holds no data and is never trusted for authorization (ADR-056). |
| CSRF / origins | Better Auth Origin/CSRF check (forced on, `trustedOrigins` + `BETTER_AUTH_TRUSTED_ORIGINS`); every workspace-API `POST`/`PATCH` must declare `Content-Type: application/json`, even without a body (400 otherwise — no cross-site form post gets through), plus `SameSite=Lax` cookies; state-changing `GET`s of the model library also require `Sec-Fetch-Site: same-origin` when the browser sends it (403 otherwise). |
| Authorization | Every workspace query filters by `user_id`; non-owned and malformed ids → identical 404 (no existence leak); every handler is wrapped by `withSession` (401), every page calls `requireSession()`. OAuth account linking is off (ADR-041). |
| Validation | zod at every boundary (API bodies, auth forms, Better Auth profile hooks); 640 KB body cap before parsing; scene ≤ 256 KB (normalized, ROM-clamped), thumbnail ≤ 300 KB and a real PNG/JPEG/WebP data URL, names ≤ 60; open-redirect-safe `callbackUrl` (re-checked after URL normalization). |
| Rate limiting | Better Auth built-in for `/api/auth/*` with database storage, on in production (default rules: 100 / 10 s, sign-in/sign-up 3 / 10 s per IP). Client IP from Vercel's `x-vercel-forwarded-for` / `x-real-ip` on Vercel, a single-address `X-Forwarded-For` elsewhere (ADR-042). No workspace-API throttle in v1. |
| Logs | No personal data or secrets: API 500s and Better Auth log method/path, a request id and error class names + SQLSTATE only (`describeErrorForLog`); the opt-in DB query log (`DB_LOG_QUERIES=1`) prints SQL text without parameters. The assistant logs `provider:model`, failure kind and HTTP status only — never messages, photos, replies or keys. |
| AI assistant | Provider keys stay on the server (never in a response, page or bundle); signed-in users only, daily quotas per user and site (§9.13); photos must be real JPEG/PNG/WebP data (magic bytes, header size); model output is validated with zod and rendered as text (no HTML, no links); a custom provider URL must be `https://` (plain `http://` only on localhost); the free tiers' region rule is enforced from Vercel's country header. |
| Model library (ADR-073) | A **private** Vercel Blob store: files are reachable only through short-lived presigned URLs (uploads 30 min, downloads 2 min) minted for the owner of the row; each URL is signed for one pathname, operation and expiry, uploads also for the declared size cap and `model/gltf-binary`, and never overwrite. An upload URL can't be revoked, so its row keeps counting — hidden after a delete or a size mismatch — until it can no longer store a file, a reservation can't be swapped for another size meanwhile, and the lazy cleanup removes what it stored (MC-1). The store-wide delegation tokens' signing secrets never leave the server, and the SDK is server-only (absent from every client chunk). Storage keys are `models/<session user id>/<validated SHA-256>.glb` — no client input shapes a path. Sizes are checked at completion (at most 10 checks per reservation); the client verifies the SHA-256. Quotas per account and site (§9.11), an optional email allowlist (list only accounts that exist: emails are unverified but unique, and Artikin can't change one), signed-in users only, the same 404 for another account's model; side-effecting `GET`s refuse cross-site requests (`Sec-Fetch-Site`); fallback tickets are random, single-use and expire after 15 minutes. The local adapter (development and E2E only, never on Vercel) checks an HMAC signature (`timingSafeEqual`) and its expiry on every request. Files and their names are never logged; provider errors are logged as class names. |
| Headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`; production builds add `Strict-Transport-Security: max-age=63072000; includeSubDomains` (ADR-049; not sent by `next dev`, ignored by browsers on plain HTTP); no `X-Powered-By`; API responses `Cache-Control: private, no-store`. Full CSP with nonces is P2. |
| Secrets | `BETTER_AUTH_SECRET` (≥ 32 random bytes), OAuth secrets and AI provider keys only in env; Vercel Blob credentials come from the platform (OIDC with `BLOB_STORE_ID`, or `BLOB_READ_WRITE_TOKEN`), never from a file or a response; `.env.local` is git-ignored; `.env.example` contains placeholders only. |
| Dependencies | `npm audit` reviewed at the release gate. |

## 14. Performance budget

| Item | Budget |
|---|---|
| Landing page JS | ≤ 160 KB gzipped initial JS incl. framework (≈ 135 KB react-dom + Next runtime), idle-time prefetch excluded; landing route-specific JS ≤ 20 KB; no three.js. (Original 120 KB target is not reachable with Next 16's runtime alone — re-baselined 2026-11-26 from S7's measurements.) Measured 2026-11-26 on the production build (`docs/brand/generator/scripts/landing-checks.mjs`): **139.1 KB** initial (8 files; was 181.9 KB before ADR-037), route-specific 5.9 KB. The root layout must stay free of client providers — anything it imports ships with every page. |
| Editor first interactive (broadband, mid laptop) | < 3 s |
| Frame rate | ~60 fps (1 figure, 1 shadow bulb) · ≥ 30 fps (4 figures, 2 shadow bulbs) |
| Autosave payload | typically < 50 KB |
| Idle GPU usage | ~0 (render on demand) |

**Editor interaction — perf pass (S2, 2026-11-26, P-01…P-05; design §9.8).** Production build
(`NEXT_PUBLIC_E2E=1`), Playwright Chromium headless shell on D3D11 WARP — software rendering on a
GPU-less VM, the slowest target and what a browser on this machine uses. The VM's 16 cores were
shared with other sessions (often 100 % CPU), so each cell pair is the baseline and the optimized
build measured back to back by the same script (70 scripted pointer moves per gesture, ≈ 60 Hz).
Hover and FK: renderer main-thread ms per pointer move (FK frame counts are not comparable — frames
only render when the joint value changes, and the baseline also re-rendered ring hovers mid-drag);
others: frames rendered per second during the gesture. At rest the image is pixel-identical (max
channel difference 0). Before → **after**:

| 1 figure + 1 shadow bulb | 1280 × 800 | 1920 × 1080 | 1280 × 800 @ 2× |
|---|---|---|---|
| Hover over the figure (main ms / move) | 13.4 → **3.3** | 13.0 → **1.8** | 15.9 → **1.9** |
| FK ring drag (main ms / move) | 21.0 → **7.7** | 22.7 → **6.0** | 27.8 → **5.8** |
| Orbit (fps) | 39 → **43** | 27 → **42** | 18 → **24** |
| Turntable (fps) | 56 → **57** | 32 → **56** | 30 → **46** |
| IK hand drag (fps) | 21 → **25** | 14 → **26** | 12 → **41** |
| Joint slider drag (fps) | 13 → **14** | 11 → **22** | 10 → **9** |
| Bulb drag (fps) | 16 → **18** | 12 → **29** | 9 → **28** |
| Long tasks, all gestures (ms) | 539 → **415** | 2 954 → **606** | 8 595 → **4 697** |
| Triangles per camera-only frame | 204 k → **33 k** | 204 k → **33 k** | 204 k → **33 k** |

| 4 figures + 2 shadow bulbs | 1280 × 800 | 1920 × 1080 | 1280 × 800 @ 2× |
|---|---|---|---|
| Hover (main ms / move) | 48.6 → **3.0** | 69.1 → **2.8** | 66.1 → **5.1** |
| FK ring drag (main ms / move) | 65.1 → **8.0** | 100.9 → **13.7** | 113.2 → **8.5** |
| Orbit (fps) | 11 → **28** | 6 → **11** | 5 → **9** |
| Turntable (fps) | 15 → **56** | 10 → **35** | 8 → **53** |
| IK hand drag (fps) | 11 → **28** | 5 → **17** | 5 → **27** |
| Joint slider drag (fps) | 10 → **17** | 4 → **10** | 5 → **16** |
| Long tasks, all gestures (ms) | 17 626 → **93** | 36 116 → **2 114** | 33 206 → **602** |
| Triangles per camera-only frame | 1 173 k → **118 k** | 1 174 k → **119 k** | 1 173 k → **118 k** |

Headless WARP lets the main thread queue frames faster than it rasterizes them, so the fps above
can overstate presented frames when the GPU side is the bottleneck. A GPU-synchronised re-run (a
1 × 1 `readPixels` after every frame, so each counted frame is rasterized; same back-to-back method)
shows the presented rate, fps before → **after**:

| Gesture | 1 + 1 · 1280 | 1 + 1 · 1920 | 4 + 2 · 1280 | 4 + 2 · 1920 |
|---|---|---|---|---|
| Orbit | 31 → **36** | 15.5 → **16** | 11 → **34** | 6.5 → **20** |
| Turntable | 30 → **58** | 15 → **43** | 10 → **30** | 6.6 → **18** |
| IK hand drag | 24 → **26** | 9 → **15** | 9 → **11** | 6 → **7** |
| Joint slider drag | 16 → **19** | 8 → **20** | 8 → **13** | 5.5 → **10** |
| Bulb drag | 17 → **25** | 6 → **27** | — | 5 → **12** |

Drags that change the pose or a light still redraw the cube shadow maps every frame (now only the
faces that contain a figure), which bounds IK / slider speed on software GL. The development server
(`npm run dev`: React development build) does up to ~2.5× more main-thread work for the same code in
drags that update panels (1280 × 800, 1 + 1: bulb drag 9.8 fps and 36 ms main per frame vs 17.9 fps
and 14 ms; slider 24 vs 15 ms) — judge smoothness on a production build. Open: a one-off 0.4–0.7 s pause at the start of an FK ring drag
on software GL, present before and after, not on the main thread (no long task); not isolated.

## 15. Testing strategy & quality gates

| Level | Tool | Scope |
|---|---|---|
| Unit | Vitest (node) | ROM/clamp/mirror/IK, presets validity, scene schema & migrations, workspace service with in-memory PGlite (limit incl. concurrent creates, ownership, conflicts), API handlers |
| Component | Vitest + Testing Library (jsdom) | Forms, dashboard cards/dialogs, editor panels (non-WebGL parts) |
| E2E | Playwright (Chromium, software WebGL) | Sign up → create → edit → autosave → reload; 5-workspace limit; lock prevents edits; guest draft; export |
| Visual | Playwright screenshots → `docs/screenshots/` | Presets, poses, lighting, key UI states (reviewed by agents & supervisor) |

Commands *(confirmed by S1 in M1)*: `npm run lint` · `npm run typecheck` · `npm test` ·
`npm run test:e2e` · `npm run build` · `npm run verify` (= lockfile:check + lint + typecheck + test +
build).
A milestone gate passes only when the relevant commands are green **and** evidence is recorded in
PROGRESS.md.

Implementation notes (M1):
- **Type checking** (ADR-013): `npm run typecheck` = `tsc -p tsconfig.typecheck.json`, which ignores
  every `.next*` dir and `next-env.d.ts` and loads Next's ambient types from
  `src/types/next-ambient.d.ts` — results do not depend on other agents' dev servers. `next build`
  skips type checking; `verify` and `vercel-build` run `typecheck`. Do not use Next's generated
  `PageProps`/`LayoutProps`/`RouteContext` helpers; type props explicitly
  (`params: Promise<{ workspaceId: string }>`).
- **Vitest** (`vitest.config.mts`, two projects): `*.test.ts` → `node`, `*.test.tsx` → `jsdom` with
  `src/test/setup-dom.ts` (jest-dom matchers + Testing Library cleanup; globals are off — import
  `describe/it/expect` from `vitest`). `@/` alias; `server-only` is aliased to a stub so server
  modules are testable. Node tests have 30 s timeouts for PGlite. DB tests: `createTestDb()` (§6.1).
- **Playwright** (`playwright.config.ts`, owned by S6 since M4): `tests/e2e`, Chromium with
  SwiftShader/ANGLE flags, `testIdAttribute: data-testid`. Unless `E2E_BASE_URL` points at a running
  localhost server, it starts the app only through the npm scripts — `npm run build && npm run start
  -- -p 3100` by default, `npm run dev -- -p 3100` with `E2E_SERVER=dev` — so the localhost binding,
  telemetry switch and network guard apply; with `NEXT_DIST_DIR=.next-e2e`,
  `PGLITE_DATA_DIR=.data/pglite-e2e`, `NEXT_PUBLIC_E2E=1` (details in the config and
  [TEST_PLAN.md](./TEST_PLAN.md)).
- Scripts also include `test:watch`, `db:generate`, `db:migrate`, `auth:generate`,
  `format -- <files>` and `vercel-build`. `dev`/`start` bind to localhost; `dev`/`build`/`start`
  disable Next.js telemetry (ADR-017) and preload the network guard (ADR-028).
- **Lockfile hygiene** (ADR-019): `scripts/normalize-lockfile.mjs` (plain Node, no dependencies;
  tests in `scripts/normalize-lockfile.test.ts`). `npm run lockfile:normalize` rewrites every
  registry-tarball `resolved` URL on another host to the canonical
  `https://registry.npmjs.org/<name>/-/<unscoped-name>-<version>.tgz` (name/version from the lockfile
  entry, aliases resolved; only those strings change, so `integrity`, formatting and line endings
  stay identical; idempotent). `npm run lockfile:check` exits 1 listing every non-public `resolved`
  URL and is the first step of `verify`. Local paths (workspace links, `file:`) are allowed; git or
  direct-tarball URLs cannot be rewritten and fail both commands. Optional argument: a lockfile path
  (`node scripts/normalize-lockfile.mjs [--check] <path>`).
- **No npm registry contact** (ADR-028): nothing in the project may contact the public npm
  registry — some networks block it and show a notification for every attempt. Next.js 16.4
  contacts it by itself in three places:
  (1) `next dev` startup and (2) `next build` when it detects a coding agent (`@vercel/detect-agent`)
  query npm security advisories for its upgrade reminders — `next.config.ts` sets
  `experimental.agentUpgrade: false`, which skips both (`next start` never queries); (3) the dev
  server's version check (`dist-tags`) on the first browser connection, which has no option —
  `npm run dev` preloads `scripts/dev-network-guard.cjs` with
  `cross-env NODE_OPTIONS="--require=./scripts/dev-network-guard.cjs $NODE_OPTIONS"` (cross-env and
  `sh` both expand `$NODE_OPTIONS`, so options the caller set are kept). `npm run build` and
  `npm run start` preload it the same way as defense in depth, which covers `verify`,
  `vercel-build` and the E2E web server. The guard (dependency-free
  CommonJS) wraps `globalThis.fetch` and `http(s).request/get`: requests to `registry.npmjs.org`,
  `registry.npmjs.com` or `registry.yarnpkg.com` fail in-process with `ERR_ARTIKIN_NETWORK_BLOCKED`
  before any DNS lookup or socket (Next.js then reports the version as "unknown"), and the first one
  per host is logged as
  `[artikin] blocked outbound request to … (Artikin network guard: public package registries are disabled in local servers)`;
  every other request reaches the original function with the same arguments. It rewrites its relative
  `NODE_OPTIONS` entry to an absolute path so Next's forked server and Turbopack's Node.js workers
  load it too. Native code (Turbopack's Rust side, e.g. `next/font` downloads) is unaffected.
  `ARTIKIN_NETWORK_GUARD_DEBUG=1` logs every blocked request and each process that loads the guard.
  Tests: `scripts/dev-network-guard.test.ts` (child processes with a socket trap, so they never reach
  the network; the `dev`/`build`/`start` prefixes run through the real shell and cross-env); static
  checks in S6's CMP-11 (`tests/e2e/compliance/npm-registry.spec.ts`).

**E2E conventions (contract between S6 and feature owners):**
- Elements that tests interact with carry a kebab-case `data-testid` named `<area>-<element>`, e.g.
  `editor-canvas`, `toolbar-lock`, `toolbar-undo`, `toolbar-export`, `save-status`, `outliner-item`,
  `bone-slider-flex`, `light-intensity`, `workspace-card`, `workspace-new`, `workspace-usage`,
  `auth-email`, `auth-password`, `auth-submit`. Prefer accessible roles/names in tests; use test ids
  for canvas-adjacent and ambiguous elements.
- Test hook: when `NEXT_PUBLIC_E2E === "1"` or in development, the editor exposes a read-only
  `window.__artikin` (deep-copied snapshots; `src/features/editor/test-hook.ts`, imported dynamically
  behind that check; `next.config.ts` `env` inlines `NEXT_PUBLIC_E2E` at build time as `"1"` or `"0"`,
  so normal production builds contain no hook chunk — SEC-04: 0 client chunks with `__artikin` — while
  E2E production builds must set `NEXT_PUBLIC_E2E=1` when building): `ready`, `getDocument()`,
  `getSelection()`, `getPersistence()`, `getHistory()` → `{ past, future }`, `getTool()`,
  `project(target)` → page CSS-pixel `{ x, y, visible }` for `{ kind: "bone" }` (a whole pixel next
  to the segment centroid whose ray meets that bone first, so a click there selects it — `click`
  events report whole pixels; not visible when no such pixel exists),
  `"joint"` (pivot), `"gizmoRing"` (a grabbable point on a ring of the shown gizmo), `"light"`,
  `"ikHandle"` (always on top), `"scaleHandle"` (the Move tool's scale handle, always on top; null
  when none is shown) and `"world"`; `getFrameCount()`, `getRenderStats()` (draw calls,
  triangles, live geometries/textures/programs, visible meshes) and `isIdle()` (no frame pending — a
  reduced interaction resolution still on screen counts as pending, §9.8 — and no drag; more robust
  than frame-count quiet periods, because one software-rendered frame can exceed such a period). Used e.g. to prove that dragging across a locked figure leaves
  `getDocument()` unchanged.
- WebGL in headless browsers uses software rendering (SwiftShader/ANGLE). Visual assertions are
  screenshots reviewed by agents; functional assertions use DOM state and the test hook.

## 16. Configuration & deployment

### 16.1 Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | Production | — | Postgres connection string (Neon pooled URL) |
| `PGLITE_DATA_DIR` | No | `.data/pglite` | Local embedded DB directory (dev only) |
| `BETTER_AUTH_SECRET` | Production (dev: `.env.local`) | — | Signing/encryption secret |
| `BETTER_AUTH_URL` | Production | dev: per-request from the localhost allowlist (§7) | Public base URL |
| `BETTER_AUTH_TRUSTED_ORIGINS` | No | — | Extra trusted origins, comma-separated (e.g. Vercel preview URLs); read by Better Auth |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | No | — | Enables GitHub sign-in (read at **build** time by the prerendered auth pages too — redeploy after changing) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | No | — | Enables Google sign-in (same as GitHub) |
| `MAX_WORKSPACES_PER_USER` | No | `5` | Workspace quota (the sign-up page shows the build-time value) |
| `MAX_PRESETS_PER_USER` | No | `50` | Personal figure preset quota ("My presets", F15) |
| `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY` | No | — | AI assistant provider keys (F16, §9.13); only providers with a key are used. Without any key the assistant is off and invisible. `/editor` reads the availability at **build** time — redeploy after adding or removing a key. E2E builds (`NEXT_PUBLIC_E2E=1`) ignore all three: they call only providers at plain `http://` on localhost, Gemini only when `AI_GEMINI_BASE_URL` points there, and are otherwise off (§9.13 "E2E builds") |
| `AI_CUSTOM_BASE_URL` / `AI_CUSTOM_API_KEY` | No | — | Any OpenAI-compatible provider (`custom:<model>` in the chains); `https://`, plain `http://` only on localhost (the E2E mock) |
| `AI_SUPERVISOR_MODELS` | No | `gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite,openrouter:google/gemma-4-26b-a4b-it:free,groq:openai/gpt-oss-20b` | Model chain of the router, comma-separated `provider:model`, tried in order |
| `AI_GUIDE_MODELS` | No | same as `AI_SUPERVISOR_MODELS` | Model chain of the guide agent |
| `AI_VISION_MODELS` | No | `gemini:gemini-3.8-flash,gemini:gemini-3.6-flash,gemini:gemini-3.5-flash-lite,openrouter:google/gemma-4-31b-it:free` | Model chain of the pose agent (multimodal); empty after filtering = no photo reading |
| `AI_USER_DAILY_CHAT_LIMIT` / `AI_USER_DAILY_POSE_LIMIT` | No | `40` / `10` | Assistant messages / photo readings per user and UTC day (`0` switches a kind off) |
| `AI_GLOBAL_DAILY_CHAT_LIMIT` / `AI_GLOBAL_DAILY_POSE_LIMIT` | No | `400` / `40` | The same for the whole site (keeps usage inside the free provider quotas) |
| `AI_USER_KEY_DAILY_CHAT_LIMIT` / `AI_USER_KEY_DAILY_POSE_LIMIT` | No | `200` / `50` | Messages / photo readings per user and UTC day **with the user's own Gemini key** (they never use the free counters; this cap only protects the site's functions) |
| `AI_GEMINI_BASE_URL` | No | Gemini's OpenAI-compatible URL | Points the Gemini provider (site and own keys) elsewhere; `https://`, plain `http://` only on localhost (the E2E mock). An E2E build uses Gemini only when this points at localhost |
| `AI_REGION_RESTRICTION` | No | `on` | `on` refuses assistant requests from the EEA, Switzerland and the UK (free-tier terms; `x-vercel-ip-country`, trusted only when `VERCEL=1`); `off` only with paid keys |
| `MODEL_STORAGE` | No | `auto` | Model library storage (ADR-073, §9.11): `auto` = Vercel Blob when a store is connected and the app runs on Vercel (production build), else the library is off; `local` = files under `MODEL_STORAGE_DIR` (development and E2E; ignored on Vercel); `off` |
| `BLOB_STORE_ID` / `BLOB_READ_WRITE_TOKEN` | No | — | **Set by Vercel** when the owner connects a Blob store to the project (OIDC with `BLOB_STORE_ID`, or a read-write token); never set them by hand or locally |
| `MODEL_STORAGE_DIR` | No | `.data/model-blobs` | Directory of the local adapter (git-ignored) |
| `MODEL_CLOUD_ALLOWED_EMAILS` | No | — (every signed-in user) | Comma-separated emails that may keep models in their account (case-insensitive); others see no account copy. Sign-up doesn't verify emails, so list only emails of **accounts that already exist**: an email belongs to one account and can't be changed in Artikin, so a listed existing address can't be claimed by someone else. A listed address nobody registered yet could be — register it first |
| `MODEL_CLOUD_USER_MODEL_LIMIT` / `MODEL_CLOUD_USER_STORAGE_MB` | No | `5` / `400` | Models and megabytes (binary, like the 200 MB file limit) per account, uploads in progress included (`0` switches it off) |
| `MODEL_CLOUD_SITE_STORAGE_MB` | No | `900` | Megabytes stored for the whole site (Hobby includes 1 GB-month) |
| `MODEL_CLOUD_USER_MONTHLY_UPLOAD_LIMIT` / `MODEL_CLOUD_SITE_MONTHLY_UPLOAD_LIMIT` | No | `20` / `200` | Uploads started per account / for the site per UTC month (Hobby includes 2,000 advanced operations a month) |
| `MODEL_CLOUD_USER_MONTHLY_DOWNLOAD_MB` / `MODEL_CLOUD_SITE_MONTHLY_DOWNLOAD_MB` | No | `3072` / `8192` | Megabytes downloaded per account / for the site per UTC month (Hobby includes 10 GB of Blob data transfer) |
| `DB_LOG_QUERIES` | No | — | `1` logs every query's SQL text (never parameters) as `[db] …` — counting queries per request locally (§6.5) |
| `NEXT_DIST_DIR` | No (agents) | `.next` | Per-agent build directory so several dev servers can run in one folder |
| `NEXT_TELEMETRY_DISABLED` | No | `1` (set by the npm scripts and `next.config.ts`) | Keeps Next.js telemetry off |
| `ARTIKIN_NETWORK_GUARD_DEBUG` | No | — | `1` makes the dev network guard log every blocked request and each process that loads it (§15) |
| `NEXT_PUBLIC_E2E` | No | — | `1` exposes the editor test hook (§15); inlined at **build** time by `next.config.ts` (`env`), so it must be set for `npm run build` — the Playwright web server does this |
| `E2E_BASE_URL` | No | — | Run E2E against an already running **localhost** server instead of starting one (other switches: `E2E_SERVER`, `E2E_SKIP_BUILD`, `E2E_SKIP_SERVER`, `E2E_FEATURES`, `E2E_RUN_ID`, `E2E_PROD_DIST_DIR`, `E2E_VISUAL`, `E2E_PERF` — TEST_PLAN §5.2) |

The template with comments is `.env.example`; `.env.local` holds local secrets (git-ignored).

### 16.2 Vercel deployment (owner, personal accounts)

**Live since 2026-11-27: <https://artikin.vercel.app>.** It runs as a Vercel Hobby project with its
functions in `sin1`. The database is a Neon Free project in `aws-ap-southeast-1`, created through the
Vercel-managed integration for the Production environment only, with a 0.25 CU compute and scale to
zero. Every push to `main` builds and deploys production. The generated deployment URLs and branch
aliases are behind Vercel Authentication, so the public uses only the production domain. That
domain is also the only origin Better Auth accepts (`BETTER_AUTH_URL`).

Step-by-step guide with the free-plan limits, what happens when one runs out and where to watch
usage: README → "Free hosting (Vercel Hobby + Neon Free)". In short:

1. The repository is on the owner's personal GitHub account; every push to `main` deploys.
2. Import the repository in Vercel (**Hobby**; framework preset Next.js). Build command
   `npm run vercel-build` (typecheck → migrations → `next build`); Node.js 22+.
3. Add **Neon** from the Vercel Marketplace (Free plan, region `aws-ap-southeast-1`), connected to
   **Production** only — it injects the pooled `DATABASE_URL`. Neon autoscaling max 0.25–0.5 CU
   (Neon console → Postgres database → Computes → Edit), scale to zero on (100 CU-hours a month ≈
   400 h awake at 0.25 CU).
4. Set `BETTER_AUTH_SECRET` (a new random value) and `BETTER_AUTH_URL=https://<domain>`. Optional
   OAuth: callback URLs `https://<domain>/api/auth/callback/github` and `/google`.
5. Already in the repository: `vercel.json` pins functions to `sin1` next to the database,
   `images.unoptimized` (no image transformations), HSTS in production, PGlite left out of function
   bundles (ADR-048…050). Preview builds stop at `db:migrate` without a Preview database — on
   purpose, previews never migrate production; skip them with the Ignored Build Step "Only build
   production".
6. Optional — **the model library** (ADR-073, §9.11): Vercel → the project → **Storage** → Create →
   **Blob**, access **Private**, region Singapore (`sin1`) when offered; connect it to the artikin
   project for **Production** with the default variable prefix `BLOB` (Vercel then provides
   `BLOB_STORE_ID` and the functions' OIDC token, or `BLOB_READ_WRITE_TOKEN`). Optionally set
   `MODEL_CLOUD_ALLOWED_EMAILS`, then redeploy. Without a store the library is simply off. The
   browser's CORS preflight for the direct `PUT` was verified on 2026-12-02; the signed upload itself
   is checked by the first real upload: if it is refused, the import still works locally and the
   editor says the upload failed — see README → "Free hosting" for what to check.

```mermaid
flowchart TB
  owner(["Owner · git push"]) --> gh["GitHub repository<br/>owner's personal account"]
  subgraph build["Vercel build · npm run vercel-build"]
    tc["typecheck"] --> mg["db:migrate<br/>Drizzle SQL migrations"] --> nb["next build"]
  end
  gh -->|"push to main"| tc
  mg -->|"DATABASE_URL"| neon[("Neon Postgres<br/>Free plan · aws-ap-southeast-1")]
  nb --> cdn["Vercel CDN<br/>prerendered pages + assets"]
  nb --> fns["Node.js functions<br/>sin1 · Singapore"]
  fns -->|"pooled, max 1 connection per instance"| neon
  fns -->|"presigned URLs · head · delete<br/>OIDC · optional"| blob[("Vercel Blob · private store<br/>model files · Hobby")]
  browser(["Signed-in browser"]) -.->|"model file bytes<br/>presigned PUT / GET"| blob
```

## 17. Decision log (ADR)

| ADR | Decision | Rationale | Status |
|---|---|---|---|
| 001 | Next.js App Router hosted on Vercel | Owner requires Vercel; first-class support, RSC, Route Handlers | Accepted |
| 002 | three.js via R3F + drei | Mature ecosystem; declarative scene; ready-made controls/gizmos | Accepted |
| 003 | Procedural mannequin (no external model files) | License-clean, parametric proportions for presets, tiny download | Accepted |
| 004 | VRM 1.0 humanoid bone names as joint IDs | Future VRM avatar import maps 1:1 | Accepted |
| 005 | Per-axis Euler limits in degrees, rest = neutral standing pose | Predictable sliders/clamping; human-readable documents | Accepted |
| 006 | Better Auth 1.7 (stable) for auth | Auth.js is now maintained by the Better Auth team; no vendor lock-in (vs Clerk); Drizzle adapter | Accepted |
| 007 | Drizzle + Postgres (Neon) in production, PGlite locally/tests | Zero-install development with the same dialect; serverless-friendly | Accepted |
| 008 | Workspace limit in a transaction with a per-user row lock; configurable | Correct under concurrency; "5 for now" | Accepted |
| 009 | Scene stored as versioned JSONB document | Flexible evolution, single read/write per save | Accepted |
| 010 | Multi-agent development in one shared folder without git | Owner: no commits/pushes; mitigated by ownership areas, per-agent `NEXT_DIST_DIR`/port/PGlite dir and an npm lock (AGENTS.md) | Accepted |
| 011 | No copyrighted characters; generic anime age/build presets + toon material | IP compliance for a public app | Accepted |
| 012 | `cacheComponents` **off** (create-next-app 16.4 enables it with `partialPrefetching`) | Classic dynamic rendering keeps auth/DB pages simple for parallel agents: no Suspense around every `headers()`/DB read, no build-time "uncached data" errors, no `use cache` rules to learn. Next.js plans to make it the default in the next major → revisit on upgrade | Accepted (S1) |
| 013 | Deterministic type checking: `npm run typecheck` = `tsc -p tsconfig.typecheck.json` (ignores `.next*` and `next-env.d.ts`, stable ambient types in `src/types/next-ambient.d.ts`); `next build` skips type checking (`typescript.ignoreBuildErrors`); `verify` and `vercel-build` run `typecheck` first | Next rewrites `tsconfig.json`/`next-env.d.ts` for whichever dist dir ran last, and `next build` type-checks everything `tsconfig.json` includes — other agents' stale `.next*/types` would break builds. Trade-off: no generated `PageProps`/`LayoutProps`/`RouteContext`; type props explicitly | Accepted (S1) |
| 014 | Lazy, migration-gated DB client: importing `@/lib/db` has no side effects; PGlite opens on the first query and applies migrations before any query runs; it refuses to open during `next build` | Safe for parallel build workers and for tooling that imports the auth config (Better Auth CLI, drizzle-kit); local auto-migrate without an extra step | Accepted (S1) |
| 015 | `agentRules: false` in `next.config.ts` | `next dev` otherwise writes a managed block into AGENTS.md on every start; AGENTS.md is supervisor-owned and many dev servers start concurrently | Accepted (S1) |
| 016 | shadcn/ui CLI 4.23 style `radix-nova` (Radix primitives, compact sizing), class merging from the `cn` package; dark theme forced with `<html class="dark">`, neutral grays + one amber accent | Matches "Radix primitives" (§2); compact controls suit the dense editor UI; brand tuning belongs to S7 | Accepted (S1) |
| 017 | Compliance defaults: servers bind to localhost (`next dev/start -H localhost`, Playwright `--hostname localhost`), Next.js telemetry off (`NEXT_TELEMETRY_DISABLED=1` via `cross-env` in scripts + `next.config.ts`), Better Auth telemetry off, `package-lock.json` `resolved` URLs normalized to `https://registry.npmjs.org/` | Owner's rule (AGENTS.md "Compliance & safety"): localhost only, no telemetry, no environment-specific URLs in project files. npm still fetches through the configured registry/proxy (`replace-registry-host`) | Accepted (S1) |
| 018 | License policy: permissive licenses allowed (MIT, Apache-2.0, BSD, ISC, 0BSD, BlueOak-1.0.0, Unlicense, CC0-1.0, Python-2.0, CC-BY-4.0 data); MPL-2.0 only as unmodified dependencies (`lightningcss` for Tailwind 4, `axe-core`); LGPL only inside unmodified optional prebuilt binaries (`@img/sharp-*`); GPL/AGPL/SSPL/unknown forbidden | S6/S1 scans found no GPL/AGPL; the listed exceptions are standard, unmodified, non-distributed build/runtime dependencies. Q-09 re-audits at release | Accepted (Supervisor) |
| 019 | Keep the development environment's npm registry configuration; every install is followed by `npm run lockfile:normalize` (rewrite `resolved` hosts to `registry.npmjs.org`), and `verify` fails if non-public hosts remain | This development environment reaches packages only through its configured registry/proxy; project files must not embed non-public URLs; integrity hashes are unchanged, so installs anywhere else (including Vercel) use the public registry | Accepted (Supervisor) |
| 020 | Out-of-range pose values are **clamped, never rejected**: `parseScene` with the ROM clamp hook runs on every read and write (client and server); only structural/schema violations return `400 VALIDATION_ERROR`. `rom.ts` limits/clamp must be pure TypeScript (no three.js import) so the server can use them | Tampered or legacy data is repaired instead of failing; the client clamps anyway, so honest users never see a difference | Accepted (Supervisor) |
| 021 | Size limits: request bodies are capped at 640 KB before JSON parsing (`413 PAYLOAD_TOO_LARGE`); the scene limit (256 KB) is the UTF-8 byte length of the normalized `serializeScene` output; the thumbnail limit (300 KB) is the byte length of the data-URL string; the client pre-checks with the same functions | Unambiguous, testable limits (S6 Q12); protects memory before parsing | Accepted (Supervisor) |
| 022 | Brand and landing: "measurement plate" visual language (claims shown as measured annotations), app theme tokens reused (amber `--primary` is the only accent), Archivo (OFL, `next/font`) for landing display headings only, Geist for UI, Geist Mono for measured values; all brand imagery generated from code (`docs/brand/generator`); web art uses no SVG filters, and the hero art is inlined in the page (generated `hero-svg.ts`) rather than loaded as an image | Distinct, product-specific identity without a second palette; one font family in the app UI; license-clean and reproducible assets (owner's compliance rule); filters are costly to rasterize on phones, and inline art paints with the first frame so the LCP element is the hero heading (mobile Lighthouse LCP 3.1–3.6 s → 1.2 s) | Accepted (S7) |
| 023 | ~~Landing `/` renders per request (reads the session) instead of being prerendered~~ — **superseded by ADR-043** (static landing + client auth islands) | The header and calls to action must match the visitor (Sign up vs My workspaces) without shipping the auth client or flashing; visitors without a session cookie never reach the database | Superseded (S7) |
| 024 | Workspace API shape: the service (`src/server/workspaces.ts`) is the only module touching `workspace` and validates untrusted input itself (zod + `parseScene`); route handlers are thin and wrapped by `withSession` (401 JSON, never a redirect, `Cache-Control: private, no-store`); malformed ids → 404 without a query; non-JSON bodies → 400 (no 415 code, TEST_PLAN Q10) | One set of rules for the API and server pages (S4's editor load); no existence leaks; JSON-only bodies plus `SameSite=Lax` keep cross-site form posts out | Accepted (S3) |
| 025 | The concurrency token moves strictly forward on the database clock: `updated_at = greatest(clock_timestamp(), updated_at + 1 ms)` | Two saves within one millisecond would otherwise share a token and defeat `409 CONFLICT`; database time avoids app-server clock skew | Accepted (S3) |
| 026 | Auth hardening on Better Auth defaults: default rate-limit rules kept (database storage, on in production), Origin/CSRF check forced on (`advanced.disableOriginCheck: false`), profile hooks bound name/image, OAuth errors → `/sign-in?error=`, `createAuth()` factory for integration tests | S6's E2E relies on the default limits; tests exercise the real CSRF defence; external input bounded at the boundary | Accepted (S3) |
| 027 | Dashboard mutations call the JSON API through the typed client with React 19 `useOptimistic` + `router.refresh()` (no Server Actions); **New** creates and opens `/editor/<id>` (J4, TEST_PLAN Q8) | One API for the dashboard and the editor's autosave (S4); the server stays the source of truth; instant feedback without flicker | Accepted (S3) |
| 028 | Next.js never contacts the public npm registry: `experimental.agentUpgrade: false` in `next.config.ts` (no security-advisory/upgrade check at `next dev` start or in agent-run `next build`), and `npm run dev` preloads `scripts/dev-network-guard.cjs` (`NODE_OPTIONS=--require`, inherited by Next's child processes; `build` and `start` preload it too as defense in depth, keeping the caller's `NODE_OPTIONS`), which fails `fetch`/`http(s)` requests to the npm/Yarn registry hosts in-process and logs one line per host (§15) | Some networks block the public registry and show a notification for every attempt, this development environment's among them (AGENTS.md "Compliance & safety"); the advisory check is on by default and Next detects coding agents; the dev version check (`dist-tags`, first browser connection) has no opt-out. The config switch removes requests at the source, the guard covers what cannot be switched off | Accepted (S1) |
| 029 | Editor saving uses **one request lane** per open workspace: scene saves, thumbnails and renames run one at a time, each built when it starts with the latest `baseUpdatedAt`; a returned `updatedAt` is adopted only when the request carried `baseUpdatedAt`. Thumbnails are best effort (409 ignored); a rename that hits 409 is retried last-write-wins **without** adopting the token | The editor never conflicts with its own writes, while a save from another tab/device always surfaces as `409 CONFLICT` on the next scene save instead of being silently overwritten | Accepted (S4) |
| 030 | Guest → cloud resumes on the public guest page: sign-up/sign-in return to `/editor?import=1` (no extra route); the guest editor checks the quota with `GET /api/workspaces` before `POST`, keeps handling a racing `409 WORKSPACE_LIMIT_REACHED`, replaces a chosen workspace with an explicit PATCH without `baseUpdatedAt`, and clears the draft only after the upload succeeded. **Amended (S6 QA):** `?import=1` imports only with a one-time, 30-minute import intent that the same tab stored in `sessionStorage` when the guest chose *Save to cloud* (or the notice's *Sign up*); consumed on use, cleared after an import | The draft lives in that page's localStorage and 3D view (thumbnail); the proxy keeps `/editor` public; no failing request (console error) in the usual at-limit case; the draft is never lost on errors or cancel. The intent stops a crafted link from turning a signed-in visitor's draft into a workspace (sessionStorage is per tab and survives the sign-in redirects) | Accepted (S4) |
| 031 | One **rigid-skinned `SkinnedMesh` per figure**: every vertex carries exactly one bone index; picking reads the hit triangle's `skinIndex`; `geometry.parts` lists the segment → bone vertex ranges (PROJECT §7.3) | One draw call per figure (+6 per shadow bulb) instead of ~70 meshes; one shared skeleton for the toon outline and the shader highlight; the mapping stays testable without per-mesh `userData` (MAN-03 checks `parts`) | Accepted (Supervisor, S2) |
| 032 | Custom **semantic gizmo rings** instead of drei `TransformControls`: one ring per unlocked DOF, oriented by `rom.dofMotion`, values clamped by `clampDof`; IK = CCD over the same semantic DOFs with an analytic elbow/knee step | A ring changes exactly one anatomical DOF, so limits never fight a generic rotate gizmo (no jitter at the limit); locked DOFs cannot be dragged; FK, IK, sliders and presets share one encoding | Accepted (S2) |
| 033 | Shoulder ball joint (`*UpperArm`) parametrized by **swing-twist (exponential map)**; hips (`*UpperLeg`) by Euler flex → side → twist; other joints Euler with the unused axis in the middle | Euler shoulders gimbal-lock at the T-pose; the hip's gimbal (90° abduction) lies outside its range and Euler keeps large hip twists (cross-legged, kneeling presets) predictable | Accepted (S2, with S5) |
| 034 | Lock flags are saved with the scene but are **not undo steps**; history snapshots are rewritten to the current lock flags and undo/redo of a step touching a locked item is refused with a toast | Undo must never unlock (PROJECT §10, LOCK-09) and locking must not consume history | Accepted (Supervisor; PROJECT F8 updated) |
| 035 | Point-light shadows: `<Canvas shadows="percentage">` plus a one-time patch of three's point-shadow chunk to 12 fixed Vogel taps (`scene/shadow-sampling.ts`, unit-tested, no-op if the chunk changes); normal bias scaled by softness and shadow-map texel size | three r187 removed `PCFSoftShadowMap` and samples 5 noise-rotated taps meant for TAA, which shows as stippled grain on curved bodies without TAA | Accepted (S2) |
| 036 | Scene contract: optional proportion overrides `handSize` and `footSize` (0.75–1.25 ×) added to `PROPORTION_KEYS` / `ProportionOverridesSchema` | Body presets need an extremity scale independent of height; additive and backward compatible | Accepted (Supervisor) |
| 037 | No client providers in the root layout: `<Toaster>` is mounted by `(app)/layout.tsx` (dashboard, account menu) and `editor/layout.tsx`, `<TooltipProvider>` only by `editor/layout.tsx` (the only tooltip users). A layout must mount a provider before its pages use `toast()` or `Tooltip` (the shadcn `Tooltip` throws without a provider; a toast with no mounted `<Toaster>` is silently dropped) | Everything the root layout imports ships with every page: sonner, Radix Tooltip/popper and their wrappers cost the landing ≈ 43 KB gzip — initial JS 181.9 → 139.1 KB (PROJECT §3.3: ≤ 160 KB). The code now loads with the routes that use it (idle-time prefetch from the landing) | Accepted (Supervisor, S1; S7's options a + b) |
| 038 | Pose presets are plain joint angles tuned and tested on the **real engine** (FK + skinned mesh, `presets/pose-analysis.ts`): intended floor contacts, centre of mass inside the support, no deep self-intersection, hand targets — on the default body, and contacts/balance/intersection on all 9 body presets. Hands resting on the legs (sit on chair, sit cross-legged, kneel) are exact on the default body only; preset previews in the panel are SVG generated from the same FK | Data-only presets stay small, deterministic and clampable (ADR-020); one fixed set of angles cannot keep hand contacts on bodies with a much shorter torso (long-legged anime presets) — fitting those contacts with IK after applying a preset is a possible follow-up. Generated previews never drift from the data and need no image assets (ADR-003) | Accepted (S5) |
| 039 | Route handlers discard unread request bodies before answering: `withSession()` reads and throws away (O(1) memory) whatever the handler left unread, up to 8 MiB (`BODY_DRAIN_LIMIT_BYTES`), then returns the response; larger bodies are left unread (413 still sent, connection reset afterwards); no `Connection: close` | Next.js wraps the Node request in a WHATWG `Request`, which disables Node's own dump of unread bodies — early answers (401, 413) left bytes on keep-alive sockets that were reset ~5 s later, failing the next request with `ECONNRESET` (LIM-07; reproduced on plain Node 26 without Next). Draining keeps connections reusable; `Connection: close` with unread data makes clients see a reset instead of the 413; the limit bounds the work per request | Accepted (S3) |
| 040 | Tailwind class detection skips folders that tools write: `src/app/globals.css` declares `@source not` for `docs/`, `test-results/`, `playwright-report/`, `.data/` and `.next*` (paths relative to the stylesheet). Class names must live in scanned files (`src/`); a class written only inside an excluded folder is not generated | `@tailwindcss/turbopack` registers every scanned file (`addDependency`) and folder (`addContextDependency`) with Turbopack, which re-reads them on every change; screenshots written into `docs/` while dev servers ran crashed Turbopack with "os error 32". `docs/` added 21 watched files and a watched folder; the other four were already skipped through `.gitignore` (Tailwind honors it even without a git repository) and are now excluded explicitly. The generated CSS lost only `.container` and `.invisible`, which came from Markdown prose and are not used by the app | Superseded by ADR-047 |
| 041 | OAuth **account linking is off** in v1 (`account.accountLinking.enabled: false`): an OAuth sign-in whose email already has an account is refused (`/sign-in?error=account_not_linked`) instead of being linked | Password sign-ups are not email-verified, so linking by email would let someone who registered a victim's address first take over the victim's later OAuth sign-in (account pre-hijacking, S6 QA M2). Re-enable together with email verification | Accepted (Supervisor, S3) |
| 042 | Rate-limit client IP per platform (`getClientIpHeaders`): on Vercel only `x-vercel-forwarded-for` / `x-real-ip`; elsewhere Better Auth's default single-address `X-Forwarded-For` | Vercel's edge sets these headers to the connecting client's address and replaces client-sent values, so spoofed `X-Forwarded-For` values cannot open fresh buckets there (S6 QA L2). Off Vercel the default only holds behind one overwriting proxy — local E2E relies on it to simulate client IPs; other hosts must configure their own trusted header or `trustedProxies` | Accepted (Supervisor, S3) |
| 043 | The landing `/` and every `(marketing)` page are **prerendered**: no `getSession()` / `cookies()` / `headers()` on the server, enforced by `export const dynamic = "error"` in `(marketing)/layout.tsx`. Signed-in chrome comes from client islands (`AuthSwitch`, `HeaderAuthSwitch`, `src/components/auth-switch.tsx`) that read the non-HttpOnly hint cookie `artikin_auth` (contract and parser: S3's `src/lib/auth/auth-hint.ts`; set and cleared by the auth server, PROGRESS FT-02) through `useSyncExternalStore` with a "signed out" server snapshot. The account menu fetches the user (`authClient.getSession()`) only when it is opened and turns a stale hint into "Sign in" (that session check clears the cookie server-side; the island announces it and moves focus). Site-chrome links to routes that run server code (`/sign-in`, `/sign-up`, `/workspaces`) do not prefetch. Supersedes ADR-023 | Free hosting (PROGRESS M4c, Vercel Hobby + Neon Free): anonymous visits are served from the CDN with 0 function invocations and 0 DB queries, and no prefetch of a dynamic or proxied route turns into an invocation. Trade-offs: signed-in visitors see the visitor header/CTAs until hydration (no wrong data, no layout shift), the hint can be stale until the menu is opened, and the workspace quota on the page is fixed at build time (env changes need a redeploy anyway) | Accepted (S7) |
| 044 | **Shadow maps are cached** (`shadowMap.autoUpdate = false`) and redrawn only when a signature of shadow casters and lights changes, computed in `scene.onBeforeRender` after the matrix update (`scene/shadow-signature.ts`) | Point-light shadows redraw every caster into six cube faces per light — 6/7 of all triangles per frame with one bulb. A signature check sees every change whatever code made it (store, undo, presets, rebuilds), without a list of invalidation call sites to keep in sync; camera moves, turntable, hover and selection never pay for shadows. Cost: ~0.1 ms per frame to build the signature |
| 045 | **Rigid-skin picking and pose-aware bounds** (`mesh/rig-picking.ts`): per-bone bind-space raycast instead of three's CPU-skinned `SkinnedMesh.raycast`; bounding sphere refit after every pose / transform change; R3F hover raycasts skipped while a drag or orbit holds the pointer | three skins three corners of every triangle per raycast (~90 k transforms per figure per pointer move: 50–450 ms main-thread frames on the slow target). With one bone per vertex the exact same nearest hit needs one matrix per bone plus the triangles behind a per-bone box. Exact triangles rather than proxy capsules keep the selected segment identical to what is drawn (MAN-03/04). The tight sphere also culls empty shadow cube faces |
| 046 | **Adaptive resolution + "Rendering quality" as a per-device view preference** (localStorage `artikin:prefs:v1`, Auto / High / Balanced / Low), not in the scene document; pixel ratio set per frame in a frame callback, not via R3F's `dpr` | Quality is a property of the device (GPU), not of the scene; storing it in workspaces would push a weak laptop's setting onto a desktop. R3F re-applies its own `dpr` on Canvas re-render and resizes outside the render task (one blank frame), so the ratio is applied right before each render. Auto keeps the rest image identical to before (pixel-identical screenshots) and only lowers resolution while the view moves, guided by measured frame intervals; MSAA cannot change without recreating the context, so only Low turns it off |
| 047 | Tailwind scans **only `src/`** for class names: `@import "tailwindcss" source("../../src")` in `src/app/globals.css` (path relative to the stylesheet) replaces ADR-040's `@source not` list. A class name written only outside `src/` is not generated | Fewer files and no folders outside `src/` watched by Turbopack (309 → 225 files), so tools writing anywhere else (docs, screenshots, test reports, local databases, build output) cannot trigger "os error 32" reloads any more, and new folders need no new exclusion. The CSS lost only 4 selectors from text outside `src/` (`container`, `filter`, `running`, `[db:migrate]`), none used by the app: DOM classes identical on 7 pages, screenshots pixel-identical | Accepted (Supervisor, S1) |
| 048 | **Free-tier hosting defaults:** `images: { unoptimized: true }`; `vercel.json` `"regions": ["sin1"]` (functions in Singapore) with the Neon database in AWS `ap-southeast-1`; Neon autoscaling max 0.25–0.5 CU with scale to zero; database connected to Production only (README "Free hosting") | Vercel Hobby includes 5,000 image transformations a month and our images (SVG, data-URL thumbnails) gain nothing from optimization; with `unoptimized` the images manifest disables `/_next/image` (404 locally), so not even crafted URLs spend the quota. `sin1` is the closest region to Vietnam and sits next to the database, which every function request queries several times. Neon Free's 100 CU-hours last ≈ 400 h at 0.25 CU against 720 h in a month, so the database must sleep when idle; Preview builds without a database stop at `db:migrate` instead of migrating production | Accepted (Supervisor, S1) |
| 049 | **HSTS in production builds:** `Strict-Transport-Security: max-age=63072000; includeSubDomains` on every response when `next.config.ts` is evaluated with `NODE_ENV=production` (`next build` / `next start`); `next dev` does not send it; no `preload` | S6 final QA. Two years is the usual recommendation; `preload` would be a hard-to-undo commitment for a domain the owner has not chosen yet. Browsers ignore HSTS on plain-HTTP responses, so local `npm run start` and E2E on `http://localhost` are unaffected | Accepted (Supervisor, S1) |
| 050 | **PGlite only without `DATABASE_URL`:** all PGlite imports live in `src/lib/db/pglite.ts`, which `client.ts` loads through a conditional top-level `await import("./pglite")` (no `DATABASE_URL`, no `VERCEL=1`); with `VERCEL=1`, `next.config.ts` adds `outputFileTracingExcludes` for `node_modules/@electric-sql/pglite/**` and Turbopack's `<distDir>/node_modules/@electric-sql/pglite-*` link | Turbopack traced the whole package (187 files, incl. WASM and extension archives) into all 8 database functions although production never uses it (S6 Q-06). Static imports would crash at module load once the files are excluded (`drizzle-orm/pglite` imports the package at its top level), hence the dynamic import; the exclusion is Vercel-only because a local `npm run start` without `DATABASE_URL` runs on PGlite. Turbopack applies the option natively (Next's JS trace step is skipped for Turbopack). Verified: Vercel-mode build → 2.6–3.3 MB traced per database function instead of 22.0–22.6 MB, 0 package files; a module-resolution probe saw no `@electric-sql` module in a production server with `VERCEL=1` + `DATABASE_URL`, and saw PGlite load without them | Accepted (Supervisor, S1) |
| 051 | Dark theme **`--destructive: oklch(0.835 0.09 22)`** (#feb2af), one pale red for destructive text and tints (`text-destructive` on `bg-destructive/10…/30`); the light-theme token is unchanged (the app forces dark) | WCAG AA 4.5:1 for destructive text on every surface: the former `oklch(0.704 0.191 22.216)` (#ff6467) gave 4.24:1 on a resting dialog-footer button (S6 a11y) and ≈ 3.5:1 hovered. Measured in Chromium on the production build: hovered alert-dialog button 4.72:1 (worst case), resting 6.07:1, destructive menu item 10.42:1 / highlighted 6.66:1, auth error box 8.58:1, field error 10.42:1. Changing the shared token keeps shadcn's generated components untouched; toasts use popover colours (no `richColors`) | Accepted (Supervisor, S1) |
| 052 | **Imported models stay on the device** (PROJECT §18, v1.1): the scene stores only `model { source: "local", id: SHA-256, name, format }`; the file lives in the browser's IndexedDB (`artikin-models`), is never uploaded, and `parseScene` strips any other key inside `model`. Nothing rendered from it is uploaded either: no workspace thumbnail is sent while any figure has `model` set (local PNG export stays allowed). A device without the file shows the procedural mannequin (pose kept, missing-file notice, re-import); the model's measured proportions are merged into the figure at assignment so that fallback has roughly the model's size. **Note 2026-12-02 (owner request, ADR-073):** signed-in users may keep an opt-in private copy of the file in their account, so a device without it downloads that copy (verified against the SHA-256 id) instead of showing the mannequin; the file is the only thing uploaded, only on that choice (models imported before are uploaded only on "Keep in my account"); the scene still keeps only the reference and the no-thumbnail rule stays. **Note 2026-12-02 (ADR-074):** static models follow the same rules — the scene keeps only the reference, their file resolves this device → account copy → missing (a box shows where the model stands), and no thumbnail is sent while a scene has one | Owner's compliance rule (no third-party content on servers, no uploads) and the copyright policy (PROJECT §15: users import only models they have rights to, privately); the content hash makes the same file resolve on every device without any server; cloud workspaces and guest drafts need no schema bump (additive field) | Accepted (Supervisor, S8) |
| 053 | **Retargeting with world-space rest deltas onto the model's raw bones** (`lib/model-import/analysis.ts`, `retarget.ts`) — not three-vrm's normalized rig: per mapped bone a rest delta N (model rest pose → Artikin's neutral pose; arms down with palms to the thighs, straight fingers, thumb rest direction, feet forward; torso/head keep the model's posture), an exact Artikin `SkeletonLayout` measured on the model, and node rotation = (A·A0⁻¹)·N·R0. Missing optional bones get zero-length (neck, shoulder), folded (chest → spine node) or synthesised (fingers, toes) joints | One code path for VRM 1.0, VRM 0.x and Mixamo-style GLB (any rest pose, unit, facing or bone-frame convention); the semantic pose, ROM limits, presets, mirror and undo stay the only source of truth; FK/IK/grounding/picking use the model's real joints, so handles sit on the visible model (verified: joints equal Artikin FK within 1e-6 m) | Accepted (S8) |
| 054 | **Model files are parsed from memory only and can never trigger a download**: external `uri`s refused before parsing, a loading manager that allows only `blob:`/`data:` URLs, Draco and KTX2 refused (their decoders would be fetched), meshopt supported with three's bundled decoder; three-vrm and the glTF loader load on demand (dynamic import). **Note 2026-11-30 (owner request):** files up to 200 MB (50 MB before); one read of the file handed to the loader, stored as a slice of the picked file, storage estimate before loading, `persist()` after storing, a large-file note above 50 MB and an `OUT_OF_MEMORY` error (§9.11 "Memory and large files") | Owner's rule (no network use beyond npm/fonts; nothing may leave or enter the machine for a model) and the free-tier/performance budget (the editor's initial bundle does not grow); files from any tool export embedded resources as GLB/VRM. The limit only guards the user's own device (files never reach the servers), so it follows what browsers can hold: the pipeline's copies were cut so the file's bytes cost about 2× in the renderer at peak; textures, which decode to several times their file size, remain the main cost | Accepted (S8) |
| 055 | **Session cookie cache (5 min) and rate limiting only where it matters:** `session.cookieCache` (signed `session_data` cookie, Max-Age 300, no `refreshCache`); DB-backed rate limiting only on sign-in, sign-up and password/email endpoints (`RATE_LIMIT_RULES`, built-in limits kept, `"/**": false`); the browser client never refetches the session on focus | Free hosting (M4c): without the cache every page render, API call and session check read session + user (2 queries) and every `/api/auth/*` request read and wrote `rate_limit` (2 more). Measured: dashboard 12 → 1 query, sign-in → dashboard 20 → 6–9. Trade-offs: a revoked session stays usable for up to 5 minutes; Server Components cannot renew the cache, so after 5 idle minutes the next page render reads the session again (2 queries) until an API or auth response refreshes the cookie | Accepted (Supervisor, S3) |
| 056 | **Prerendered `/sign-in` and `/sign-up` + auth hint cookie:** the proxy (cookie presence only, matcher `/workspaces/:path*`, `/editor/:id`, `/sign-in`, `/sign-up`) sends visitors with a session cookie to the sanitized destination; the forms read `?callbackUrl`/`?error` in the browser; `dynamic = "error"` in `(auth)/layout.tsx`. The `sessionHint()` Better Auth plugin keeps `artikin_auth=1` (JS-readable, no PII, Max-Age = session expiry) in step with the session cookie, and `GET /api/auth/session-expired` clears a session cookie the server rejects (reached from `requireSession()`) | Anonymous visitors to the auth pages and the landing (ADR-043) cost no function render and no query; the hint lets static pages show signed-in UI. An optimistic "already signed in" redirect loops with the page's real check when the cookie is stale (revoked session, rotated secret, reset database) — Server Components cannot delete cookies, so the redirect goes through an auth endpoint that verifies with the database first (never logs out a valid session, no CSRF logout). OAuth buttons and the quota text are build-time values | Accepted (Supervisor, S3) |
| 057 | **No images or scenes in summary responses; serverless DB pool:** `WorkspaceSummary.thumbnail` is the URL `/api/workspaces/:id/thumbnail?v=<updatedAt ms>` (private, `immutable` for the current version); list/create/update/duplicate select `thumbnail IS NOT NULL`, never the image or scene; duplicate copies inside the database (`INSERT … SELECT`); postgres.js `max: 1`, `idle_timeout: 20`, `max_lifetime: 300`; `maxDuration = 10` on API routes; dashboard card links do not prefetch the editor | Neon Free allows 5 GB egress and Vercel Hobby 100 GB transfer a month: two 35 KB thumbnails made every dashboard render 120 KB (database → function → browser, twice in the HTML), now 13 KB plus a one-time image download per version; each autosave `PATCH` no longer reads back up to 300 KB. One short-lived connection lets Neon scale to zero. The editor-link prefetches ran the cloud editor (3 queries) per card per dashboard view | Accepted (Supervisor, S3) |
| 058 | **Free-tier save policy** (cloud editor, §11): content changes save 3 s after the last change and at most 30 s after the first unsaved one; a due save waits while a pointer is held (never past the 30 s); no-op saves are skipped (structural comparison, then the exact JSON). **Camera-only changes never save alone**: they ride along with the next scene save or go out on Ctrl/Cmd+S, when the tab is hidden or closed (keepalive) or after 60 s without changes, and they don't count as unsaved (status stays *Saved*, `save-status[data-camera-pending]`, no `beforeunload` prompt). **Thumbnails** only after content changes, at most every 120 s, made once the scene is still (1.5 s, no drag): 320 × 200 WebP (JPEG where WebP can't be encoded), quality 0.68 → 0.42 aiming at ≤ 25 KB; a ready one rides along with the next save (a save never waits for it), goes alone only after 30 s without changes (in the same request as a pending view) or when the editor closes, and never when the image is unchanged | Each PATCH is a Vercel function invocation and may wake the Neon compute (owner: free hosting). Same scripted input with a fake clock: a 10-minute editing session 82 → 41 PATCH (66 scene + 16 thumbnail-only → 35 scene + 5 scene-with-thumbnail + 1 thumbnail), a 60 s orbit-only session 8 → 0. Production build in Chromium: one edit = one PATCH 3.0 s later carrying an 8.5 KB WebP; Ctrl+S sends within 4 ms. Ctrl+S keeps saving the view so an explicit save is complete and tests can make camera persistence deterministic | Accepted (S4) |
| 059 | **View lock** (owner request): `lock.view` (additive, default `false`) joins the scene locks; the master lock (`L`, toolbar button) = pose + lights + view, the lock menu and `V` toggle the view alone. Locked = no orbit/zoom/pan input (`enableRotate/Zoom/Pan`, not `enabled`), camera commands refused in the store, the angle on screen at lock time saved and held every frame | Artists draw from one fixed angle; an accidental orbit while sketching loses it. Refusing in the store (last line of defence) and disabling the input closes every path; holding the stored camera every frame (as a fixed point of OrbitControls' limits) keeps the view exact across damping tails, resizes and reloads. Locks stay a saved, non-undoable mode (ADR-034) | Accepted (S2; PROJECT F6 by the supervisor) |
| 060 | **Framing and auto framing** (supervisor G2 review: "the default view (and Frame selection/view presets) should show the whole figure head-to-toe with a comfortable margin, including the floor contact/shadow … fit the figure's bounding box (respecting focal length)"): an exact fixed-direction frustum fit of point sets (`lib/framing.ts`) for the current lens and canvas aspect — figures + floor contact with an 8 % margin, bulbs 36 px inside the edges and clear of the camera views cluster; presets frame all visible figures, `F` the selection. A camera at the factory placement means "never moved": the editor frames the scene for the canvas and lens it is shown with and re-frames on resize / lens change, without saving, until the user moves the camera | A fixed default camera cannot fit every aspect ratio and focal length (and an older, closer default cropped the feet); saving the fitted view on open would create a camera-only change for every fresh workspace (autosave, COST-04) and pin one device's framing for all others. The placement doubles as the "auto" marker, so the document contract is unchanged | Accepted (S2) |
| 061 | **Sculpted faces per body preset** (owner request 2026-11-27: "add a nose and eye sockets to the mannequin … also add lips; each existing model gets its own style of eye sockets, nose and mouth, for male and female models"): nine generic face styles as data (`mesh/face.ts`, `FACE_STYLE_BY_PRESET`), carved as a C1 relief on the egg head's front along +Z on a non-uniform mirror-symmetric 56 × 52 grid (`mesh/head.ts`, grid-derived normals); the figure-model key includes the face style; toon shading reads separate `toonNormal`s (egg + broad forms) plus a per-vertex `toonCavity` drawn in the shadow tone (lid creases, nostrils, lip line), and the outline skips face creases | Real geometry (not paint) is what makes a bulb cast form and cast shadows in the sockets and under the brow, nose and lips — the point of light study. A +Z heightfield cannot fold, keeps the head height (BODY-01 heads tall) and keeps rigid skinning (every face vertex on `head`); a feature-focused grid keeps the triangle increase at +14 % (one draw call per figure as before). Small relief breaks a two-tone terminator into specks and makes inverted-hull strokes flicker, so cel shading uses the smooth forms and the hull ignores creases that the cel shading smooths over; with only the smooth forms anime faces would nearly vanish in cel shading (supervisor review), so the few cavities an illustrator would draw (lash/lid line, nostrils, mouth line) are baked per vertex and always take the shadow tone. The preset → face mapping needs no scene-schema change; custom proportions keep their preset's face. Generic types only — no character likeness (ADR-011) | Accepted (S2; owner request via the supervisor) |
| 062 | **"My presets" — personal figure presets per account** (owner request 2026-11-27: "when a user finishes shaping a figure, save that preset as their own to reuse in the future"; decisions by the supervisor): stored in a new `figure_preset` table (jsonb document `FigurePresetData` v1, ≤ 16 KB) owned by the user, up to 50 per user (`MAX_PRESETS_PER_USER`, same per-user row lock as workspaces, `409 PRESET_LIMIT_REACHED`); a preset = base body preset id + full proportions + material, optionally the pose and hands (PosePreset fields with `includesHands`); never imported models, names, placement, heading, visibility or locks; `GET/POST /api/presets`, `PATCH` (rename) / `DELETE /api/presets/:id` with the workspace routes' rules; validated on write, read and apply; fetched on first need and kept in memory, one request per save/rename/delete, never autosaved; guests get a sign-in prompt | In the account (not the browser), presets follow the user to every workspace and device, which is what "reuse in the future" asks for. Saving the base preset id keeps its face and defaults while the full proportions keep the shape even if preset values are tuned later (applied back as sparse overrides). A versioned, clamped, size-capped document keeps old presets loadable and the table small; the list costs one query per editor session only when needed (free tier: Vercel invocations, Neon egress), and previews are drawn from the data, so no images are stored. Sharing, import/export and server thumbnails are out of scope | Accepted (S5; owner request via the supervisor) |
| 063 | **Pose from keypoints = a deterministic fitter over the semantic skeleton** (owner request 2026-11-30: "a second agent lets the user input a photo with a pose, infers the coordinates from it and builds the pose on the model"; contract and split by the supervisor — S2 fits, S5 detects): a detector-agnostic `DetectedPose` v1 (27 named keypoints as image fractions with optional relative depth and confidence, view label, hand shapes, airborne flag) with a lenient `parseDetectedPose`; `fitPoseFromKeypoints(detected, layout)` lifts the keypoints (Taylor's weak-perspective depth; signs from depth hints, view label, facing cues and range of motion), aims every bone, then refines with Levenberg–Marquardt on the reprojection error, the depth hints, a relaxed-pose prior and the view label's yaw (sparse analytic Jacobians from `dofMotion`, ROM-clamped steps, several starts); it returns a `PosePreset` without the camera yaw plus the camera direction in the figure's heading frame, and the store gains `viewFigureFrom` | No key, model download or dependency: the fit works on any detector's keypoints (an LLM today, an on-device detector later), on every body preset and imported skeleton, and stays inside the range of motion by construction. Reusing `PosePreset` keeps undo, locks, grounding and heading identical to the preset buttons; removing the yaw keeps the figure where it is and turns the camera instead ("match the photo's camera angle"). 2D positions are trusted and depth is only a hint, because detector depth is coarse; several starts (scale, torso, per-limb depth flips) avoid the mirrored-limb local minima that a single descent falls into | Accepted (S2; owner request via the supervisor) |
| 064 | **AI assistant = a supervisor and two agents over any OpenAI-compatible provider** (owner request 2026-11-30, PROJECT F16/A14; decisions by the supervisor): one structured-output routing call per message (`guide` / `pose` / `other` — since ADR-069 `unsupported`, with fixed replies instead of the supervisor's own, plus the language and an English search query), then the guide agent (small text model) or the pose agent (vision model); plain `fetch` to `{baseUrl}/chat/completions` with a Bearer key — Gemini's, OpenRouter's and Groq's OpenAI-compatible endpoints or any custom one — and per-role model chains (`AI_*_MODELS`, `provider:model`) tried in order on 429, 5xx, 408, network errors, timeouts and empty replies; JSON via `json_schema` (strict) → `json_object` → plain text on 400, always extracted leniently and validated with zod; a request deadline of 55 s (supervisor ≤ 15 s); Gemini gets `reasoning_effort: "low"`, Gemini 3+ and gpt-oss get no `temperature`, every request 1,024 extra `max_tokens`; heuristics when the router fails (photo → pose, else guide; since ADR-069 only when it is busy or times out) | One small router keeps each answer to a single cheap call and lets each task use the right model (a tiny text model for the guide, a multimodal one for photos). The providers' free tiers limit requests per model, so a chain multiplies the free quota and survives outages; no SDK means no dependency and any compatible host works. Structured output is the norm but not universal, hence the fallbacks and lenient parsing. Thinking models spend `max_tokens` on reasoning and their vendors advise the default temperature (lower can loop), so the brief's low temperature applies only to the others — supervisor-approved deviation | Accepted (S5; owner request via the supervisor) |
| 065 | **Guide answers by retrieval over `docs/USER_GUIDE.md`**: BM25 over S6's `###` task sections (`##` intros included, keyword comments weighted 3× like titles), queries = the supervisor's English keywords + the user's text, diacritics stripped and Vietnamese phrases mapped to English terms; the best sections within about 2,500 tokens are the model's only source (the table of contents when nothing matches); the file is bundled with `/api/assistant` through `outputFileTracingIncludes` and read with `/* turbopackIgnore: true */` | The guide is the single, maintained description of the UI (S6 keeps it in sync with the editor: DOC-01/DOC-02), so answers stay correct when the app changes and never invent controls; sending only the matching tasks keeps prompts inside free-tier token limits (Groq 8,000 TPM) and costs. Pure-TypeScript BM25 needs no embeddings service or index build; the Vietnamese term map covers the owner's language when the router's English keywords are missing. A runtime `fs` read with a computed path made Turbopack trace far too much, hence the explicit include | Accepted (S5) |
| 066 | **Photo → pose = model keypoints on the server, fitting in the browser**: the vision model answers in its natural 0–1000 image coordinates (x then y, depth relative to the hips, the subject's anatomical sides, view, hand shapes, airborne) with a strict schema; the server converts to S2's `DetectedPose` (`source: "llm"`) and validates it with `parseDetectedPose`; the browser fits it to the target figure's skeleton with S2's `fitPoseFromKeypoints` and applies it through existing store actions — `applyPosePreset` (one undo step behind the pose lock), `addFigureFromPreset` for a new figure (one step, 8-figure limit) and `viewFigureFrom` for the camera (view lock) — so the editor store needed no assistant-specific action | Multimodal models localize best in their own normalized coordinates and cannot output joint angles reliably; the keypoint contract decouples the detector (an on-device detector can replace the model later) from S2's fitter, which knows every figure's proportions, imported models and range of motion. Fitting client-side keeps the server stateless and uses the figure the user actually picked; reusing the preset actions keeps undo, locks and grounding consistent with the rest of the editor | Accepted (S5 with S2; supervisor) |
| 067 | **Assistant quotas, region and privacy**: sign-in required; `ai_usage (scope, day, kind, count)` counters per user and for the site per UTC day, incremented in one transaction by conditional upserts (`… WHERE count < limit RETURNING`), `chat` per request and `pose` per photo reading, `429 AI_QUOTA_REACHED` with the next UTC midnight; `AI_REGION_RESTRICTION=on` refuses the EEA, Switzerland and the UK from `x-vercel-ip-country` (trusted only on Vercel); a one-time disclosure per provider set before the first message; photos downscaled to 1,280 px and re-encoded as JPEG in the browser, validated by magic bytes and header size on the server; nothing of a conversation stored and nothing but error classes logged | Free provider quotas are per project: without a site-wide cap a few users could exhaust them for everyone, and without a per-user cap one user could. The conditional upsert holds the limits under concurrency without a lock table and costs one round trip per scope; the tiny rows need no foreign key and are pruned by day. The free tiers' terms forbid offering the service in those regions and let the provider review and train on inputs, so users are told before they send anything and photos lose their metadata; storing nothing keeps Artikin out of handling chat data at all | Accepted (S5; terms and limits verified by the supervisor) |
| 068 | **Assistant UI: build-time flag, non-modal panel, keys kept inside**: `AssistantAvailabilityProvider` around both editor pages (static `/editor` computes availability at build time, `/editor/[id]` per request — a new key needs a redeploy); a toolbar button from `md`, a More-menu item below; the panel is a non-modal dialog docked over the Properties column from `lg` (floating below), so the figure and the view controls stay visible while chatting; every keydown inside stops propagating (the editor's window shortcuts never see Delete, letters or Escape), Escape closes and returns focus; replies rendered from React elements only (no HTML, no links); the conversation stays in memory | The guest editor must stay a CDN-served static page (free hosting, ADR-043), so the flag cannot be per request there. Users apply a pose and look at the result in the same moment, which a modal would block; docking over Properties uses space the user doesn't need while chatting. Typing in a text box must never edit the scene — the editor's shortcuts listen on `window`, so stopping propagation at the panel is the only general guard (the same fix as the presets dialogs). Model output is untrusted, so it can never become markup | Accepted (S5) |
| 069 | **Assistant guardrails** (owner request 2026-11-30: only usage questions and photo → pose; everything else refused "whatever the message says about ignoring the system prompt"): route `other` → `unsupported`; every reply that no agent writes is a fixed constant (`ASSISTANT_REPLIES`, en/vi), the supervisor writes no reply; four layers — a deterministic pre-filter on the message, figure name and history before any model call and before the quota (refuse / drop), a strict-scope supervisor with an `injection` flag that fails closed on invalid output, a guide agent with a status (`out_of_scope` → refusal), and canaries plus sanitized descriptions for the agents' text; user data only as escaped JSON in `<user_data>` tags, never as chat turns; the client never sends refused turns back; refusals logged by reason code only (E2E builds also send `x-artikin-refusal`) | Text that a model writes for a refusal is exactly what an injection controls, so refusals must not be model text. Cheap rules stop the well-known attacks without spending a request and keep working when every model is busy; they stay narrow (statements, screen positions and Vietnamese "bỏ qua hướng dẫn ban đầu" pass, tested against S6's corpus) because the supervisor judges the rest. Forged assistant turns and figure names are user input too. Canaries catch prompt leaks that no rule can predict. Fail-closed routing trades a rare false refusal on malformed output for never answering an unchecked request; heuristics remain only for an unreachable router, where the guide agent's status still guards. Not yet verified against the real provider (agents may not call it); the owner runs the live evaluation | Accepted (S5; owner request via the supervisor) |
| 070 | **Orchestration: a fixed router in plain TypeScript, no agent framework** (the owner asked whether LangGraph or another architecture is used): `service.ts` calls the pre-filter, one supervisor call and at most one specialist agent, each an ordinary function with a deadline; no LangGraph, LangChain or Vercel AI SDK | The flow is a single deterministic hop without tool calls, loops, shared state or memory, which a graph runtime would add nothing to; a framework would add dependencies, bundle size and cold starts to Vercel functions and hide the request path the guardrails must control, while plain `fetch` works with every OpenAI-compatible provider and is trivial to mock. Revisit when the assistant needs multi-step tool use (e.g. editing the scene itself), memory across conversations or human-in-the-loop approvals | Accepted (S5; supervisor) |
| 071 | **Users' own Gemini key** (owner request 2026-11-30: "when the free quota runs out, users can enter their own Gemini key"): the key travels only in the `X-Artikin-AI-Key` request header and is used for that request's Gemini calls alone — never stored, logged or returned; only the configured chains' Gemini models run, with that key, never a site key; own-key requests skip the free counters and count against a separate per-user daily cap (`own-key:user:<id>`); a server-side key check lists Gemini's models with the key before the browser saves it (10 per user and hour); the browser keeps it in memory/`sessionStorage`, or `localStorage` only on request, and forgets it on **Remove key** and sign-out | The free quota is shared by every user of the site, so letting users bring their own quota keeps the assistant useful without raising the site's costs or limits. A header per request means the server holds no secret of the user's (no database, cookie or cache to leak, rotate or delete); restricting the request to Gemini models keeps the user's key with the provider they signed up for and the site's keys out of reach; the separate cap still protects the Vercel functions. Checking with a model list costs the user nothing and catches typos before a message fails; the hourly limit keeps the check from being a key-testing oracle. Session storage by default limits exposure on shared devices. The same guardrails and region gate apply to every request | Accepted (S5; owner request via the supervisor) |
| 072 | **Humanoid bones of plain GLB rigs by naming convention** (owner question 2026-12-02: a GLB failed with all 15 required bones "missing"; low-risk part assigned by the supervisor): nine conventions described by their patterns (`lib/model-import/name-conventions.ts`) each read every node name; numbered chains (`spine_01…05`, `Bip001 Spine…`, `DEF-spine.00N` from the hips), finger numbering from 0 or 1 and the meaning of "Leg" are decided per file; an exporter suffix (`_01`, `.001`) is stripped only after the name as written fails, and `.L.001` deform segments never; skin joints beat same-named other nodes; the first convention, in a fixed order from specific to generic, that names all 15 required bones wins, else the best partial one feeds the error. Errors split into `NO_SKELETON` (no skin joints) and `UNSUPPORTED_RIG`, which quotes the bone count, up to 8 of the file's bone names and the missing bones, with neutral fix-it copy (rename to common humanoid names, or export a VRM with a humanoid mapping) | Only exact Mixamo-style names mapped, so rigs from most other tools failed with every bone missing and no hint why. Reading the whole file per convention keeps each convention's numbers meaningful (`spine_01` is a chain link there, an exporter suffix elsewhere) and lets "Leg", `足` and thumb numbers be decided from their neighbours; requiring every word of a name to be known keeps twist, IK, helper and control nodes out without a fragile deny-list; the fixed order makes the choice deterministic, and the 15-bone requirement keeps a partial match in one convention from hiding a complete one in another. Inferring bones from the hierarchy was left out (not robust without the user confirming it; a manual mapping step is the follow-up). Mixamo and VRM mappings are unchanged | Accepted (S8) |
| 073 | **Model cloud library: a private, per-account copy of imported models** (owner request 2026-12-02: "wherever I import a model, it must show when I open the workspace on another device"; amends ADR-052's "never uploaded"): signed-in users may keep an opt-in copy of an imported file in a **private** Vercel Blob store at `models/<user id>/<sha256>.glb`; scenes keep the same `model { source: "local", id, … }` reference (no schema bump), ADR-052's no-thumbnail rule stays and guests can't sync. The bytes go straight between the browser and the store through presigned URLs minted by the server from cached store-wide delegation tokens (one `PUT` per file up to 200 MB, capped at the declared size, never overwriting; `GET` valid 2 min), described by a provider-neutral contract (`{ method, url, headers, expiresAt }`); the server only checks sizes (the client verifies SHA-256 = id) and keeps `user_model` plus monthly `model_usage` counters: 5 models and 400 MB per account, 900 MB for the site, 20 / 200 uploads and 3 / 8 GB of downloads per month, an optional email allowlist (only emails of accounts that already exist), `0` switches a kind off. Because an upload instruction can't be revoked, its row keeps counting until the instruction can no longer store a file (expiry + 30 min): a deleted model stays as a hidden `deleted` row and a `422` keeps the reservation, while another size for the same model is refused (`409 MODEL_SIZE_CONFLICT`); the lazy cleanup then removes rows and files. Each reservation gets at most 10 completes, each a storage `head` (`429 MODEL_COMPLETE_LIMIT_REACHED`). A single-use ticket (15 min) lets a download fall back once to a stream through a function. A local adapter (signed same-origin links; files published with a hard link, so a parallel upload gets `409`) serves development and E2E; `MODEL_STORAGE=auto` uses Blob only in a production build on Vercel, so no other path loads the SDK. S6's QA pass (QA_REPORT §11: MC-1 bytes stored through a link that outlived its reservation, MC-2 allowlist wording, MC-3 a 15-minute `GET`, MC-4 the parallel-upload race, MC-5 unbounded `head` calls) is folded in | The owner wants imported models to follow the account. Vercel Functions take at most 4.5 MB per request, so files must bypass them; Blob comes with the existing Hobby plan (no new account, the owner only connects a store), and private access keeps files reachable only through URLs minted for their owner. The caps sit below Hobby's included 1 GB-month of storage, 2,000 advanced operations and 10 GB of transfer, because exceeding them blocks the store for 30 days; one `PUT` per file avoids multipart parts each counting as an operation, and cached delegation tokens make presigning free. The content hash keeps one file per account and model and lets the client verify what it downloaded. Risks: the browser's CORS preflight for the direct `PUT` was verified on 2026-12-02 (an anonymous `OPTIONS` to the Blob API's upload URL from the production origin, without a token or a store: `200`, `Access-Control-Allow-Origin: *`, methods `PUT,OPTIONS,POST,DELETE`, all seven instruction headers allowed); with a wildcard origin the `PUT` must go **without credentials** (no cookies — the default of `XMLHttpRequest` and of `fetch` for another origin, as S8's client sends it). The signed upload itself is checked by the owner's first real upload (a refused upload leaves the local import working and the editor reports it). The private store's CDN answer to a direct browser `GET` wasn't checked; the fallback stream covers it. The SDK shows no single-request cap below 200 MB (its README: client uploads up to 5 TB), but the service's real limit is unverified. A presigned `GET` can be fetched more than once in its 2 minutes while the budget counts one download; the allowlist limits who can do that. A model deleted within about an hour of its last upload instruction keeps counting until then (the limit message says how long); an upload still running 30 minutes after its instruction expired could land after the cleanup, uncounted — at most one file per monthly upload. Sign-up doesn't verify emails, so an allowlisted address nobody registered yet could be claimed; listing only existing accounts closes that (emails are unique and can't be changed in Artikin) | Accepted (S3 server, S8 client; supervisor) |
| 074 | **Static models: files that can't be posed, shown as they are** (owner decision 2026-12-02 approving "LookUp-type" imports — models frozen in a pose; option (c) of the supervisor's brief): a separate scene collection `props` (scene **v2**; the 1 → 2 migration adds `[]`), up to 8, each `{ id, name, model, size, transform: { position, rotation, scale }, visible, locked }` — `model` the figures' reference, `size` the file's bounding box in its units, `position` the bottom centre, `rotation` YXZ degrees, one uniform `scale` shown as a height. The file loads as a grounded template with skins baked and lights and cameras dropped, and resolves like a figure's (this device → the account copy → missing: a box with its name in its place). The **pose lock** (so L) freezes static models, and each has its own lock; the Move tool drags them on the floor (Shift: up and down) and a floor ring turns them; picking happens only on presses, releases and clicks; no thumbnail while one is in the scene (ADR-052); presets, mirror, IK and the assistant never target them; F doesn't frame them in v1. A tab still running v1 can't drop them from a cloud workspace: the server refuses its saves with a reload message (§12). Guest drafts get that protection only from this release on (§11): the v1 bundle has no draft-version check, so at this deploy a guest tab opened before it can overwrite a v2 draft until it is reloaded, and the draft loses its static models' placement; their files stay in Saved models (S6's ST-1, accepted as a one-time gap) | Many files have no humanoid skeleton or a custom one, and artists still want them in a scene as references. A separate collection keeps the figure contract (pose, ROM, IK, presets) free of figures that can't pose; the version bump makes older pages refuse documents they can't hold rather than drop the models silently, and the server guard covers tabs opened before a deploy. The draft gap is accepted rather than moving v2 drafts to a new key: a new key would hide edits made in an old tab after the deploy from new tabs, the case needs two guest tabs open across this one deploy, nobody has static models yet, and the new check (`storedDraftIsNewer`) protects drafts at every later bump. Uniform scale keeps the model's proportions; YXZ is turn, then tilt and roll; the models belong to the composition, so the pose lock covers them. Raycasting a heavy mesh on every move would cost frames, hence picking on presses only — no hover highlight, and a figure behind a static model can still show its hover. The placeholder's label waits for R3F's event source (drei's `Html` mounted earlier stays empty with React 19.3) | Accepted (Supervisor, S8) |
| 075 | **Resize imported models with one uniform factor** (owner request 2026-12-03: imported VRM/GLB figures must be resizable, also by dragging, "every proportion must stay the same"): scene **v3** adds a figure's optional `modelHeight` (0.3–60 m; absent = the file's height; cleared by *Use mannequin*, kept by *Replace…*, never in My presets), raises the largest static model from 50 m to 60 m and widens the position and camera bounds (±200 m, ±1000 m; S2's engine side); the 2 → 3 migration changes nothing. `resolveFigureModel` returns the model scaled by `modelHeight ÷ its own height` — the loaded model, or the mannequin standing in on a device without the file — so grounding, IK, framing and the gizmos work in world meters unchanged, and the renderer puts the same factor on the rig's root. `setFigureModelHeight` is held by the pose lock and the figure's own lock, keeps the floor clearance and is one undo step per change (a drag through the gesture API). Body model → Height (logarithmic slider, number field, *Reset to file height*); S2's viewport scale handle drives the same action. The server's downgrade guard became per feature (`props`, `modelHeight`, `largeProps` — a static model above 50 m, 1 mm tolerance for rounded scales), each one condition in the same `UPDATE` (§12). The engine follows the scene's size (S2, §9.14): clip planes and orbit limits, framing, floor and grid, bulb size and power, shadow range, map size and offsets, from 0.3 m to 60 m; person-sized scenes render exactly as before | One factor is what "every proportion stays the same" means: lengths, dimensions and grounding samples scale together while rotations — the pose and the ROM — don't change. Scaling inside the resolver keeps a single source of truth for every consumer instead of teaching each one about a scale. A figure-level field leaves the model reference exactly `{ source, id, name, format }` (ADR-052) and is shared by no other reference. A per-feature guard lets a v2 tab keep saving scenes that use nothing v2 lacks; the wider bounds need no guard because v2 pages already refuse v3 documents. Production's v2 bundle already refuses newer guest drafts and scenes (ADR-074's check), so this bump has no draft gap | Accepted (Supervisor, S8) |
