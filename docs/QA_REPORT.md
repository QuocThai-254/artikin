# Artikin — QA report (release gate G5)

Owner: S6 "QA & release". Test cases and harness: [TEST_PLAN.md](TEST_PLAN.md). Task status:
[PROGRESS.md](PROGRESS.md) (Q-01…Q-09). This report records the evidence for PROJECT §20 ("security,
performance and accessibility reviews are recorded") and is updated until G5 is signed off.

**Status: release run green on the frozen tree (2026-11-26 20:54–21:04) — every G5 check passed;
G6 (model import, v1.1) is reported separately in §10, the model cloud library's QA and security
pass (ADR-073, 2026-12-02) in §11, the final QA before the push — static models and scene v2
(ADR-074), S3's fixes of MC-1…MC-5 — in §12, and the final QA of resizing imported models (ADR-075,
scene v3) in §13, pushed as 2ff71f1 and live.** What remains is run by the owner after
deploying (§8); watch items are in §9.

## 1. How to reproduce

| Step | Command (PowerShell, project root) |
|---|---|
| Static checks, unit tests, normal build | `$env:NEXT_DIST_DIR=".next-s6"; npm run verify` |
| Full E2E suite on a fresh production build (localhost:3100) | `npm run test:e2e` |
| SEC-04 on the normal build | `$env:E2E_PROD_DIST_DIR=".next-s6"; $env:E2E_SKIP_SERVER="1"; npx playwright test --project=compliance` |
| DEP-06/07 (no PGlite in Vercel functions) | `$env:NEXT_DIST_DIR=".next-s6-vercel"; $env:VERCEL="1"; $env:DATABASE_URL="postgres://localhost:5432/placeholder"; npm run build`, then the compliance project with `$env:E2E_VERCEL_DIST_DIR=".next-s6-vercel"` (any non-empty URL works: the build never connects to the database) |
| Interaction profile (PERF-09, measurement only) | `$env:E2E_PERF="1"; npx playwright test tests/e2e/editor/interaction-perf.spec.ts --workers=1` |
| 10-minute save budget (COST-05) | `$env:E2E_COST="1"; npx playwright test -g COST-05` |
| Screenshots into `docs/screenshots/qa/` | `$env:E2E_VISUAL="1"` with any of the above |

All runs bind localhost only, use fake `@example.com` users and never contact external hosts (the
`networkGuard` fixture fails a test on any non-localhost request).

## 2. Q-01 — full verification

| Run | Result |
|---|---|
| `npm run verify` (2026-11-26, build 15:36) | ✅ exit 0 — lockfile 937/937 public URLs, ESLint, TypeScript, Vitest 34 files / 533 tests, production build |
| `npm run test:e2e` (fresh build) | ✅ **181 / 181** passed in 5.7 min, 0 flaky, 0 skipped |
| Compliance project after the `@axe-core/playwright` install | ✅ 28 passed (1 skipped: SEC-04 scan needs `E2E_PROD_DIST_DIR`) |
| Presets after S5's last change (fresh build 16:55) | ✅ Vitest presets 230 / 230; PRE-03/04/06/07 E2E 4 / 4 |
| S3's security fixes (fresh build 17:03): S3 unit tests + `api` and `ui` projects | ✅ Vitest 183 / 183 (12 files); E2E **76 passed**, 4 skipped (COST checks awaiting the free-hosting work), 0 failed |
| CMP-02 local-path rule tightened (documents fail; any drive-letter path outside test sources; user-profile paths and the local account name — read at run time — everywhere) | ✅ repository hygiene 7 / 7 (×2), 542 committable files, account-name rule active; whole compliance project 28 passed / 1 skipped (SEC-04 normal-build scan) |
| Compliance scan flake (one red run while other sessions saved files) | ✅ fixed in `tests/e2e/helpers/project-files.ts`: entries that vanish between listing and reading (editors' temp file + rename) are skipped. Under simulated file churn the old walk failed 18 / 300 times with `ENOENT`; hygiene + assets + lockfile specs passed 12 / 12 twice |
| Free-hosting work (S1 FT-07, S3 FT-01/02/04, S4 FT-06, S7 FT-05) — `api` + `ui` on a fresh build with a query-logging server (17:35) | ✅ 77 passed, 2 skipped; the only 2 failures were LIM-08 and DASH-03 still expecting data-URL thumbnails (FT-04 contract change, specs updated) |
| Same, all four flags flipped, specs updated: `api` + `ui` + `cloud-editor` + editor `hosting-cost` (fresh build 17:5x) | ✅ 98 passed, 2 skipped (COST-05 long run, COST-06 exact count — both run separately); 2 spec bugs fixed and re-run green: COST-03 (Playwright disables the HTTP cache in routed contexts → own browser) and SAVE-09 (120 s apply between captures, not uploads) |
| `VERCEL=1` normal build (`.next-s6-vercel`, placeholder loopback `DATABASE_URL`, deleted afterwards) | ✅ DEP-06, DEP-07, SEC-04 (59 chunks) green; DEP-07 negative control on the normal build red as intended |
| S4 hardening (19:00 build): SEC-15, SAVE-14, GUEST-08, GUEST-04/05 | ✅ 5 / 5, then GUEST-05 (with its new preview control) and GUEST-08 2 × 2 |
| **Final pass** — `npm run verify` (19:2x, `.next-s6`) | ✅ exit 0 in 62 s — lockfile 951 / 951 public URLs, ESLint, TypeScript, Vitest 57 files / **708** tests, production build. Route table: `/`, `/sign-in`, `/sign-up`, `/editor` static; S8's `/dev/model-import` harness is listed but answers 404 in production (`notFound()`) and is not in the sitemap |
| **Final pass** — compliance project with that normal build | ✅ 30 passed — SEC-04: no test hook in the client chunks (`__artikin`, which also covers S8's `__artikinModelImport`) |
| **Final pass** — fresh `VERCEL=1` build (`.next-s6-vercel`) | ✅ DEP-06, DEP-07 — no PGlite file in any function |
| **Final pass** — `npm run test:e2e` on a fresh E2E build (19:27; every flag on, incl. `viewLock` and `modelImport`; LAND specs held back for S7's copy change) | ✅ **222 passed**, 6 skipped — all opt-in (COST-05, COST-06 exact count, 4 × PERF-09 measurement) — **0 failed, 0 flaky**, 9.0 min. Per project: compliance 31 / 31, api 44 + 1 opt-in, ui 35 / 35, editor 112 + 5 opt-in |
| **Final pass** — COST-06 exact count (the same build served with `DB_LOG_QUERIES=1`) | ✅ list 1, dashboard 1, repeat 1, signed-in `/sign-in` 0, anonymous `/` and `/sign-in` 0 |
| **Final pass** — COST-05, 10 real-time minutes on the same build | ✅ 22 PATCH = 22 scene saves (budget ⌈t / 30 s⌉ + 1 = 22: the script edits for 25 s and pauses 5 s, so each 30-s cycle ends in one save), 5 thumbnails — all inside scene saves (budget 7), largest 6.2 KB; the server log holds no e-mail address |
| **Release run 1** (freeze after S2's ADR-060 framing and S7's landing copy; 20:30) | verify ✅ (Vitest 58 files / 718); `test:e2e` 228 passed, **1 failed**, 6 opt-in skips — A11Y-01 found `aria-prohibited-attr` on the dashboard's loading skeleton (§6; S3 fixed it in `loading.tsx`) |
| **Release run 2 — final, frozen tree** (20:54–21:04) | ✅ `npm run verify` (lockfile 951 / 951, ESLint, TypeScript, Vitest 58 files / **718**, normal build); fresh `VERCEL=1` build; `npm run test:e2e` on a fresh E2E build with every flag on: **230 passed, 6 skipped (all opt-in), 0 failed, 0 flaky**, 9.2 min — compliance 31 / 31 (SEC-04: 61 client chunks of the normal build without the hook; DEP-07: 21 function traces without PGlite), api 44 + 1 opt-in, ui 40 / 40, editor 115 + 5 opt-in |
| Cleanup, then a sanity pass on the cleaned tree | ✅ agent build, data and test-output directories removed, `tsconfig.json` and `next-env.d.ts` back to the default `.next` paths; `npm run lockfile:check`, `npm run typecheck`, `npm run lint` green; no server, Node.js or browser process left, ports 3000–3010 and 3100 free |

## 3. Q-02 — acceptance criteria (PROJECT §6)

Evidence = test ids of [TEST_PLAN.md](TEST_PLAN.md) §2; "unit" ids run in `npm test` (final release run
718/718 ✅), the others in the E2E suite (final release run: 230 passed, 0 failed) unless marked.

| Criterion | Evidence | Result |
|---|---|---|
| F1 — every bone selectable and rotatable | MAN-01/03/04 (unit), POSE-01, POSE-06, A11Y-03 | ✅ |
| F1 — no input path exceeds the ROM limits; stored data clamped | MAN-02, MAN-05…12, POSE-03…05, PRE-02, GUEST-03, MAN-11 (server clamp) | ✅ |
| F1 — preset / proportion changes keep the pose | MAN-13, MAN-14 | ✅ |
| F2 — preset keeps the pose; live sliders; figure stays on the floor | MAN-14, BODY-03…05 | ✅ |
| F2 — generic presets only | BODY-06, IP-01 (CMP), IP-02 (visual review of `presets/*-sheet.webp`, OG image) | ✅ |
| F3 — click selects the expected bone | MAN-03, POSE-01 | ✅ |
| F3 — gizmo, IK and sliders within limits; no NaN / jitter | MAN-07/08, POSE-03/04/05/11 | ✅ |
| F3 — every change undoable; one gesture = one step | POSE-10, HIST-01, PRE-06 | ✅ |
| F4 — camera never changes pose or lights; saved but not undoable; the default view shows the figure and the key bulb | CAM-01…03, CAM-11, LOCK-01 | ✅ |
| F5 — lighting and shadows update live; 0 % = off; body + floor shadows | LIGHT-02…04 | ✅ |
| F6 — lock: no canvas interaction changes locked bones or lights; the master lock (L) also freezes the view — no orbit/zoom/pan (mouse, wheel, touch), view presets, framing, focal length and turntable disabled, the angle survives resizes and reloads; with only pose/lights locked the camera stays free (owner request, ADR-059) | **LOCK-01** (also 3× repeated), LOCK-02…19, JRN-07 | ✅ |
| F7 — 8 figures / 4 lights with a friendly message | SCN-01, SCN-05, SCN-06, LIGHT-05, LIM-09 | ✅ |
| F8 — undo/redo, depth ≥ 100, camera excluded; shortcuts + help | HIST-01…07, LOCK-12 | ✅ |
| F9 — export 1×/2×/4×, transparent, floor; framing = viewport; no helpers | EXP-01…07 | ✅ |
| F10 — ≥ 15 poses, ≥ 8 hand presets within ROM, visually checked | PRE-01…07 (19 poses, 10 hand presets), VIS-04 | ✅ |
| F11 — hashed passwords; protected pages redirect; protected APIs 401 | AUTH-01…16, SEC-11, SEC-12 | ✅ — M1/M2 fixed and verified (§5) |
| F12 — 6th workspace → 409; no cross-user access (404); reload restores the scene | LIM-01…06, ISO-01…08, SAVE-02, SAVE-13, JRN-04, JRN-05 | ✅ — re-run after FT-04/FT-06 |
| F13 — guest draft, save to cloud, replace at the limit; a link alone never imports | GUEST-01…08, SEC-15, JRN-06 | ✅ |
| F14 — landing, CTAs, user menu, SEO + OG | LAND-01…05 | ✅ — re-run after FT-05; label finding (§6) |
| User journeys J1–J7 | JRN-01…03 (`journeys.spec.ts`), JRN-04, JRN-05…07 via LIM/GUEST/LOCK | ✅ |
| §10 lock table | LOCK-02…19 | ✅ |
| §11 limits | LIM-01…11, WS-03, DASH-06, AUTH-06, AUTH-14 | ✅ |

Bugs reported during Phase B (G4a) — all verified fixed: HIST-06 focus return after the help dialog and
SCN-03 focus after "Rename" in the outliner menu (S2; green in the 181/181 run), the default view hiding the
key bulb (S2, new `defaults.ts` camera; CAM-11 ✅ at 1280×800, 1366×768 and 1920×1080), and the connection
reset after an oversized body (S3, ADR-039; LIM-07 now requires a clean 413 ✅).

## 4. Q-04 — performance (PROJECT §3.3, §14)

Measured in headless Chromium with software WebGL (D3D11 WARP) on a shared, often fully loaded machine:
a lower bound, not the integrated-GPU target of PERF-01/02 (owner-run, §8).

| Check | Result |
|---|---|
| Landing initial JS (LAND-04/PERF-03) | ✅ 140.0 KB gzip (≤ 160), route-specific 6.8 KB (≤ 20) — build 17:03 (139.2 / 6.0 KB at 15:36) |
| three.js only on the editor (PERF-04); render on demand (PERF-05) | ✅ |
| Editor ready (PERF-06) | 1.8 s; editor JS 558 KB gzip in 22 files |
| Turntable, 1 figure + 1 shadow bulb | 55 fps, 12 draw calls |
| Turntable, 4 figures + 2 shadow bulbs | 10.8 fps, 38 draw calls, 1.03 M triangles per frame (≈ 20 k per figure × 13 passes: the shadow cube maps dominate) |
| Interaction profile (PERF-09), before S2's performance pass | 4 figures + 2 bulbs at 1280×800: orbit p50 133 / p95 183 ms, FK p95 133 ms, IK p95 133 ms, hover sweep p95 100 ms with 57 long tasks while only 5 frames render; 1 figure + 1 bulb: p95 ≤ 33 ms except orbit at 1920×1080 (p95 50 ms) — recorded at 15:36 on a fully loaded machine |
| After S2's performance pass (P-01…P-05) — interleaved before/after in the quiet window, medians of 2 runs per side | **4 figures + 2 shadow bulbs:** main-thread long tasks **398 → 16** (34.9 s → 1.3 s), frames > 50 ms 660 → 228; p95 at 1920×1080 — FK gizmo 150 → 50 ms, IK 133 → 17, slider 67 → 17, bulb 58 → 17, hover 33 → 17 (at 1280×800 FK 83 → 25, IK 50 → 17); orbit p50 158 → 100 ms (1280: 100 → 42) with ≈ 50 % more frames. **1 figure + 1 bulb:** long tasks 21.5 → 2, frames > 50 ms 16.5 → 3, orbit p95 50 → 33 ms (1920); the old build's 8 s freeze in an IK drag and its > 15 s of continuous rendering after FK/slider drags at 1920 are gone. **Watch item (S2):** 4-figure orbit at 1920×1080 p95 183 → 242 ms, max 183 → 367 ms in both after runs, although throughput rose — rAF intervals without GPU sync under WARP; the owner's real-GPU check (PERF-01/02) decides |

## 5. Q-03 — security

Code review by a security-review agent plus S6 reproduction. No Critical or High findings.

| # | Severity | Finding | Owner | Status |
|---|---|---|---|---|
| M1 | Medium | Open redirect: `callbackUrl=/.//evil.example` normalizes to `//evil.example` (`src/features/auth/callback-url.ts`) — reproduced with the real module | S3 | ✅ fixed — the normalized path is checked; SEC-12 (10 payloads + positive control, form / signed-in browser / server `Location`) green on the 17:03 build; S3's later stale-session endpoint `/api/auth/session-expired` passes the same payloads signed in and signed out, and never ends a valid session |
| M2 | Medium | OAuth automatic account linking + unverified email sign-up → account pre-hijacking (only when GitHub/Google are enabled) | S3 | ✅ fixed — `accountLinking.enabled: false` (ADR-041, unit test); `?error=account_not_linked` explained on `/sign-in` (AUTH-16) |
| L1 | Low | A POST without a body skips the JSON-only CSRF check (`src/server/http.ts`) | S3 | ✅ fixed — JSON content type required on every POST/PATCH, before the size cap (WS-11) |
| L2 | Low | Auth rate limit keyed on the client's `X-Forwarded-For` — safe on Vercel only | S3 | ✅ fixed — ADR-042: `x-vercel-forwarded-for`, then `x-real-ip` on Vercel (unit test); local behaviour unchanged (AUTH-10) |
| I1 | Info | Unexpected-error logs contain Drizzle SQL parameters (PROJECT §14: no PII in logs) | S3 | ✅ fixed — 500s log method, path, request id (`X-Request-Id`), error classes and SQLSTATE only (`log.test.ts`, OBS-02) |
| I2 | Info | No `Strict-Transport-Security` header | S1 | ✅ fixed — ADR-049: production builds send `max-age=63072000; includeSubDomains` (no `preload`); SEC-01 asserts it on every page, redirect and API response |
| I3 | Info | `/editor?import=1` imports without a one-time flag (harmless; hardening) | S4 | ✅ fixed — ADR-030 amended: a one-time, 30-minute intent in this tab's `sessionStorage`; SEC-15 on the 19:00 build: a crafted link and an expired intent import nothing (parameter removed, notice shown, draft kept), a fresh intent imports exactly once, the link cannot be replayed; GUEST-04/05 (real clicks) unchanged |
| I4 | Info | Sign-up reveals registered emails (accepted for v1, PROJECT A5) | — | accepted |

Privacy rule ADR-052 (S4, for S8's model import): nothing rendered from an imported model leaves the
browser — verified on the 19:00 build with a reference to a model file this browser doesn't have: no
PATCH carries a thumbnail (a control workspace without a model uploads one), scene saves continue and the
stored preview keeps its bytes (SAVE-14); replacing a workspace with such a draft sends `thumbnail: null`
and removes the old preview, while the same replace without a model sends a fresh image (GUEST-08 vs.
GUEST-05). S8's MOD-03/MOD-07 cover a model that is present (G6).

Passed: ownership on every query (404 for foreign and malformed ids), atomic quota (row lock),
`withSession` on every handler, cookie flags, body caps and zod validation, thumbnail allow-list
(PNG/JPEG/WebP data URLs), no XSS sink, no server secret in client bundles, test hook only in E2E builds
(SEC-04: 48 chunks of the normal build scanned), security headers (SEC-01), origin checks (SEC-03).

`npm audit --omit=dev` (configured registry): 0 critical, 0 high, 8 moderate — all in CLI tooling outside
the request path (drizzle-kit → `@esbuild-kit` → esbuild ≤ 0.24.2 dev-server advisory; shadcn CLI →
ts-morph → minimatch). Documented exceptions (SEC-07).

OBS-02: the server log of a full E2E run holds 14 Better Auth warnings caused by negative tests — no
emails, passwords, tokens or stack traces. Re-checked with `DB_LOG_QUERIES=1` (17:3x build): 1,073 logged
queries, SQL text only — no email address, password or token value in the log.

## 6. Q-05 — accessibility & responsive

axe-core 4.14 (WCAG 2.0–2.2 A/AA) on every page and editor state, a keyboard walk on every page, and four
viewports (A11Y-01/02/07/09).

| Finding | Owner | Status |
|---|---|---|
| `user-menu-trigger`: visible initials are not part of the accessible name (WCAG 2.5.3) | S7 | ✅ fixed — name starts with the initials; dashboard axe scan clean (17:03 build) |
| Destructive buttons: #ff6467 on #4b2d2d = 4.24:1 < 4.5:1 (WCAG 1.4.3), e.g. `workspace-delete-confirm` | S1 (token), S3 | ✅ fixed — lighter dark-theme `--destructive` token; delete dialog scan clean |
| `view-preset-three-quarter-left/right` and the locked `toolbar-lock`: visible text not in the accessible name (WCAG 2.5.3) | S2 | ✅ fixed — A11Y-01 clean in every editor state, including the new "pose, lights and view locked" state (final pass) |
| 390 px: `toolbar-add-figure`, `toolbar-add-light`, `guest-save-to-cloud`, `toolbar-export`, `toolbar-help` off-screen and not scrollable | S2 (S4) | ✅ fixed — overflow menu `toolbar-more`; A11Y-07: no toolbar control off-screen at 1280, 1024, 768 or 390 px (final pass, screenshots in `docs/screenshots/qa/responsive/`) |
| Dashboard loading skeleton: `aria-label` on a role-less `div` (`aria-prohibited-attr`, serious) — the loading state was never announced; seen only when a scan caught the skeleton (release run 1) | S3 | ✅ fixed — `role="status"` with the screen-reader text "Loading workspaces…", skeleton `aria-hidden`. A11Y-01 now scans the skeleton deterministically (a held navigation after Next.js has prefetched `loading.tsx`): 3 / 3 red on the old markup, green on the fix |

Passed: every control reachable by keyboard with a visible focus indicator on `/`, `/sign-in`,
`/sign-up`, `/workspaces` and `/editor`; the 3D viewport has a name that points to the sliders (A11Y-09);
no horizontal scroll on the 2D pages at 1280, 1024, 768 and 390 px. Manual review left: 49 landing nodes
whose contrast axe could not decide (text over gradients).

## 7. Q-06 — Vercel readiness & hosting cost

| Check | Result |
|---|---|
| `vercel-build` = typecheck → migrate → build | ✅ (locally: migrate is a no-op without `DATABASE_URL`; with `VERCEL=1` it exits 1 with a clear message; the runtime client fails fast the same way — DEP-02/03) |
| Migrations match the schema | ✅ `drizzle-kit generate` on a scratch copy: "No schema changes" |
| Auth rate limits across serverless instances | ✅ stored in the database |
| Environment documentation | ✅ `.env.example`, ARCHITECTURE §16.1 |
| PGlite in the production path | ✅ fixed (S1, ADR-050): app code loads PGlite only on demand (DEP-06: 284 source files, one loader `src/lib/db/client.ts`); a `VERCEL=1` build traces **0 PGlite files** into its 7 database functions — 2.6–3.3 MB each instead of 22.0–22.6 MB (DEP-07; negative control: the normal build fails with 187 files per function). The same build has no test hook (SEC-04, 59 client chunks). Final release run: 21 function traces, none with a PGlite file |
| Cost budget COST-01…06 (all four free-hosting flags flipped) | ✅ COST-01: `/`, `/sign-in`, `/sign-up`, `/editor` prerendered, `/workspaces` dynamic · ✅ COST-02: an anonymous `/` visit makes no API call and gets no per-request response · ✅ COST-03: on the repeat dashboard visit 3 of 3 thumbnails come from the browser cache (versioned URLs, `immutable`) · ✅ COST-04: 60 s of orbit/zoom/pan → 0 PATCH, the view marked pending; Ctrl+S → exactly 1 PATCH with the new view; Ctrl+S with nothing pending → none · ✅ COST-06: a revoked session keeps working from the cookie cache (≤ 5 min, ADR-055), and with `DB_LOG_QUERIES=1` the database queries per request are list API 1, dashboard 1, repeat dashboard 1, signed-in `/sign-in` redirect 0, anonymous `/` and `/sign-in` 0 (sign-in 5) — ARCHITECTURE §6.5 confirmed · ✅ COST-05: 10 real-time minutes of editing (a change per second for 25 s, 5 s pause) → **19 PATCH** in total — 19 scene saves (budget ⌈t/30 s⌉+1 = 22), 4 thumbnails all inside scene saves (budget 7), largest 6.2 KB |
| Model library (ADR-073; COST-06, COST-07 — 2026-12-02, §11) | ✅ a signed-in editor open adds one `GET /api/models` (one function, 2 database queries) only when a figure shows an imported model, also when the file is already on the device; the first visit on a new device adds the download link (one function) and the file's `GET` from the store (no function on Vercel); guests send no `/api/**` request |
| Static models (ADR-074; COST-08 — 2026-12-02, §12) | ✅ no request of their own: a scene with a static model costs the same single `GET /api/models` per page as a figure model, and still one for both together; the first visit of a kept file adds its download link and the file's `GET`; guests send no `/api/**` request |

## 8. Owner-run checks (agents never deploy or use external services)

Step by step in the README, section "Checks after deploying (owner)":

- PERF-01/02: frame rate on a laptop with an integrated GPU (1 figure + 1 bulb ≈ 60 fps; 4 figures +
  2 bulbs ≥ 30 fps) — the browser's frame-rendering stats while orbiting for 10 s.
- DEP-01 / DEP-04: the first Vercel deployment runs `npm run vercel-build` with the real `DATABASE_URL`
  (build log `[db:migrate] Migrations applied.`); LIM-03 against a local server on a throwaway Neon branch.
  **✅ DEP-01 / DEP-04, 2026-11-27:** the production deployment is *Ready* (build 1 min 16 s) at
  <https://artikin.vercel.app>, and the tables exist (external check below). LIM-03 on a Neon
  branch remains optional.
- **External check of the live site** (supervisor, 2026-11-27, no account created):
  - `/`, `/editor` and `/sign-in` answer 200 from the CDN (`x-vercel-cache: PRERENDER`, edge `sin1`).
  - Without a session, `/workspaces` and `/editor/<id>` redirect (307) to `/sign-in?callbackUrl=…`.
  - `/api/auth/ok` answers `{"ok":true}`; functions run in `sin1` (`x-vercel-id: sin1::sin1::…`).
  - `/api/workspaces` without a session answers 401 `UNAUTHORIZED`.
  - A sign-in with an unknown address answers 401 `INVALID_EMAIL_OR_PASSWORD` and sets no cookie.
    That request reads the `user` table, so the migrations ran. The same request from a foreign
    `Origin` answers 403 `INVALID_ORIGIN`.
  - `/dev/model-import` answers 404.
  - Security headers: `Strict-Transport-Security: max-age=63072000; includeSubDomains`,
    `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
    `Referrer-Policy: strict-origin-when-cross-origin`.
  - The canonical URL, `og:url`, `sitemap.xml` and `robots.txt` use `https://artikin.vercel.app`.
  - The branch alias and generated deployment URLs redirect (302) to Vercel's login (Vercel
    Authentication), so the public only reaches the production domain.
- SEC-02: on the deployed https site the session cookie is `Secure` with the `__Secure-` prefix.
- COMP-01: current Firefox and Safari (Chromium and its WebGL fallback are automated).
- OAuth (if enabled): sign in with GitHub/Google (accounts are never linked automatically, ADR-041).

## 9. Open items

No open finding for G5. The model cloud library's MC-1…MC-5 (§11) are fixed and re-tested (§12).
Static models' **ST-1** (§12, low–medium) is **accepted (supervisor, 2026-12-02)** as a one-time gap
of the v2 deploy: a guest tab still running the v1 bundle can overwrite a v2 guest draft, and drop its
static models, until it is reloaded. The docs now say so (S8, e93814b).
Watch items for the owner:

- PERF-09 on software rendering: the 4-figure orbit at 1920×1080 kept a long tail (p95 242 ms) while
  throughput rose; the frame rate on a real GPU (PERF-01/02, §8) decides.
- COST-05 lands exactly on its budget (22 / 22 scene saves in 10 minutes) because the scripted editing
  pauses just long enough for one save per 30-s cycle — the save policy's designed maximum.
- S8's development harness `/dev/model-import` appears in the route table but answers 404 in
  production.
- The owner-run checks of §8 that still need a real account, browser or GPU: SEC-02 (cookie flags
  after a sign-in), PERF-01/02, COMP-01, OAuth if enabled, LIM-03 on a Neon branch (optional).

## 10. G6 — import your own model (v1.1, separate from G5)

All rows below were re-checked in the final release run on the frozen tree (20:54).

| Check | Result |
|---|---|
| MOD-01…MOD-07 — S8's `tests/e2e/editor/model-import.spec.ts`, reviewed by S6 | ✅ 6 tests (7 ids) green in the final pass (19:27) and in the final release run (20:54), flag `modelImport` on. Only humanoids generated in code are used (`src/lib/model-import/testing/humanoid-fixture.ts`); every request body is checked for the model's bytes (GLB magic, a slice of the binary chunk, its base64 start) |
| Nothing rendered from a model is uploaded (ADR-052) | ✅ MOD-03/MOD-07 (model on this device), SAVE-14 and GUEST-08 (reference without the file; replace sends `thumbnail: null`) |
| No test hook in normal builds | ✅ SEC-04 — `__artikinModelImport` is not in the normal build's client chunks |
| Licenses | ✅ `@pixiv/three-vrm` and its `@pixiv/*` dependencies are MIT (CMP-01) |
| Loading cost | ✅ measured by S6 on a normal build of the final tree: the three-vrm / VRM code sits in 4 on-demand chunks (99.8 KB gzip in total) — none of them is among the 18 scripts that `/editor` loads at first (its server HTML); PERF-04 (three.js on the editor only) ✅ |
| Development harness | `/dev/model-import` answers 404 in production builds and is not in the sitemap |
| Copyrighted content | ✅ none in the repository (IP-01); importing requires the rights confirmation (`model-import-rights`) |

## 11. Model cloud library — QA and security pass (ADR-073, 2026-12-02)

Scope: the private model copies in the account (owner request: a model imported on one device must
show on every device) — S3's server (9a7de73, afa4643, 9ca604a; docs 7b4b7b1, 77c0ea9) and S8's client
(6e0232f; docs 5995bae). **Tested tree: snapshot 647043c** (`git archive`; the pushed `origin/main`
8c2d5ba differs only by the architecture PDF), outside the repository with its own copy of
`node_modules`, so other sessions' work in progress could not affect builds or results; S6's new and
changed specs were copied in. Localhost only: no `.env.local` in the snapshot, a throwaway auth secret
per shell, the AI provider keys blank, the local mock AI provider with `E2E_AI_MOCK=1`, and a workbench
network guard in every Node process (it logged no outside connection; it also blocks CMP-04's own probe
of this machine's addresses, so CMP-04 was run once more without it).

| Check | Result |
|---|---|
| `npm run verify` (`.next-s6`) | ✅ exit 0 in 103 s — lockfile 973 / 973 public URLs, ESLint, TypeScript, Vitest 93 files / 1,096 tests (MCL-13…15 and MCL-26 included), normal build |
| `VERCEL=1` build (`.next-s6-vercel`) | ✅ DEP-06 / DEP-07 green in every full run; SEC-04 green on the normal build |
| Full E2E on a fresh E2E build, every flag on (mock AI with the opt-in, SEC-04 and DEP-07 scans) | 283 passed, 5 failed, 7 skipped (opt-in: COST-05, COST-06 exact count, 4 × PERF-09; AST-16 needs a build without a provider), 12.5 min. All five failures re-ran green (5 / 5) and were harness timing, not product bugs: **AST-02…05** — on a fresh database the first four sign-ups passed their 15 s timeout while the compliance scans ran (the first query opens PGlite: 4.5 s even on an idle machine, 0.1 s afterwards) → new `globalSetup` warm-up (TEST_PLAN §5.2); **SAVE-08** — "Reload latest" re-reads the workspace in place, so `waitForReady()` returned at once and read the old pose → the spec waits for the dialog to close |
| Second full run, same build, fresh database, new cases | 296 passed, 1 failed, 7 skipped (11.1 min): AST-02…05 and SAVE-08 green; the one failure was MCL-27's first, exact-pixel comparison (see below), since replaced. MCL-28 fails as expected |
| Final full run, same build, fresh database | ✅ **297 passed** (MCL-28 as its expected failure), 7 skipped (opt-in, as above), **0 failed, 0 flaky**, 10.6 min — compliance 40 / 40, api 80 + 1 opt-in, ui 40 / 40, editor 137 + 6 skipped |
| MCL-01…12 (S3, API) and MCL-21…25 (S8, editor) | ✅ green in every full run; MCL-13…15, MCL-26 (unit) in Vitest |
| New S6 cases (TEST_PLAN §4.27) | ✅ MCL-16…20, MCL-27, MCL-29, COST-07; MCL-28 fails as expected (MC-1). MCL-27 under load: 4 / 4 (48 / 48 with MCL-21…25 and MOD-* next to it, 3 workers) |
| COST-06 (b), query-logging server, alone | ✅ unchanged: list 1, dashboard 1, repeat dashboard 1, signed-in `/sign-in` 0, anonymous `/` and `/sign-in` 0, sign-in 5 — and `GET /api/models` **2** (the account's models, then its monthly usage) |
| CMP-04 without the workbench guard | ✅ the E2E server answers on none of this machine's 5 non-loopback addresses |
| The E2E override header in a normal build (`.next-s6` on :3106, `MODEL_STORAGE=local`) | ✅ inert: `storage: "off"`, `siteUploadsPerMonth: 0`, `userModels: 0`, an allowlist and malformed JSON changed nothing (library enabled, `201`). The header's name is still in a server chunk: the gate is a runtime check (`NEXT_PUBLIC_E2E` inlined as `"0"`, plus `VERCEL !== "1"`) |
| Compliance project with the new files | ✅ 40 / 40 |

**The owner's scenario, two devices.** MCL-21 (S8): device A imports with the copy ticked; device B,
an empty browser on the same account, opens the workspace and the model downloads by itself, is
verified against its SHA-256, kept in B's IndexedDB and shown; B uploads nothing, the only request that
carries the file is A's `PUT` to the storage, and no thumbnail is sent. MCL-27 (S6): a model imported
before the feature (in the browser only, no remembered choice) is never uploaded by itself — reopening
the workspace reads the account's list once and offers **Keep in my account**; one tap sends one `PUT`;
then an empty third browser downloads it and draws the model, not the mannequin: 61,178 triangles as on
the importing device (the mannequin: 134,546), no wood-coloured pixels (the mannequin: 3.28 %) and the
model's white on 4.13 % of the canvas on both devices. Exact pixel equality between two browsers is
not stable under load (identical cameras, yet a few pixels' offset in 2 of 3 loaded runs), so the
comparison uses colours and triangles.

**Hosting cost of the library (COST-07, COST-06).** Opening the editor signed in costs the page itself
(`GET /editor/:id`, one function) and, only when a figure shows an imported model, one
`GET /api/models` per page (one function, two queries) — also when the file is already on the device.
The first visit on a new device adds `GET /api/models/:id/download` (one function, one transaction:
the monthly bytes and a ticket) and the file's `GET`, which on Vercel goes to the private Blob store
(no function); the fallback stream runs only after a failed direct download. Guests send no `/api/**`
request. Keeping a model costs `POST /api/models`, the `PUT` to the store and `POST …/complete` (one
storage `head`).

**Security review** (S6, with an independent read-only review of the server and client code; the
runtime checks above and in MCL-16…20, MCL-28, MCL-29 confirm or refute each point):

| # | Severity | Finding | Evidence | Owner — suggested fix | Status (re-tested 2026-12-02, §12) |
|---|---|---|---|---|---|
| MC-1 | Medium | **An upload link outlives its reservation.** After `DELETE`, a `422` size mismatch or a new reservation of the same id with a smaller size, the old link still stores up to its signed cap (200 MB). Those bytes are counted nowhere and never cleaned up, so the account and site storage caps can be bypassed (the site cap exists because past Hobby's 1 GB-month the store is blocked for 30 days); a user who deletes a model while a retried upload is in flight also keeps a file they believe deleted | MCL-28: all three `PUT`s answer 200 and the account's storage folder holds more bytes than it is counted for after each step. The local adapter mirrors the Blob presigned `PUT` (valid 30 min, no row check) | S3 — keep the reservation (hidden, still counted) until its link has expired and delete the file then; refuse a different size for an id whose reservation holds its place (`409`: one SHA-256 has one size); optionally shorter upload links. Then drop MCL-28's `test.fail` line | ✅ Fixed (S3, 01919d9): a deleted or failed reservation stays hidden and counted until its link can't store a file (expiry + 30 min), and another size for a held id is `409 MODEL_SIZE_CONFLICT`. MCL-28 passes as a normal test, MCL-30 ✅, and the same holds on rows migrated from 0003 (STM-12) |
| MC-2 | Low | **The e-mail allowlist trusts unverified addresses.** E-mail/password sign-up never verifies, so anyone can register an allowlisted address that has no account yet and use the library (and lock the real person out) | `isAllowed` compares `session.user.email` only; sign-up signs in at once with `emailVerified: false` | S3 / owner — list only addresses that already have an account (document it), or allowlist user ids, or require `emailVerified` (OAuth accounts) | ✅ Fixed in the docs (S3, f327f76): `MODEL_CLOUD_ALLOWED_EMAILS` lists only e-mails of accounts that already exist (README, ARCHITECTURE §13, §16.1, ADR-073); an account's e-mail can't be changed in Artikin |
| MC-3 | Low (cost) | The documented gap "a presigned `GET` can be fetched more than once" is larger than stated: one counted 200 MB download can be fetched again for its whole 15 minutes — about 50 fetches use Hobby's 10 GB of monthly transfer | Review (needs a real Blob store) | S3 — a 60–120 s lifetime for the direct `GET` (the fallback covers slow starts); keep the allowlist on in production until MC-1 and MC-2 are fixed | ✅ Fixed (S3, 01919d9): the direct `GET` lives 2 minutes (`MODEL_DOWNLOAD_URL_TTL_SECONDS`), the fallback ticket 15 (MCL-10 ✅); checked in the code, the real Blob store stays the owner's live check |
| MC-4 | Info | Local adapter only (development, E2E): four parallel `PUT`s with one link → one `200` and three `500` (`EPERM` on the Windows rename) instead of `409`; the stored file stays intact and no temporary file remains | Probe on the normal build | S3 — answer `409` (e.g. an exclusive link or copy instead of the rename) | ✅ Fixed (S3, 01919d9): exclusive publish in the local adapter; MCL-32 ✅ (one `200`, two `409`, never a `500`) |
| MC-5 | Info | Every `POST …/complete` costs one storage `head`, without a rate limit | Review | S3 — optional per-account rate limit | ✅ Fixed (S3, 01919d9): at most 10 completes per reservation, then `429 MODEL_COMPLETE_LIMIT_REACHED`; MCL-31 ✅ |

Verified sound: isolation — another account's id answers exactly like a missing one and never reads,
counts, uses up or deletes anything of the owner (MCL-04, MCL-16); keys are `models/<session user
id>/<validated SHA-256>.glb` only. CSRF — `POST` bodies must be JSON, the session cookie is
`SameSite=Lax`, no route answers another site's preflight (MCL-19), and the state-changing `GET`s refuse
`cross-site` and `same-site` requests without using anything up (MCL-11, MCL-19). Signed links — an
HMAC over operation, key, size cap and expiry, length-checked `timingSafeEqual`, a key pattern without
`..`, backslashes, drive letters or stream suffixes; tampering and expiry → `403` (MCL-10, MCL-29); the
size cap holds for declared and streamed bodies (MCL-09, MCL-29). Limits under parallel requests —
count, bytes, monthly uploads and downloads never pass (MCL-17; on PGlite, which serializes
transactions; the Postgres design — the account's row lock and conditional upserts — was reviewed, not
run: no local Postgres). The fallback ticket — 192 random bits, consumed atomically once, bound to one
model and account, replaced by a newer download (MCL-02, MCL-10, MCL-18). Served bytes are inert:
`model/gltf-binary`, `nosniff`, `private, no-store`, whatever type the uploader claimed (MCL-19). Error
bodies carry no e-mail address, signature, ticket, storage path or key, or stack frame, and the server
log names no model, address, ticket, signature or model id (MCL-20).

**Hashing the fallback ticket** (stored raw in `user_model.download_ticket`): not needed now. The
ticket works only with the owner's signed session cookie, once, within 15 minutes; whoever holds that
cookie can ask `/download` for a fresh, reusable link anyway, and Better Auth's own 30-day session
tokens are stored the same way. Hash it if the fallback URL is ever made usable without a session.

Not covered: concurrency on a real Postgres (reviewed only), the real Vercel Blob store (the owner's
first real upload is the live check, ADR-073), and C1, bidirectional or zero-width characters in model
names (accepted; shown only to their owner, as React text).

## 12. Final QA before the push — static models and scene v2 (ADR-074, 2026-12-02)

Scope: everything after the pushed 8c2d5ba — S8's static models (e41efcf: scene v2, the 1 → 2
migration and the server guard "fix A"; 05c6a5c: newer scenes and drafts ask for a reload, "fix B";
ce2c38d: loader and store; ea951ce: UI; 3113ea8: docs) and S3's fixes of MC-1…MC-5 (01919d9 with
migration 0004; f327f76: docs). **Tested tree: snapshot 5f8cb3e** (`git archive`), outside the
repository with its own copy of `node_modules`, with S6's new and changed specs copied in. The later
b5d6061 changes only the architecture PDF and its sources, so the compliance project ran again with it
(below). Same localhost-only setup as §11: no `.env.local`, a throwaway auth secret, the AI provider
keys blank, the local mock provider with `E2E_AI_MOCK=1`, and the workbench network guard in every
Node process (no outside connection logged).

| Check | Result |
|---|---|
| `npm run verify` (`.next-s6`) | ✅ exit 0 — lockfile 973 / 973 public URLs, ESLint, TypeScript, Vitest 99 files / 1,163 tests (STM-05…09 included), normal build. A first attempt, in a shell set up for the mock E2E, failed 2 tests of `src/app/api/assistant/assistant-api.test.ts` ("never reaches a real provider in an E2E build…", "routes usage questions to the guide agent…") because they read the shell's `AI_*` variables; green without them. A test-isolation note for S5: clear or stub `AI_*` in that test |
| `VERCEL=1` build (`.next-s6-vercel`) | ✅ DEP-06 / DEP-07 green in the full run; SEC-04 green on the normal build |
| Full E2E on a fresh E2E build, every flag on (`staticModels` now registered as built), fresh database | ✅ **304 passed**, 7 skipped (opt-in: COST-05, COST-06 exact count, 4 × PERF-09; AST-16 needs a build without a provider), **0 failed, 0 flaky**, 11.1 min — compliance 40, api 83 + 1 opt-in, ui 40, editor 141 + 6 skipped |
| S3's fixes | ✅ MCL-28 passes as a normal test (its `PUT`s still answer `200`, but the account's folder never holds more than it is counted for); MCL-30, MCL-31 and MCL-32 ✅. MC-1…MC-5 are marked fixed in §11 |
| Static models: S8's STM-01…04, S6's new STM-10, STM-11 and COST-08 | ✅ STM-01…04 in the full run; the new cases 3 / 3, then 9 / 9 with `--repeat-each=3`, then 9 passed (COST-05 skipped, opt-in) together with the rest of their spec files |
| Deploy simulation (STM-12) | ✅ every check but one: finding ST-1 below, accepted (supervisor, 2026-12-02) |
| Compliance project on b5d6061 (the new PDF) with S6's specs and docs | ✅ 40 / 40 — CMP-02 scanned 872 files with the 7 workplace markers of the local list (present; it isn't in a `git archive`, so it was copied in), CMP-12 the new 42-page PDF (fonts Be Vietnam Pro, JetBrains Mono and Noto Sans Math only); CMP-04 once more without the workbench guard: the E2E server answers on none of this machine's non-loopback addresses |

**Deploy simulation (STM-12).** Two E2E builds, served one after the other on localhost:3006 from one
database (PGlite), one model folder and one auth secret: the pushed v1 tree 8c2d5ba (the bundle that is
live now) and the candidate 5f8cb3e. One browser stayed open across the switch, as tabs stay open
across a real deploy. The old server created five v1 workspaces, a v1 guest draft, a ready model
(downloaded once) and two pending reservations. Then, on the new server:

- **Migration 0004 on 0003 data** applies cleanly, with no error in the server log. Its new check (a
  row is `ready` or has an upload expiry) holds for every row the old code writes: it sets the expiry
  on each pending row and clears it only on `ready`. PGlite is Postgres in WebAssembly, so the
  constraints were validated against the existing rows as on Postgres.
  - The ready model is listed and downloads, also through its fallback stream.
  - The pending reservations keep their place (3 models, 152 bytes), and an old reservation's link and
    complete still work.
  - MC-1 on migrated rows: an old reservation deleted (`204`) keeps counting while its link works — a
    late `PUT` (`200`) leaves the usage at 3 models and 152 bytes — and another size for the held id
    is `409`.
- **v1 workspace:** it opens as v2 with the same content, and saves as v2 with the old figures
  unchanged and a new one added.
- **Fix A, an old tab against the new server:**
  - Its save over a scene that now has static models is refused, and the static models are kept. The
    save status turns to *error*: "This workspace now has static models, which this page can't show.
    Reload the page to keep editing; your latest changes in this tab weren't saved."
  - A stale save over a scene without them gets the usual conflict dialog (`409`).
  - *Overwrite with mine*, after a static model was added, is refused with the same message; the
    static model and the v2 edit are kept.
  - A save without static models still goes through and is stored as v2.
- **Duplicate:** a v1 row is duplicated as v2 with the same content and opens in the editor; a
  duplicate keeps the static models.
- **Guest draft:** the v1 draft opens in the new editor as v2 with nothing lost and saves as v2; a
  static model added in a new tab is kept in the draft.
- **Fix B:** a draft of a newer version (v3) shows "Your draft was saved by a newer version of Artikin.
  Reload the page to open it; this tab won't change it." and stays unchanged.
- No request left localhost, and no page error occurred.

**Finding ST-1 (low–medium, S8): an old guest tab can still overwrite a v2 draft. Accepted
(supervisor, 2026-12-02).**

- What happened: the new tab saved a static model in the guest draft. The old tab, open since before
  the deploy, then wrote its next edit over it: the draft became version 1 with no static models (3
  figures).
- Effect: the static model's placement is lost from the draft; its file stays in Saved models. It takes
  two guest tabs across the deploy: one reloaded and given a static model, then an edit in the old one.
- Cause: the guard that refuses such writes (`storedDraftIsNewer` in `tryWriteGuestDraft`, reason
  `"newer-version"`) is new in this release, so the deployed v1 bundle doesn't have it, and both bundles
  write the key `artikin:draft:v1`. The guard only protects drafts from the bundles that come after this
  one.
- Docs (until e93814b): three texts claimed more than held for this deploy — ARCHITECTURE §11 ("its
  guest-draft writes are refused while the stored draft is newer"), ADR-074 ("A tab still running v1
  can't drop them: … and its guest-draft writes too") and the STM-06 expectation.
- Suggested fix: store v2 drafts under a key that v1 bundles never write (e.g. `artikin:draft:v2`,
  reading `…:v1` only when it is missing), or accept the gap and correct the three texts. A new key only
  helps if it ships with this deploy, since the tabs that can do harm are the v1 tabs open at the switch.
- **Status: accepted (supervisor, 2026-12-02)** as a one-time gap, with no draft-key change. A new key
  would hide edits made in old tabs, and the draft check protects every later version bump. S8
  corrected the docs in e93814b: ARCHITECTURE §8, §11, §12 and ADR-074, TEST_PLAN STM-06 and its §2
  row, and PROJECT A16. Cloud workspaces stay protected by the server check (fix A).

**Static model behaviour.** S8's STM-01…04 and S6's STM-10/11 cover it end to end:

- import as a static model after `NO_SKELETON` (STM-01) and `UNSUPPORTED_RIG` (STM-10), and straight
  from **Add figure** (STM-02);
- place, drag, lift, turn (ring and panel), height, drop to floor and hide (STM-01); undo and redo of
  hide, duplicate and delete (STM-11);
- the pose lock (`L`) and each model's own lock (STM-02);
- the box where the file is missing, and re-importing it (STM-03); the account copy downloaded by a
  second device (STM-04);
- no thumbnail while a static model is in the scene (STM-03: no PATCH carries one, none is stored);
- 8 per scene: "Models 8/8", the notice "A scene can hold up to 8 static models" and the import entry
  disabled (STM-11); the server refuses 9 (`400`) and keeps 8;
- accessibility: the offer (STM-01, STM-10), the panel (STM-01) and the missing-file state (STM-03)
  are axe clean; as on other pages, axe left only colour-contrast checks it couldn't decide for a
  manual review.

**Hosting cost (COST-08).** Static models use the model library's requests and add none. Measured:

| Scene | Requests that can run server code |
|---|---|
| An unknown static model | `GET /editor/:id`, `GET /api/models` |
| The kept one, first visit | the same, plus `GET /api/models/:id/download` and the file's `GET /api/model-storage` |
| The kept one again | `GET /editor/:id`, `GET /api/models` |
| A figure model and a static model | `GET /editor/:id`, `GET /api/models` (one list for both) |
| A guest draft with a static model | `GET /editor` only (no `/api/**`) |

**Verdict: ready to push from the QA side — pushed as e93814b** (supervisor, 2026-12-02, who reports
the Vercel deployment succeeded and the live checks passed). Verify, the full E2E with every flag on,
compliance, migration 0004 and the v1 → v2 path are green, and MC-1…MC-5 are fixed. ST-1 was accepted
with corrected docs (e93814b) instead of a draft-key change.

Not covered: 0004 on a real Postgres (PGlite only, as for every migration here), the real Vercel Blob
store, and real GPUs (owner checks, §8).

## 13. Final QA — resizing imported models and scene v3 (ADR-075, 2026-12-03)

Scope: everything after production 3c86eb3 (scene v2), for the owner's request to resize imported
models with one uniform factor:

- S8: the scene v3 contract with figure `modelHeight` 0.3–60 m and the per-feature downgrade guard
  (5aa81c9); the Body model Height slider, field and Reset (184da77); RSZ-01…03 (1b532ac); docs
  (a0c49bb, 2d170b4); static models on the scale handle, up to 60 m (4e39286); the stand-in mannequin
  on the floor (8419ae1); the screenshot and the architecture PDF (568bd4a, 8f140dd).
- S2: positions to ±200 m and the camera to ±1000 m (77883cd); the viewport scale handle (e9974e3);
  a locked figure's model through undo and redo (dc052a7); the scene scale — clip planes, orbit and
  framing, floor and grid, bulbs, shadow range and detail, IK handles — for 0.3–60 m objects (85dce80).
- S6: the harness, fixture scenes and QA cases (335c6c1, 4f95eeb, 1603d78, e8d3c0d, 0ef24a6,
  9039f02).

**Release SHA 8f140dd; its code is that of 85dce80** (the later commits change only `docs/` and
`tests/`). **Tested trees:** a `git archive` snapshot of 85dce80 with S6's test files of 9039f02 (the
same bytes), outside the repository with its own copy of `node_modules`; and a snapshot of 8f140dd
for the docs, linked to the first one's builds. Same localhost-only setup as §11 and §12: no
`.env.local`, a throwaway auth secret, the AI provider keys blank, the local mock provider with
`E2E_AI_MOCK=1`, and the workbench network guard in every Node process.

| Check | Result |
|---|---|
| `npm run verify` (`.next-s6`) | ✅ exit 0 — lockfile 973 / 973 public URLs, ESLint, TypeScript, Vitest 103 files / 1,219 tests (S2's SCALE-01…09 included), normal build |
| `VERCEL=1` build (`.next-s6-vercel`) | ✅ DEP-06 / DEP-07 green; SEC-04 green on the normal build (66 client chunks, no test hook) |
| Full E2E on a fresh E2E build made with the mock provider, every flag on, fresh database | ✅ **325 passed**, 7 skipped (opt-in or build-only: COST-05, COST-06, 4 × PERF-09; AST-16 needs a build without a provider), **0 failed, 0 flaky**, 13.7 min — compliance 40, api 83 + 1, ui 40, editor 162 + 6. A first run on an E2E build made without the mock provider failed the 8 assistant cases of the editor (the editor shows the assistant only in a build made with a provider, TEST_PLAN §4.24; the API cases passed): a workbench setup error, fixed by rebuilding |
| Resizing and the handle: RSZ-01…03, RSZ-10…19, RSZ-21, RSZ-22, SCL-01…03 on scenes (a)–(e) | ✅ 18 / 18 in a targeted run, and again in the full run; flags `sceneScale` and `scaleHandle` built (9039f02) |
| Deploy simulation RSZ-20 (3c86eb3 → 85dce80 → rollback → forward) | ✅ 26 of 27 checks; the 27th is known issue R13, expected in this deploy (below) |
| Compliance on 8f140dd | ✅ 40 / 40 — DOC-01 / DOC-02; CMP-02 scanned 901 files with the 7 workplace markers of the local list (copied in; it isn't in a `git archive`); CMP-12 the new 43-page PDF (fonts Be Vietnam Pro, JetBrains Mono and Noto Sans Math only); CMP-13; DEP-07 and SEC-04 on the builds of 85dce80 (same code). CMP-04 once more without the workbench guard: the E2E server answers on none of this machine's non-loopback addresses |
| Frame time and the default scene | ✅ below: person-sized scenes unchanged, pixel for pixel; the shadow tier of scenes of giants costs about 6 ms more per frame while posing (p95, software renderer), like High, and nothing while orbiting |
| External calls | ✅ none. The network guard logged only CMP-04's probes of this machine's own five addresses (by design); every browser context's guard (CMP-05) stayed clean in the full run; the deploy simulation and the frame-time runs saw no request leave localhost |

**Size behaviour (scenes (a)–(e), TEST_PLAN §4.29):**

- **Clip planes and reach (RSZ-15, RSZ-16, RSZ-22):** next to the 60 m model, the person's hand is
  drawn at 0.30 m, the person's own closest distance; the orbit reaches 800 m (the camera's reach)
  with the 60 m model still drawn. A 0.3 m model's hand is approached to 0.11 m and drawn. Scene (e),
  stored 900 m away with the 200 mm lens, opens at 800 m with the model whole and the person in view.
  The 60 m static model is drawn whole from 170 m and from 800 m.
- **Shadows (RSZ-17), confirmed independently:** the person next to the 60 m model, lit by the key
  bulb about 100 m away, has a shadow 19.0 luma deep where it meets the feet, 2 px from the soles,
  against 22.3 for the same person under a bulb 5 m away (7.2 before 85dce80). With the High quality
  the result is the same 19.0: on Medium that bulb already gets the 2048 px map
  (`bulbShadowTier`). No acne: the 60 m model's chest is 4.0 % darkened with 2.1 % sharp steps (0 %
  without shadows); the static model's chest 5.5 % and 4.2 %.
- **Floor grid (RSZ-18):** no grid line crosses a figure away from its soles; the band over the soles
  is 0 px with the foot framed next to the 60 m model and for the 0.3 m model, and 2 px from 2.5 m
  behind the person (0 px for the person alone).
- **Picking (RSZ-19, RSZ-22):** a gizmo ring and an IK handle each move the 60 m model and the person
  next to it in one undo step, within the joint limits; a 124 px bulb drag moves the bulb 15.1 m in
  scene (b), 0.44 m in scene (c) and 4.5 m in scene (e) after `F` on it; the static model is picked
  by a click, with its scale handle in view.
- **Framing (RSZ-21):** `F`, the view presets 1–4 from far too close and the turntable keep the 60 m
  model whole; `F` on the person frames it at over 40 % of the view's height.
- **The handle and the Height panel:** S2's and S8's SCL-01…03 and S8's RSZ-01…03, and S6's RSZ-11,
  RSZ-12 and RSZ-14 — uniform about the floor point, `Shift` and `Ctrl`/`Cmd`, `Escape`, one undo step
  per drag, locks, static models to 60 m on their largest side; the field clamps to 0.3–60 m, **Use
  mannequin** clears the height, **Replace…** and Duplicate keep it, My presets don't store it.
- **Without the file (RSZ-10, RSZ-02):** the mannequin standing in for a 60 m model stands on the
  floor — **Drop to floor** moves it by 0.007 m (1.47 m before 8419ae1) — and is drawn at the set
  height.

**Deploy simulation (RSZ-20).** As in §12: two E2E builds, production 3c86eb3 and the candidate
85dce80, served one after the other on localhost:3006 from one database, one model folder and one auth
secret, with tabs kept open across the switches.

- v2 workspaces and the v2 guest draft open unchanged in v3, and their autosave writes version 3.
- v2 saves over a resized model, or over a static model above 50 m, are refused with the reload
  message ("This workspace now has resized imported models, which this page can't show. Reload the
  page to keep editing; your latest changes in this tab weren't saved.", or "… static models larger
  than 50 m …"); *Overwrite with mine* too. The stored scenes are unchanged.
- v2 saves without those features go through (stored as v3); a stale save gets the conflict dialog;
  duplicates are v3 and keep the model height.
- The v2 guest tab doesn't overwrite the v3 draft, and explains why. A v3 page given a v4 draft asks
  for a reload and leaves it unchanged.
- **Expected in this deploy** (supervisor, 2026-12-03): **Reload latest** in a v2 tab adds
  "Couldn't load the latest version. Try again." to the newer-version message (R13, S4, before the
  next `SCENE_VERSION` bump), and a v2 *Overwrite with mine* over a v3 scene without the guarded
  features replaces it whole, figures beyond ±50 m included.
- **Rollback** (TEST_PLAN §4.29 deploy notes): back on 3c86eb3, rows saved by v3 answer `500` ("This
  workspace didn't open") and v3 saves `400`; rolled forward, every row is intact. Nothing is lost.
- No page error, and no request left localhost.

**Frame time (supervisor's request).** Workbench script, Chromium with the WARP software renderer
(Direct3D 11), 1280 × 800, three rounds per scene, each build on localhost:3006 in turn. Each round
measures an orbit drag paced like PERF-09 and a posing drag paced the same way (an IK drag of the
figure's hand; each one posed the figure, one undo step). Shadow maps are cached (ARCHITECTURE §9.8),
so only posing re-renders them, on every frame. Headless Chromium keeps `requestAnimationFrame` at
60 Hz while a software GPU falls behind: a first run read 16.7 ms everywhere. So the sampler waits for
the GPU on every frame (a 1 px `readPixels`), and the intervals include the GPU's work. Intervals in
ms, p50 / p95, the range over the three rounds:

| Scene | Build | Orbit | Posing |
|---|---|---|---|
| Default scene | 3c86eb3 | 26.2–26.9 / 28.1–29.2 | 24.3–26.3 / 31.0–32.9 |
| Default scene | 85dce80 | 26.5–29.4 / 30.3–37.2 | 17.6–25.6 / 31.3–36.8 |
| Person scale: the model at 1.6 m and a 1.7 m mannequin | 3c86eb3 | 36.8–38.8 / 41.5–43.2 | 17.1–22.6 / 22.4–47.6 |
| Person scale | 85dce80 | 37.1–37.9 / 41.3–41.9 | 17.2–20.6 / 22.1–26.8 |
| Scene (b), key bulb about 100 m out: 2048 px map (tier raised from Medium) | 85dce80 | 26.1–27.6 / 30.1–49.2 | 17.3–27.3 / **40.6–42.2** |
| Scene (b), bulb about 10 m from the person: 1024 px map | 85dce80 | 26.8–26.9 / 47.9–51.2 | 17.4–23.4 / **33.9–35.4** |
| Scene (b), High quality: 2048 px map | 85dce80 | 26.4–27.1 / 31.3–49.3 | 17.2–25.9 / 40.1–42.1 |

- **The raised tier's cost, measured:** while posing in scene (b), about 6 ms more per frame at the
  p95 (40.6–42.2 ms against 33.9–35.4 ms at 1024 px), the same as choosing High. Orbiting, zooming
  and the turntable don't pay it (cached shadows: the three variants of scene (b) orbit alike). S2's
  own WARP measurement points the same way (52 ms against 35–50 ms while dragging the person, ADR-075
  work log).
- Its memory, calculated rather than measured: about 100 MB of depth map per bulb against 25 MB, the
  same as choosing High. three.js clamps maps to the GPU's largest texture size; the Balanced and Low
  rendering qualities cap them at 1024 and 512 px, Auto and High don't.
- Person-sized scenes cost the same on both builds, within the rounds' spread (up to 8 ms; the
  default scene's slowest orbit round, 37.2 ms at the p95, is one round of three).
- **The default scene is unchanged, pixel for pixel:** its 3D view on 3c86eb3 and 85dce80 differs in
  0 of 494,640 pixels, and so does the person-scale scene. The renderer's statistics are identical too
  (default: 9 draw calls, 134,546 triangles; person scale: 5 and 43,874).
- Scene (b) on Medium renders byte for byte like scene (b) on High, which confirms the raised tier in
  the release build.

**Findings and decisions:**

- Fixed and verified: the stand-in mannequin sinking into the floor (S8, 8419ae1); the faint, detached
  shadow of a person next to a giant, which blocked the release (S2, 85dce80); a flaky RSZ-18 (S6's
  harness: a toast closing between two screenshots; 9039f02 hides toasts in them, S2's diagnosis).
- Known issues, not in this release (supervisor, 2026-12-03): R13, the "Reload latest" double message
  (S4); R14, the hips' pick shape covering an imported model's forearms (S8, low).
- Info, for the supervisor to judge: `F` and the view presets don't frame static models (ADR-074 v1),
  so a 60 m statue can be left out of view by a preset. On weak GPUs, scenes of giants lit from far
  away use 2048 px shadow maps on Auto too (about 6 ms more per posing frame here, 100 MB instead of
  25 MB per bulb): worth a look in the owner's real-GPU check (§8).

**Verdict: ready to push from the QA side — pushed as 2ff71f1** (the release SHA 8f140dd plus this
report; supervisor, 2026-12-03). Vercel's status for 2ff71f1 is success. The supervisor's live checks
at 22:05: `/`, `/editor` and `/api/auth/ok` answer `200`; `/api/models` and `/api/workspaces` answer
`401` when signed out; the production JavaScript contains "Reset to file height",
`figure-model-height`, `scale-handle` and `modelHeight`. Verify, the full E2E with every flag on,
compliance on the release SHA, the size cases on scenes (a)–(e) and the v2 → v3 deploy path
are green. Person-sized scenes are unchanged pixel for pixel. The shadow tier of scenes of giants
costs about 6 ms per posing frame, like High, and nothing while orbiting. Nothing calls out of
localhost. R13 and R14 stay open by decision.

Not covered: real GPUs (software renderers only), a real Postgres and the live Vercel deployment
(owner checks, §8).
