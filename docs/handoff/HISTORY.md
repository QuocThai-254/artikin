# Project history

How Artikin was built, 26 November to 3 December 2026: one supervisor chat and eight child chat sessions. This is a curated summary of the supervisor's notes. The raw notes stay with the owner, outside the repo, because they hold machine and account details. Details live in `docs/PROGRESS.md` (task board and work log), the ADR log in `docs/ARCHITECTURE.md`, and `git log`.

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

### 2 December: GLB bone names, models on every device, static models

- `521ca8b`, `631d385` GLB rigs are mapped by nine bone-naming conventions (ADR-072). A file without bones says "no skeleton"; unknown names quote some of the file's bones and list the missing ones, in neutral copy.
- **Model library** (ADR-073; the owner wanted a model imported on his phone to show on his laptop too):
  - server (S3): `9a7de73`, `afa4643`, `9ca604a`, `7b4b7b1`, `77c0ea9`. A private Vercel Blob store with presigned direct `PUT`/`GET` (the file never passes through a function), `user_model` and monthly `model_usage` counters, caps below the Hobby limits, and a local adapter for development and E2E;
  - client (S8): `6e0232f`, `5995bae`. *Keep a private copy in my account* (on by default, remembered per device), *Keep in my account* for earlier imports, and downloads checked against the SHA-256;
  - S6's QA (`2f0286b`) found MC-1…MC-5; S3 fixed them in `01919d9` and `f327f76` (migration 0004).
- **Static models** (ADR-074; the owner agreed to import models frozen in a pose): scene v2 with `props` and a 1 → 2 migration; a server guard so a tab still running v1 can't drop them. Commits `e41efcf`, `05c6a5c`, `ce2c38d`, `ea951ce`, `3113ea8`. Final QA `b9b1f49`: 304 E2E passed; finding ST-1 accepted with corrected docs (`e93814b`).
- **Compliance incident**, contained: two agents' test servers loaded the owner's real AI key from `.env.local`, and the assistant specs sent synthetic test data to the real provider. Prevention: E2E builds accept only local mock providers (`6dcfbc8`), the harness blanks the keys and the specs need an explicit opt-in (`f4cd28f`, CMP-13), and AGENTS.md gained two gotchas.
- PDF updated twice (`8c2d5ba`, `b5d6061`): 42 pages, 24 figures.

### 3 December: a prompt template, the model store, resizing imported models

- `3c86eb3` a reusable supervisor prompt template for multi-agent projects (`docs/SUPERVISOR_PROMPT_TEMPLATE.md`), at the owner's request.
- **Model store:** the owner created the private Vercel Blob store for the model library, connected for Production and Preview. `MODEL_CLOUD_ALLOWED_EMAILS` stays unset by his choice, so every signed-in user can keep copies within the free limits. The first real upload is the remaining live check.
- **Resizing imported models** (ADR-075, scene v3). The owner poses giant models and puts people next to them.
  - A figure's imported model shows at 0.3–60 m with one uniform factor: the **Height** field, **Reset to file height**, or an amber scale handle in the Move tool (`Shift` for fine steps, `Ctrl`/`Cmd` to snap, `Esc` to cancel, one undo step per drag). Static models go up to 60 m and get the same handle.
  - Positions go to ±200 m and the camera to ±1000 m. A server check per feature keeps a tab still running scene v2 from saving over a resized model or a static model above 50 m.
  - The editor follows the scene's size from 0.3 to 60 m: camera clipping, orbit and framing, floor and grid, bulbs, shadows and IK handles (ARCHITECTURE §9.14).
  - Commits `5aa81c9`…`2ff71f1`: S8 the model import, the Height field and static models; S2 the bounds, the handle and the scene scale (`85dce80`); S6 the QA harness and cases.
- **QA (S6, QA_REPORT §13):**
  - the mannequin standing in for a 60 m model on a device without its file sank 1.47 m into the floor; fixed in `8419ae1`;
  - a person's shadow next to a giant lit from about 100 m away was faint and detached from the feet (RSZ-17), which blocked the release. S2 fixed it in `85dce80`: such a bulb gets the next shadow-map tier;
  - verdict ready to push: 325 E2E passed, 0 failed; the default scene unchanged pixel for pixel; a v2 → v3 deploy simulated with a rollback;
  - known issues R13 and R14 stay open by decision (PROGRESS §8).
- Pushed as `2ff71f1`; Vercel deployed it successfully and the live checks passed.
- PDF updated (`8f140dd`): 43 pages, 25 figures.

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
- **Mermaid:** if a node inside a subgraph links outside it, the subgraph's `direction` is ignored; link subgraph to subgraph instead. Keep rows to about six nodes, so text stays legible at page width.
- **The owner's AI key** is in `.env.local`: start servers only through the harness or with the provider keys set to a space, and run assistant specs only against the mock with `E2E_AI_MOCK=1`. When an incident happens, send the interim rule to every active agent at once.
- **Shared git index:** several sessions commit in one folder; build commits from a private index (AGENTS.md).
- **Push an explicit SHA** (`git push origin <sha>:main`), so commits that land while you review don't go out unreviewed. Hold pushes while a schema change is half done.
- **PDF fonts:** a character the PDF fonts lack (for example CJK) makes Chromium embed a system font, which CMP-12 rejects.
