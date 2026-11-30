# AI assistant (S5, PROJECT F16, TEST_PLAN §4.24)

Owner request (2026-11-30): a supervisor model routes each question — usage questions to a small
model answering from the user guide, a photo with a pose to a multimodal model that builds the pose
on a figure (PROJECT A14, ARCHITECTURE §9.13).

Captured by `tests/e2e/editor/assistant.spec.ts` with `E2E_ASSISTANT_SCREENSHOTS=1`: a production
build on localhost (1280 × 800, Playwright's bundled Chromium on the D3D11 WARP software rasterizer)
whose AI provider is the **local mock** `tests/e2e/mock-llm/server.mjs` — no real AI service was
used, so the answers are scripted (the guide answer quotes the first guide section that the real
retrieval selected; the photo reading is a fixed T-pose). The photo is a simple drawn figure made by
the test itself (our own picture). Fake `@example.com` accounts only.

| File | Shows |
|---|---|
| `guest-prompt.png` | A guest opens the assistant: "Sign in to use the assistant" with Sign in / Create account (panel docked over the Properties column) |
| `consent.png` | The one-time disclosure before the first message: provider, free-tier review and training, no personal data, crop or blur faces |
| `guide-answer.png` | "How do I lock the pose?" answered from the guide's lock section; today's usage under the title |
| `pose-result.png` | A photo read as a pose: the detected skeleton (subject's left amber, right blue) with rings at the fitted joints, Apply / Add as new figure, Match the photo's camera angle |
| `pose-applied.png` | After **Apply to Figure 1**: the figure holds the photo's T-pose; the toast offers Undo |
