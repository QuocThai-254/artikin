# Project history

How Artikin was built, 26 November to 1 December 2026: one supervisor chat and eight child chat sessions. This is a curated summary of the supervisor's notes. The raw notes stay with the owner, outside the repo, because they hold machine and account details. Details live in `docs/PROGRESS.md` (task board and work log), the ADR log in `docs/ARCHITECTURE.md`, and `git log`.

## How the work was organised

- **Contract first.** The supervisor wrote `docs/PROJECT.md` (the spec, including the joint ranges of motion), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md` and `AGENTS.md` before any code.
- **Harness loop:** plan → dispatch → execute → verify → record → decide.
- **Child sessions S1–S8** worked in parallel in one folder:
  - each had an ownership area (PROGRESS §4), its own build folder (`.next-sN`), port and PGlite folder;
  - an npm lock file serialised installs;
  - they reported to the supervisor, who reviewed their evidence, relayed decisions between them and accepted the gates (PROGRESS §2).
- **Git came later.** Until 27 November nothing was committed: the owner first wanted a local-only project. Since then, every change is committed and pushed on the owner's request.

## Timeline

### 26–27 November: v1 and v1.1

- **Compliance rules first** (AGENTS.md "Compliance & safety"), added at the owner's request:
  - localhost only; no accounts or external services for agents; no changes to the machine's configuration;
  - permissive licenses only (ADR-018); original assets; no secrets in files.
  - The lockfile lists only public registry URLs (ADR-019, `npm run lockfile:normalize`).
  - A preloaded guard stops Next.js from contacting the npm registry during dev, build and start (ADR-028, ADR-037).
- **Copyrighted characters:** requests to ship specific characters were declined (AGENTS.md rule 6, PROJECT §15). Instead the app has generic age and build presets and, since v1.1, imports the user's own licensed VRM/GLB files into the browser only. While a scene uses an imported model, no thumbnail is uploaded (ADR-052).
- **Domain decisions:**
  - Out-of-range poses are clamped, never rejected (ADR-020).
  - Size caps: request body 640 KB, scene 256 KB, thumbnail 300 KB (ADR-021).
  - Pose values are semantic degrees `[flex, twist, side]` (PROJECT §7.4).
  - The lock is a mode, not an undo step. It was extended to the camera: L locks pose, lights and view; V toggles the view (ADR-059).
- **Gates:**
  - G1 foundation, G2 editor, G3 auth and workspaces, G3c landing page, G4a cloud autosave.
  - G4b presets: 19 poses, 10 hand shapes, 9 body presets.
  - G5 v1 release QA and G6 v1.1 model import: 230 E2E tests and 718 unit tests passed.
- **Performance pass (M4b).** With 4 figures and 2 shadow-casting bulbs on software WebGL:
  - long tasks went from 398 to 16;
  - IK drag p95 went from 133 ms to 17 ms;
  - the turntable went from 10 to 30 fps.
- **Free-tier optimisation (M4c):**
  - static pages wherever possible; a 5-minute session cookie cache and a sign-in hint cookie;
  - the dashboard needs 1 query instead of 12;
  - autosave policy: 3 s debounce, 30 s maximum wait, camera-only changes never save alone. Saves in a 10-minute session went from 82 to 41.
- **Security review fixes:** open redirect, account linking off, JSON content-type checks, client IP header handling, log hygiene, HSTS, and a one-time import intent for guest drafts.

### 27 November: published and deployed

- `8eee59a` initial commit; the repository QuocThai-254/artikin is public.
- The architecture diagrams were redrawn and are generated into `docs/diagrams/` by `scripts/render-diagrams.mjs`. The workplace denylist of the compliance checks moved to a git-ignored local file.
- The owner deployed with his personal accounts: Vercel Hobby and Neon Free (Singapore). The site is live at https://artikin.vercel.app (`15d013c`, ARCHITECTURE §16.2).
- `ecbad57` sculpted faces, one style per body preset.
- `96e97d1`, `7946fe1`, `87d9361` My presets: save a shaped figure as a personal preset, up to 50 per user.
- The Vietnamese architecture explainer (PDF) was made for the owner, outside the repo at first.

### 30 November: the AI assistant

- **Providers:** free LLM APIs were compared. Google Gemini (a key from Google AI Studio) is the default; OpenRouter and Groq are optional fallbacks (README "AI assistant (optional)").
- `72c4c82` user guide `docs/USER_GUIDE.md`. It is also the guide agent's knowledge base; DOC-01 and DOC-02 keep it in sync with the shortcuts and the retrieval format.
- `437df77` pose fitter from detected keypoints (ADR-063): mean joint error about 2.9 cm on synthetic tests.
- `3f0e7cc`, `5f8303b` the assistant (ADR-064…068):
  - a supervisor routes each message to the guide agent (BM25 over the user guide) or the pose agent (a vision model reads 27 keypoints, and the fitter runs in the browser);
  - every role has a chain of fallback models;
  - daily quotas are kept in the `ai_usage` table; a region gate and a consent notice apply;
  - nothing is stored except the counters.
- **Real key:** the owner added `GEMINI_API_KEY` on Vercel and locally. Agents kept AGENTS.md rules 2 and 3 (no AI API calls): the owner wasn't available to approve an exception, so live checks are owner-run.
- `e70c25c`, `08ca109` guardrail (ADR-069): only usage questions and photo → pose; everything else gets a fixed refusal in English or Vietnamese. Four layers:
  1. a deterministic pre-filter that runs before any model call;
  2. a supervisor with structured output only, which fails closed;
  3. a guide agent that reports a status, with a per-request canary;
  4. a pose agent whose description is sanitised.
- **Orchestration (ADR-070):** a fixed router in plain TypeScript; no LangGraph, LangChain or AI SDK.
- `5dbfc2e`, `8aa49e4` owner-run red-team eval (TEST_PLAN §4.26): 72 cases. Offline, the pre-filter blocks all 25 marked attacks and none of the 31 legitimate cases.
- `f172fcb`, `bbcc311` model import limit raised from 50 MB to 200 MB. The file is read once, and free storage is checked before the import.
- `366efea`, `99da727` the user's own Gemini key once the free quota runs out (ADR-071). The key stays in the browser and is sent only as a request header; the server never stores or logs it.
- `c758e0d` the PDF moved into the repo, re-printed with OFL fonts only.
- `fecd158` CMP-12 checks committed PDFs for fonts, local paths and workplace markers.

### 1 December: routing flowchart and handoff

- `d2be3fb` the owner's message-routing flowchart became Figure 15 of the PDF.
- The handoff notes and the PDF sources (`docs/pdf-source/`) were added to the repo.

## Lessons for agents

- **Line endings:** the repo is LF (`.gitattributes`). Files written by Windows tools may get CRLF; check before staging.
- **npm:**
  - never contact the public registry directly (AGENTS.md rule 8);
  - start dev servers with `npm run dev` (it preloads the network guard);
  - run `npm run lockfile:normalize` after every install.
- **Servers** bind to localhost and listen on `::1`, so `127.0.0.1` is refused.
- **Headless WebGL:** use Playwright's Chromium with `--use-angle=d3d11-warp --ignore-gpu-blocklist`, and wait for `window.__artikin.ready`. The test hook exists only in builds made with `NEXT_PUBLIC_E2E=1` at build time.
- **`/editor` is static:** whether the assistant shows is decided at build time. After changing AI keys, rebuild locally, or redeploy on Vercel.
- **Type checking:** `npm run typecheck` uses `tsconfig.typecheck.json`. Builds add `.next-sN` entries to `tsconfig.json`; don't commit them.
- **Public repository:** no local paths, machine or account names, workplace markers, secrets, real e-mail addresses or franchise names in any file (CMP-02, CMP-07, IP-01). A committed font needs its license next to it (CMP-09), and PDFs may embed only OFL fonts (CMP-12).
- **Mermaid:** if a node inside a subgraph links outside it, the subgraph's `direction` is ignored; link subgraph to subgraph instead.
