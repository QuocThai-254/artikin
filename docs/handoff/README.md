# Handoff: continuing Artikin in a new chat

Updated 2026-12-01. Read this when the owner continues the project in a new chat, for example under another account, where the old supervisor chat and its child sessions can't be opened. It also briefs the agent that takes over. History: [HISTORY.md](HISTORY.md). Latest commit: `git log -1`.

## 1. Start a new chat

1. Sign in to the app with the new account and add this repository. On a machine without a copy, clone https://github.com/QuocThai-254/artikin and run `npm install`.
2. On a new machine:
   - create `.env.local` from `.env.example`: set `BETTER_AUTH_SECRET` to a random value (the command is in the file); `DATABASE_URL` can stay empty, because locally the app uses PGlite; `GEMINI_API_KEY` turns on the assistant;
   - sign in to Git as the owner (QuocThai-254) before the first push.
3. Open a new chat and paste this prompt (Vietnamese, because the owner chats in Vietnamese):

```text
Bạn là supervisor agent của project Artikin (repo này, nhánh main). Trước khi làm gì, đọc docs/handoff/README.md và docs/handoff/HISTORY.md, rồi AGENTS.md, docs/PROGRESS.md, docs/ARCHITECTURE.md và docs/PROJECT.md. Nếu cạnh repo có thư mục ..\handoff\checkpoints (ghi chú riêng của chat cũ) thì đọc thêm. Trả lời tôi bằng tiếng Việt; code, comment và docs trong project bằng tiếng Anh. Giao việc cho các session con (dạng chat để tôi hỏi thêm) và chạy song song các việc không liên quan nhau. Trước tiên, tóm tắt cho tôi trạng thái hiện tại và các việc còn mở.
```

## 2. Working agreements with the owner

| Topic | Agreement |
|---|---|
| Language | The owner writes in Vietnamese; answer in Vietnamese. Everything in the project is English (AGENTS.md "Language"), except the owner's Vietnamese PDF. |
| Way of working | A supervisor chat plans and splits the work across child chat sessions the owner can message, and runs independent ones in parallel. Child sessions stay in their ownership areas (PROGRESS §4). The supervisor reviews their commits, pushes and reports. |
| Commit and push | "cập nhật code xong nhớ commit và push" (2026-11-27): after a change, run the relevant checks (`npm run verify`, the affected E2E specs, the compliance project), commit by path, and push to `main`. Vercel deploys `main`. Never change `user.name`, `user.email` or `origin` (AGENTS.md golden rule 1). |
| The PDF | "làm xong thì nếu có gì sửa thì cập nhật lại cái file pdf cho tôi": update `docs/Artikin-Kien-truc.pdf` whenever the architecture changes ([docs/pdf-source/README.md](../pdf-source/README.md)). |
| Accounts | Personal accounts only: GitHub QuocThai-254, Vercel, Neon, Google AI Studio. Agents never sign up for or sign in to services; the owner does dashboard steps himself. |
| AI APIs | Agents don't call AI providers (AGENTS.md rules 2 and 3). On 2026-11-30 the owner was asked about a bounded exception for testing the assistant with his key. He didn't answer, so the rule stays: agents use the mock provider and the owner runs the live checks. Ask him again if live testing becomes necessary. |
| Copyright | No copyrighted characters (AGENTS.md rule 6, PROJECT §15). Decline requests for specific characters; offer the generic presets, the import of the user's own licensed models, or tools to create original characters. |
| Pushing | Push with the owner's GitHub account, from a terminal he signed in to. An agent shell may be signed in to a different account. |

## 3. State on 2026-12-02

- **Live:** https://artikin.vercel.app on Vercel Hobby (functions in `sin1`) with Neon Free Postgres (Singapore). Every push to `main` deploys.
- **Product:**
  - v1: a mannequin with realistic joint ranges down to the fingers, posing with FK rings and IK handles, a 360° camera, dimmable bulbs with shadows, locking of pose, lights and view, presets, image export, accounts, up to 5 cloud workspaces with autosave, and a guest mode.
  - v1.1: import of the user's own VRM/GLB models, up to 200 MB: VRM humanoid mapping, or GLB bone names in nine common naming conventions (ADR-072), with clear errors for files without a skeleton or with unknown bone names.
  - Static models (ADR-074): files that can't be posed are placed as they are (scene v2, up to 8 per scene).
  - Private copies in the account (ADR-073): signed-in users can keep an imported file in a private Vercel Blob store, so it opens on their other devices. **Hidden until the owner creates the store** (open item 1).
  - Sculpted faces per body preset; My presets (up to 50 per user).
  - AI assistant (PROJECT F16): usage questions answered from `docs/USER_GUIDE.md`, photo → pose, a guardrail that refuses everything else, and the user's own Gemini key when the free quota runs out.
- **AI keys:** `GEMINI_API_KEY` is set on Vercel (Production) and in `.env.local`, so the assistant is visible. Agents' test runs never use them: E2E builds accept only local mock providers, the Playwright web server blanks the keys and the assistant specs need `E2E_AI_MOCK=1` (AGENTS.md gotchas, CMP-13).
- **Checks:** `npm run verify` is green (lockfile, lint, typecheck, 1,163 unit tests, build). The compliance project passes 37 tests (40 with the local workplace list) and skips 3 that need build folders. The last full E2E run (S6, 2026-12-02): 304 passed, 0 failed. The E2E suites are listed in `docs/TEST_PLAN.md`.
- **Docs are current:** PROJECT (F1–F16), ARCHITECTURE (ADR-001…074), PROGRESS, TEST_PLAN, USER_GUIDE, QA_REPORT and the Vietnamese PDF (42 pages).
- **Local machine:**
  - A local demo account lives in `.data/pglite`; its credentials are in the owner's private notes, not in the repo.
  - Production server on port 3000: `npm run build`, then `$env:BETTER_AUTH_URL='http://localhost:3000'; npm run start -- -p 3000`. `/editor` is a static page: rebuild after changing AI keys.
  - `git status` may list `src/lib/pose-estimation/fit.ts` as modified with an empty diff. Its content equals `HEAD`; nothing to commit.
- **Outside the repo**, next to the repository folder: the owner's private notes (`..\handoff\`, raw chat summaries with machine and account details) and a Vietnamese guide to free LLM APIs (`..\Huong-dan-API-LLM-mien-phi.md`).

## 4. Open items

1. **Model library** (owner, one time): create a **private** Vercel Blob store, connect it to the project for Production, optionally set `MODEL_CLOUD_ALLOWED_EMAILS` to existing accounts only, redeploy, then run the live check: import a small model with *Keep a private copy in my account* ticked and open the workspace in another browser (README "Model library"). Models imported before this feature are uploaded only with *Keep in my account*.
2. **Live guardrail eval** (owner-run): `npm run eval:assistant` against a local server with the real key (TEST_PLAN §4.26). Send misclassified cases to whoever owns the assistant.
3. **Own Gemini key:** try a real key once in the "Use your own Gemini key" dialog.
4. **QA findings not yet fixed:**
   - Pressing Esc during a drag restores the joint, but moving the pointer before release applies the rotation again.
   - The pose lock doesn't block material and tint changes, adding or duplicating figures, or hiding figures.
   - Keyboard shortcuts are ignored while a `<select>` has focus.
   - The help dialog lists only Ctrl+Y for redo (⌘+Y works too).
   - There is no password reset or account deletion page.
5. **Not built yet:** mapping bones by hand in the import dialog (estimated 1.5–2 days) and partial skeletons such as upper-body-only models (2–3 days, touches IK, gizmos and presets).
6. **Optional:** cap the texture size (4096 or 2048 px) of heavy imported models; low-memory devices may fail on 4K textures.
7. **Owner checks** in `docs/QA_REPORT.md` §9: performance on a real GPU, Firefox and Safari, a smoke test with a real account, and an optional LICENSE file.

## 5. Former child sessions

The old sessions can't move to another account. Start new ones per area when needed; ownership is in PROGRESS §4.

| Session | Area |
|---|---|
| S1 | Foundation: tooling, config, compliance guards |
| S2 | 3D engine and editor; pose fitter from keypoints |
| S3 | Auth and workspaces (API, database) |
| S4 | Cloud integration (autosave, guest draft import) |
| S5 | Presets and body looks; the AI assistant, its guardrail and the own-key flow |
| S6 | QA and release: test plan, E2E, compliance, user guide, guardrail eval |
| S7 | Landing page and brand |
| S8 | Model import |
