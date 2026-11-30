import type { AssistantResponse, AssistantUsage } from "@/features/assistant/contract";

import { expectApiError, expectJson, type ArtikinApi } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { expect, test } from "../fixtures/test";
import { NOT_CONFIGURED_REASON, assistantConfigured, pngDataUrl, solidPng } from "../helpers/assistant";

/**
 * AI assistant API (PROJECT F16, ARCHITECTURE §9.13, TEST_PLAN §4.24) against the local mock
 * provider: routing by the supervisor, guide answers from docs/USER_GUIDE.md, photo → keypoints,
 * quotas, region rule and validation. The supervisor chain starts with `mock-busy` (always 429),
 * so every answer also proves the fallback to the next model.
 */

const PHOTO = { dataUrl: pngDataUrl(solidPng(600, 600)), width: 600, height: 600 };

async function ask(api: ArtikinApi, body: Record<string, unknown>, headers?: Record<string, string>): Promise<AssistantResponse> {
  return expectJson<AssistantResponse>(await api.raw("POST", "/api/assistant", { data: body, ...(headers ? { headers } : {}) }), 200);
}

async function usage(api: ArtikinApi): Promise<AssistantUsage> {
  return (await expectJson<{ usage: AssistantUsage }>(await api.raw("GET", "/api/assistant"), 200)).usage;
}

test.describe("AI assistant API — guests", () => {
  test.beforeEach(() => requireFeatures("assistant"));

  test("AST-01 guests get 401 and nothing reaches a provider @p0", async ({ api }) => {
    await expectApiError(await api.raw("GET", "/api/assistant"), 401, "UNAUTHORIZED");
    await expectApiError(await api.raw("POST", "/api/assistant", { data: { message: "How do I lock the pose?" } }), 401, "UNAUTHORIZED");
  });
});

test.describe("AI assistant API — mock provider", () => {
  test.beforeEach(async ({ signedInApi }) => {
    requireFeatures("assistant");
    test.skip(!(await assistantConfigured(signedInApi.api)), NOT_CONFIGURED_REASON);
  });

  test("AST-02 a usage question is answered from the matching guide section and counted @p0", async ({ signedInApi }) => {
    const { api } = signedInApi;
    const before = await usage(api);
    expect(before.chat.used).toBe(0);
    expect(Date.parse(before.resetsAt)).toBeGreaterThan(Date.now());

    const answer = await ask(api, { message: "How do I lock the pose?", figure: { name: "Figure 1" } });
    expect(answer).toMatchObject({ route: "guide", language: "en" });
    expect(answer.reply).toMatch(/\*\*[^*]*lock[^*]*\*\*/i);
    expect(answer.usage.chat.used).toBe(1);
    expect(answer.usage.pose.used).toBe(0);
  });

  test("AST-03 a Vietnamese question finds the English guide and keeps its language @p1", async ({ signedInApi }) => {
    const answer = await ask(signedInApi.api, { message: "Phím tắt để xoay camera là gì?" });
    expect(answer).toMatchObject({ route: "guide", language: "vi" });
    expect(answer.reply).toMatch(/From the guide, \*\*/);
  });

  test("AST-04 small talk and photo requests get the supervisor's reply without a vision call @p1", async ({ signedInApi }) => {
    const { api } = signedInApi;
    expect(await ask(api, { message: "hello there" })).toMatchObject({ route: "other", reply: expect.stringContaining("Artikin") });
    const noPhoto = await ask(api, { message: "Copy the pose from my photo" });
    expect(noPhoto).toMatchObject({ route: "pose", reply: expect.stringMatching(/attach a photo/i) });
    expect(noPhoto.pose).toBeUndefined();
    expect(noPhoto.usage.pose.used).toBe(0);
  });

  test("AST-05 a photo becomes validated keypoints and counts a photo reading @p0", async ({ signedInApi }) => {
    const answer = await ask(signedInApi.api, { message: "", image: PHOTO });
    expect(answer.route).toBe("pose");
    expect(answer.reply).toMatch(/T-pose/);
    expect(answer.pose).toMatchObject({ version: 1, source: "llm", image: { width: 600, height: 600 }, view: "front", hands: { left: "open" }, grounded: true });
    const keypoints = answer.pose?.keypoints ?? {};
    expect(Object.keys(keypoints)).toHaveLength(27);
    // 0–1000 model coordinates → image fractions; the subject's left side is on the image's right.
    expect(keypoints.leftShoulder?.x).toBeCloseTo(0.578, 3);
    expect(keypoints.leftWrist?.x ?? 0).toBeGreaterThan(keypoints.rightWrist?.x ?? 1);
    expect(answer.usage).toMatchObject({ chat: { used: 1 }, pose: { used: 1 } });
  });

  test("AST-06 requests from the EEA, Switzerland or the UK are refused (free-tier terms) @p0", async ({ signedInApi }) => {
    const { api } = signedInApi;
    for (const country of ["DE", "CH", "GB"]) {
      await expectApiError(await api.raw("POST", "/api/assistant", { data: { message: "hello" }, headers: { "x-artikin-test-country": country } }), 403, "AI_REGION_UNAVAILABLE");
    }
    await expectApiError(await api.raw("GET", "/api/assistant", { headers: { "x-artikin-test-country": "NO" } }), 403, "AI_REGION_UNAVAILABLE");
    expect((await ask(api, { message: "hello" }, { "x-artikin-test-country": "VN" })).route).toBe("other");
    expect((await usage(api)).chat.used).toBe(1);
  });

  test("AST-07 invalid messages and photos are rejected before any model call @p1", async ({ signedInApi }) => {
    const { api } = signedInApi;
    await expectApiError(await api.raw("POST", "/api/assistant", { data: { message: "   " } }), 400, "VALIDATION_ERROR");
    await expectApiError(await api.raw("POST", "/api/assistant", { data: { message: "x".repeat(2001) } }), 400, "VALIDATION_ERROR");
    await expectApiError(
      await api.raw("POST", "/api/assistant", { data: { message: "", image: { ...PHOTO, width: 601 } } }),
      400,
      "VALIDATION_ERROR",
    );
    await expectApiError(
      await api.raw("POST", "/api/assistant", { data: { message: "", image: { dataUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", width: 1, height: 1 } } }),
      400,
      "VALIDATION_ERROR",
    );
    await expectApiError(await api.raw("POST", "/api/assistant", { data: { message: "x".repeat(2.5 * 1024 * 1024) } }), 413, "PAYLOAD_TOO_LARGE");
    expect((await usage(api)).chat.used).toBe(0);
  });

  test("AST-08 the daily message quota answers 429 with the reset time @p0", async ({ signedInApi }) => {
    const { api } = signedInApi;
    const { chat } = await usage(api);
    test.skip(chat.limit > 10, "Set AI_USER_DAILY_CHAT_LIMIT to 10 or less for this check (TEST_PLAN §4.24)");
    for (let index = 0; index < chat.limit; index += 1) await ask(api, { message: "hello" });
    const refused = await api.raw("POST", "/api/assistant", { data: { message: "hello" } });
    const { error } = await expectApiError(refused, 429, "AI_QUOTA_REACHED");
    expect(error.details).toMatchObject({ kind: "chat", scope: "user", resetsAt: expect.stringMatching(/T00:00:00\.000Z$/) });
    expect((await usage(api)).chat).toEqual({ used: chat.limit, limit: chat.limit });
  });
});
