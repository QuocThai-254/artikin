import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { aiUsage } from "@/lib/db/schema";
import { createTestDb, type TestDatabase } from "@/lib/db/test-utils";

import { readAssistantConfig } from "./config";
import { checkOwnKey, ownKeyChains, readOwnKey } from "./own-key";
import { KEY_CHECKS_PER_HOUR } from "./quota";

// The user's own Gemini key (ARCHITECTURE §9.13 "Own key"). `fetch` is scripted: nothing leaves the machine.
const OWN_KEY = "test-own-key-0123456789abcdefghijklmnopqrstuvw";
const SITE_KEY = "site-gemini-key-0123456789abcdefghijklmnopq";

const headers = (value?: string) =>
  new Headers(value === undefined ? {} : { "X-Artikin-AI-Key": value });

describe("readOwnKey", () => {
  it("reads a key of plausible length and characters, without assuming a format", () => {
    expect(readOwnKey(headers())).toBeUndefined();
    expect(readOwnKey(headers("   "))).toBeUndefined();
    expect(readOwnKey(headers(` ${OWN_KEY} `))).toBe(OWN_KEY);
    expect(readOwnKey(headers("k".repeat(39)))).toHaveLength(39);
    expect(readOwnKey(headers("k".repeat(53)))).toHaveLength(53);
  });

  it("refuses malformed keys without echoing them", () => {
    for (const value of [
      "short-key",
      `${OWN_KEY} extra`,
      `${OWN_KEY}"`,
      `${"a".repeat(20)}+${"b".repeat(20)}`,
      "x".repeat(201),
    ]) {
      let error: unknown;
      try {
        readOwnKey(headers(value));
      } catch (caught) {
        error = caught;
      }
      expect(error, value).toMatchObject({
        status: 400,
        code: "AI_USER_KEY_INVALID",
        details: { reason: "format" },
      });
      expect(JSON.stringify(error) + String((error as Error).message)).not.toContain(
        value.slice(0, 12),
      );
    }
  });
});

describe("ownKeyChains", () => {
  it("runs only the chains' Gemini models, with the user's key and never the site's", () => {
    const config = readAssistantConfig(
      {
        GEMINI_API_KEY: SITE_KEY,
        GROQ_API_KEY: "groq-site-key",
        AI_VISION_MODELS: "groq:x,gemini:eyes",
      },
      { e2eBuild: false },
    );
    const chains = ownKeyChains(config, OWN_KEY);
    expect(chains.supervisor.map((entry) => entry.model)).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ]);
    expect(chains.vision.map((entry) => entry.model)).toEqual(["eyes"]);
    for (const entry of [...chains.supervisor, ...chains.guide, ...chains.vision]) {
      expect(entry.provider).toEqual({
        id: "gemini",
        label: "Google Gemini",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
        apiKey: OWN_KEY,
        headers: {},
      });
    }
    expect(JSON.stringify(chains)).not.toMatch(/site-gemini-key|groq-site-key/);
  });
});

describe("checkOwnKey", () => {
  let testDb: TestDatabase;
  const CONFIG = readAssistantConfig(
    {
      GROQ_API_KEY: "groq-site-key",
      AI_GEMINI_BASE_URL: "http://localhost:3999/v1beta/openai/",
    },
    { e2eBuild: false },
  );

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(aiUsage);
  });

  function provider(respond: () => Response | Promise<Response>) {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return respond();
    }) as unknown as typeof globalThis.fetch;
    return { fetch, calls };
  }

  const check = (fetch: typeof globalThis.fetch, userId = "ana") =>
    checkOwnKey(userId, OWN_KEY, { db: testDb.db, config: CONFIG, fetch });

  it("lists the models with the key: 200 is valid, 429 valid but rate-limited", async () => {
    const ok = provider(() => Response.json({ data: [{ id: "models/gemini-3.5-flash-lite" }] }));
    await expect(check(ok.fetch)).resolves.toEqual({ ok: true, limited: false });
    expect(ok.calls[0]?.url).toBe("http://localhost:3999/v1beta/openai/models");
    expect(new Headers(ok.calls[0]?.init?.headers).get("authorization")).toBe(`Bearer ${OWN_KEY}`);
    await expect(check(provider(() => new Response("{}", { status: 429 })).fetch)).resolves.toEqual(
      { ok: true, limited: true },
    );
  });

  it("reports a refused key (400 API_KEY_INVALID, 401, 403) and other failures without the key", async () => {
    const logs = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const invalid = () =>
      Response.json(
        {
          error: {
            code: 400,
            message: "API key not valid. Please pass a valid API key.",
            status: "INVALID_ARGUMENT",
          },
        },
        { status: 400 },
      );
    for (const respond of [
      invalid,
      () => new Response("{}", { status: 401 }),
      () => new Response("{}", { status: 403 }),
    ]) {
      await expect(check(provider(respond).fetch)).rejects.toMatchObject({
        status: 400,
        code: "AI_USER_KEY_INVALID",
        details: { reason: "rejected" },
      });
    }
    await expect(
      check(provider(() => new Response("{}", { status: 500 })).fetch),
    ).rejects.toMatchObject({ status: 502, code: "AI_PROVIDER_ERROR" });
    await expect(
      check(provider(() => Promise.reject(new TypeError("offline"))).fetch),
    ).rejects.toMatchObject({ code: "AI_PROVIDER_ERROR" });
    expect(logs.mock.calls.flat().join(" ")).not.toContain(OWN_KEY);
  });

  it("allows a limited number of checks per user and hour, then refuses without calling the provider", async () => {
    const ok = provider(() => Response.json({ data: [] }));
    for (let count = 0; count < KEY_CHECKS_PER_HOUR; count += 1) await check(ok.fetch);
    await expect(check(ok.fetch)).rejects.toMatchObject({
      status: 429,
      code: "AI_KEY_CHECK_LIMIT",
    });
    expect(ok.calls).toHaveLength(KEY_CHECKS_PER_HOUR);
    await expect(check(ok.fetch, "bob")).resolves.toMatchObject({ ok: true });
  });

  it("refuses where own keys are off — e.g. an E2E build without a local Gemini mock — without counting or calling", async () => {
    const e2eConfig = readAssistantConfig(
      {
        GEMINI_API_KEY: SITE_KEY,
        GROQ_API_KEY: "groq-site-key",
        AI_CUSTOM_BASE_URL: "http://localhost:3999/v1",
        AI_CUSTOM_API_KEY: "mock",
        AI_SUPERVISOR_MODELS: "custom:router,gemini:router",
        AI_GUIDE_MODELS: "custom:guide,gemini:guide",
      },
      { e2eBuild: true },
    );
    expect(e2eConfig).toMatchObject({ enabled: true, ownKeyEnabled: false });
    const ok = provider(() => Response.json({ data: [] }));
    await expect(
      checkOwnKey("ana", OWN_KEY, { db: testDb.db, config: e2eConfig, fetch: ok.fetch }),
    ).rejects.toMatchObject({ status: 503, code: "AI_NOT_CONFIGURED" });
    expect(ok.calls).toHaveLength(0);
    expect(await testDb.db.select().from(aiUsage)).toHaveLength(0);
  });
});
