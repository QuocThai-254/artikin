import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAssistantApiClient } from "./api-client";
import { OWN_KEY_STORAGE_KEY, clearOwnKey, loadOwnKey, maskOwnKey, resetOwnKeyMemoryForTests, saveOwnKey } from "./own-key";

// The user's own Gemini key in the browser (ARCHITECTURE §9.13 "Own key"): fake keys only.
const KEY = "test-own-key-0123456789abcdefghijklmnopqrstuvw";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetOwnKeyMemoryForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("own key storage", () => {
  it("keeps the key for this tab by default and on this device only when asked", () => {
    expect(loadOwnKey()).toBeNull();
    saveOwnKey(KEY, false);
    expect(sessionStorage.getItem(OWN_KEY_STORAGE_KEY)).toBe(KEY);
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();

    saveOwnKey(KEY, true);
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBe(KEY);
    expect(sessionStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();
    resetOwnKeyMemoryForTests();
    expect(loadOwnKey()).toEqual({ key: KEY, remember: true });
  });

  it("forgets it everywhere and ignores stored values that aren't keys", () => {
    saveOwnKey(KEY, true);
    sessionStorage.setItem(OWN_KEY_STORAGE_KEY, KEY);
    clearOwnKey();
    expect(loadOwnKey()).toBeNull();
    expect(localStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();
    expect(sessionStorage.getItem(OWN_KEY_STORAGE_KEY)).toBeNull();

    localStorage.setItem(OWN_KEY_STORAGE_KEY, "<script>not a key</script>");
    expect(loadOwnKey()).toBeNull();
    expect(maskOwnKey(KEY)).toBe("••••tuvw");
  });
});

describe("assistant API client", () => {
  function recorder() {
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), init });
      return Response.json({ route: "guide", reply: "", language: "en", usage: {}, ok: true, limited: false });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, requests };
  }

  it("sends the own key only as the X-Artikin-AI-Key header, and only when given", async () => {
    const { fetch, requests } = recorder();
    const client = createAssistantApiClient({ fetch });
    await client.send({ message: "hi" });
    await client.send({ message: "hi" }, { ownKey: KEY });
    await client.checkOwnKey(KEY);

    expect(new Headers(requests[0]?.init?.headers).has("x-artikin-ai-key")).toBe(false);
    expect(new Headers(requests[1]?.init?.headers).get("x-artikin-ai-key")).toBe(KEY);
    expect(String(requests[1]?.init?.body)).not.toContain(KEY);
    expect(requests[2]).toMatchObject({ url: "/api/assistant/key-check", init: { method: "POST", body: "{}" } });
    expect(new Headers(requests[2]?.init?.headers).get("x-artikin-ai-key")).toBe(KEY);
  });
});
