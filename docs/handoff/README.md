# Handoff: continuing Artikin in a new chat

Updated 2026-12-03. Read this when the owner continues the project in a new chat, for example under another account, where the old supervisor chat and its child sessions can't be opened. It also briefs the agent that takes over. History: [HISTORY.md](HISTORY.md). Latest commit: `git log -1`.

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

## 3. State on 2026-12-03

- **Live:** https://artikin.vercel.app on Vercel Hobby (functions in `sin1`) with Neon Free Postgres (Singapore). Every push to `main` deploys.
- **Product:**
  - v1: a mannequin with realistic joint ranges down to the fingers, posing with FK rings and IK handles, a 360° camera, dimmable bulbs with shadows, locking of pose, lights and view, presets, image export, accounts, up to 5 cloud workspaces with autosave, and a guest mode.
  - v1.1: import of the user's own VRM/GLB models, up to 200 MB: VRM humanoid mapping, or GLB bone names in nine common naming conventions (ADR-072), with clear errors for files without a skeleton or with unknown bone names.
  - Static models (ADR-074): files that can't be posed are placed as they are (scene v2, up to 8 per scene).
  - Resizing imported models (ADR-075, scene v3):
    - a figure's imported model shows at 0.3–60 m with one uniform factor, so its proportions and pose stay the same: **Body model → Height**, **Reset to file height**, or the amber diamond above it in the Move tool;
    - static models go up to 60 m on their largest side and get the same handle;
    - the editor adapts the camera, floor, grid, bulbs and shadows to scenes from 0.3 to 60 m (ARCHITECTURE §9.14).
  - Private copies in the account (ADR-073): signed-in users can keep an imported file in a private Vercel Blob store, so it opens on their other devices.
    - The owner created the private Blob store on 2026-12-03, connected for Production and Preview.
    - `MODEL_CLOUD_ALLOWED_EMAILS` is intentionally not set (the owner's choice), so every signed-in user can use it within the free limits.
    - The first real upload is still the live check (open item 1).
  - Sculpted faces per body preset; My presets (up to 50 per user).
  - AI assistant (PROJECT F16): usage questions answered from `docs/USER_GUIDE.md`, photo → pose, a guardrail that refuses everything else, and the user's own Gemini key when the free quota runs out.
- **AI keys:** `GEMINI_API_KEY` is set on Vercel (Production) and in `.env.local`, so the assistant is visible. Agents' test runs never use them: E2E builds accept only local mock providers, the Playwright web server blanks the keys and the assistant specs need `E2E_AI_MOCK=1` (AGENTS.md gotchas, CMP-13).
- **Checks:** `npm run verify` is green (lockfile, lint, typecheck, 1,219 unit tests, build). The compliance project passes 40 of 40 with the local workplace list and the build folders; without the build folders, 3 checks skip. The last full E2E run (S6, 2026-12-03): 325 passed, 0 failed. The E2E suites are listed in `docs/TEST_PLAN.md`.
- **Docs are current:** PROJECT (F1–F16), ARCHITECTURE (ADR-001…075), PROGRESS, TEST_PLAN, USER_GUIDE, QA_REPORT and the Vietnamese PDF (43 pages). `docs/SUPERVISOR_PROMPT_TEMPLATE.md` is a reusable supervisor prompt for multi-agent projects (3c86eb3).
- **Local machine:**
  - A local demo account lives in `.data/pglite`; its credentials are in the owner's private notes, not in the repo.
  - Production server on port 3000: `npm run build`, then `$env:BETTER_AUTH_URL='http://localhost:3000'; npm run start -- -p 3000`. `/editor` is a static page: rebuild after changing AI keys.
  - `git status` may list `src/lib/pose-estimation/fit.ts` as modified with an empty diff. Its content equals `HEAD`; nothing to commit.
- **Outside the repo**, next to the repository folder: the owner's private notes (`..\handoff\`, raw chat summaries with machine and account details), a Vietnamese guide to free LLM APIs (`..\Huong-dan-API-LLM-mien-phi.md`), and a Vietnamese guide to where to find free rigged models and which keywords to search (`..\Tu-khoa-tim-model.md`).

## 4. Open items

1. **Model library** (owner): the private Blob store exists (2026-12-03, Production and Preview; `MODEL_CLOUD_ALLOWED_EMAILS` intentionally unset). Only the live check remains: import a small model with *Keep a private copy in my account* ticked and open the workspace in another browser (README "Model library"). Models imported before this feature are uploaded only with *Keep in my account*.
2. **Live guardrail eval** (owner-run): `npm run eval:assistant` against a local server with the real key (TEST_PLAN §4.26). Send misclassified cases to whoever owns the assistant.
3. **Own Gemini key:** try a real key once in the "Use your own Gemini key" dialog.
4. **QA findings not yet fixed:**
   - Pressing Esc during a drag restores the joint, but moving the pointer before release applies the rotation again.
   - The pose lock doesn't block material and tint changes, adding or duplicating figures, or hiding figures.
   - Keyboard shortcuts are ignored while a `<select>` has focus.
   - The help dialog lists only Ctrl+Y for redo (⌘+Y works too).
   - There is no password reset or account deletion page.
   - R13 (S4): in a tab still running an older bundle, **Reload latest** of a scene saved by a newer version shows "Couldn't load the latest version. Try again." next to the correct reload message. Fix it before the next `SCENE_VERSION` bump (PROGRESS §8).
   - R14 (S8, low): on an imported model standing with its arms down, a click on a forearm or hand selects the whole figure; the joint picker works (PROGRESS §8).
   - `F` and the view presets don't frame static models (ADR-074 v1), so a 60 m statue can end up out of view after a preset.
5. **Not built yet:** mapping bones by hand in the import dialog (estimated 1.5–2 days) and partial skeletons such as upper-body-only models (2–3 days, touches IK, gizmos and presets).
6. **Optional:** cap the texture size (4096 or 2048 px) of heavy imported models; low-memory devices may fail on 4K textures.
7. **Owner checks** in `docs/QA_REPORT.md` §9: performance on a real GPU, Firefox and Safari, a smoke test with a real account, and an optional LICENSE file.
8. **Giant scenes on a real GPU or phone** (owner): a bulb more than 20 m from the people in a scene with giants gets a 2048 px shadow map, about 100 MB of GPU memory per such bulb (QA_REPORT §13). This also applies with the Auto rendering quality, so weak GPUs get it too. If posing feels slow there, set **Rendering quality** to Balanced, which caps shadow maps at 1024 px; the far bulb's shadow at the people's feet is then softer.
9. **Rollback warning:** rolling production back to a build older than scene v3 (before 2026-12-03) makes every workspace saved since then fail to open ("This workspace didn't open") until v3 is deployed again. Nothing is lost: the rows open again once v3 is back (QA_REPORT §13, TEST_PLAN §4.29).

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
