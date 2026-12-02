import { describe, expect, it } from "vitest";

import { DEFAULT_ASSISTANT_LIMITS, availabilityOf, parseModelChain, readAssistantConfig } from "./config";

const ids = (models: readonly { provider: { id: string }; model: string }[]) =>
  models.map((entry) => `${entry.provider.id}:${entry.model}`);

// next.config.ts inlines NEXT_PUBLIC_E2E into each build; the tests name the build kind, so a value
// left in the shell can't change them.
const normalBuild = (env: Record<string, string>) => readAssistantConfig(env, { e2eBuild: false });
const e2eBuild = (env: Record<string, string>) => readAssistantConfig(env, { e2eBuild: true });

describe("parseModelChain", () => {
  it("splits on the first colon only, since model ids may contain colons", () => {
    expect(parseModelChain(" openrouter:google/gemma-4-26b-a4b-it:free , gemini:gemini-3.5-flash-lite").entries).toEqual([
      { provider: "openrouter", model: "google/gemma-4-26b-a4b-it:free" },
      { provider: "gemini", model: "gemini-3.5-flash-lite" },
    ]);
  });

  it("skips unknown providers, missing models and empty entries", () => {
    expect(parseModelChain("acme:big-model,,gemini:,GROQ:openai/gpt-oss-20b,no-colon")).toEqual({
      entries: [{ provider: "groq", model: "openai/gpt-oss-20b" }],
      skipped: ["acme:big-model", "gemini:", "no-colon"],
    });
  });
});

describe("readAssistantConfig in normal builds", () => {
  it("is disabled and invisible without any key", () => {
    const config = normalBuild({});
    expect(config).toMatchObject({ enabled: false, poseEnabled: false, limits: DEFAULT_ASSISTANT_LIMITS, regionRestriction: true, ownKeyEnabled: false });
    expect(availabilityOf(config)).toEqual({ enabled: false, pose: false, providers: [], ownKey: false });
  });

  it("keeps only the default-chain models whose provider has a key, in order", () => {
    const config = normalBuild({ GEMINI_API_KEY: "g-key", GROQ_API_KEY: "q-key" });
    expect(ids(config.chains.supervisor)).toEqual([
      "gemini:gemini-3.5-flash-lite",
      "gemini:gemini-3.1-flash-lite",
      "groq:openai/gpt-oss-20b",
    ]);
    expect(ids(config.chains.guide)).toEqual(ids(config.chains.supervisor));
    expect(ids(config.chains.vision)).toEqual([
      "gemini:gemini-3.8-flash",
      "gemini:gemini-3.6-flash",
      "gemini:gemini-3.5-flash-lite",
    ]);
    expect(availabilityOf(config)).toEqual({ enabled: true, pose: true, providers: ["Google Gemini", "Groq"], ownKey: true });
  });

  it("enables chat without photo reading when no vision model has a key", () => {
    const config = normalBuild({ GROQ_API_KEY: "q-key" });
    expect(config.enabled).toBe(true);
    expect(config.poseEnabled).toBe(false);
    expect(availabilityOf(config)).toEqual({ enabled: true, pose: false, providers: ["Groq"], ownKey: true });
  });

  it("keeps the chains' Gemini models for users' own keys, also without a site Gemini key", () => {
    const config = normalBuild({ GROQ_API_KEY: "q-key", AI_VISION_MODELS: "gemini:eyes,gemini:eyes,openrouter:x" });
    expect(config.geminiModels).toEqual({
      supervisor: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      guide: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      vision: ["eyes"],
    });
    expect(config.geminiBaseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai/");
    expect(config.ownKeyEnabled).toBe(true);
    const noGemini = normalBuild({ GROQ_API_KEY: "q", AI_SUPERVISOR_MODELS: "groq:a", AI_GUIDE_MODELS: "groq:a" });
    expect(noGemini.ownKeyEnabled).toBe(false);
    // A local mock may stand in for Gemini; other plain-http hosts are ignored.
    expect(normalBuild({ AI_GEMINI_BASE_URL: "http://localhost:3015/v1" }).geminiBaseUrl).toBe("http://localhost:3015/v1");
    expect(normalBuild({ AI_GEMINI_BASE_URL: "http://example.com/v1" }).geminiBaseUrl).toMatch(/^https:\/\/generativelanguage/);
  });

  it("accepts a custom provider over https or on localhost only", () => {
    const local = normalBuild({
      AI_CUSTOM_BASE_URL: "http://localhost:3016/v1",
      AI_CUSTOM_API_KEY: "mock",
      AI_SUPERVISOR_MODELS: "custom:router",
      AI_GUIDE_MODELS: "custom:guide",
      AI_VISION_MODELS: "custom:vision",
    });
    expect(ids(local.chains.vision)).toEqual(["custom:vision"]);
    expect(local.chains.guide[0]?.provider).toMatchObject({ baseUrl: "http://localhost:3016/v1", apiKey: "mock", label: "Custom AI provider" });

    const plainHttp = normalBuild({ AI_CUSTOM_BASE_URL: "http://example.com/v1", AI_CUSTOM_API_KEY: "k", AI_SUPERVISOR_MODELS: "custom:m", AI_GUIDE_MODELS: "custom:m" });
    expect(plainHttp.enabled).toBe(false);
    const noKey = normalBuild({ AI_CUSTOM_BASE_URL: "https://llm.example.com/v1", AI_SUPERVISOR_MODELS: "custom:m", AI_GUIDE_MODELS: "custom:m" });
    expect(noKey.enabled).toBe(false);
  });

  it("applies chain overrides (deduplicated), limits and the region switch", () => {
    const config = normalBuild({
      GEMINI_API_KEY: "g",
      OPENROUTER_API_KEY: "o",
      AI_SUPERVISOR_MODELS: "openrouter:a:free, gemini:b, openrouter:a:free, groq:c",
      AI_USER_DAILY_CHAT_LIMIT: "5",
      AI_GLOBAL_DAILY_POSE_LIMIT: "0",
      AI_USER_KEY_DAILY_CHAT_LIMIT: "80",
      AI_REGION_RESTRICTION: "OFF",
      BETTER_AUTH_URL: "https://artikin.example.com",
    });
    expect(ids(config.chains.supervisor)).toEqual(["openrouter:a:free", "gemini:b"]);
    expect(config.limits).toEqual({ user: { chat: 5, pose: 10 }, global: { chat: 400, pose: 0 }, ownKey: { chat: 80, pose: 50 } });
    expect(config.regionRestriction).toBe(false);
    expect(config.chains.supervisor[0]?.provider.headers).toEqual({ "X-Title": "Artikin", "HTTP-Referer": "https://artikin.example.com" });
  });

  it("rejects invalid limits", () => {
    expect(() => normalBuild({ AI_USER_DAILY_CHAT_LIMIT: "lots" })).toThrow(/AI_USER_DAILY_CHAT_LIMIT/);
    expect(() => normalBuild({ AI_GLOBAL_DAILY_CHAT_LIMIT: "-1" })).toThrow();
  });
});

describe("readAssistantConfig in E2E builds (NEXT_PUBLIC_E2E=1)", () => {
  // An E2E server may load the owner's .env.local, which can hold real provider keys (AGENTS.md rule 2).
  const SITE_KEYS = { GEMINI_API_KEY: "site-gemini-key", OPENROUTER_API_KEY: "site-openrouter-key", GROQ_API_KEY: "site-groq-key" };
  const MOCK = "http://localhost:3015/v1";

  it("ignores every provider that isn't a local mock, so real keys alone leave the assistant off", () => {
    const env = {
      ...SITE_KEYS,
      AI_CUSTOM_BASE_URL: "https://llm.example.com/v1",
      AI_CUSTOM_API_KEY: "custom-key",
      AI_GEMINI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/",
      AI_SUPERVISOR_MODELS: "custom:a,gemini:b,openrouter:c,groq:d",
      AI_GUIDE_MODELS: "custom:a,gemini:b",
    };
    const config = e2eBuild(env);
    expect(config).toMatchObject({ enabled: false, poseEnabled: false, ownKeyEnabled: false });
    expect(config.chains).toEqual({ supervisor: [], guide: [], vision: [] });
    expect(config.geminiModels).toEqual({ supervisor: [], guide: [], vision: [] });
    expect(availabilityOf(config)).toEqual({ enabled: false, pose: false, providers: [], ownKey: false });
    // The same environment in a normal build uses all four providers.
    expect(ids(normalBuild(env).chains.supervisor)).toEqual(["custom:a", "gemini:b", "openrouter:c", "groq:d"]);
  });

  it("keeps the mock setup working: plain-http providers on this machine only", () => {
    const config = e2eBuild({
      ...SITE_KEYS,
      AI_CUSTOM_BASE_URL: MOCK,
      AI_CUSTOM_API_KEY: "mock",
      AI_GEMINI_BASE_URL: MOCK,
      AI_SUPERVISOR_MODELS: "custom:mock-router,gemini:mock-router,openrouter:x,groq:y",
      AI_GUIDE_MODELS: "custom:mock-guide,gemini:mock-guide",
      AI_VISION_MODELS: "custom:mock-vision,gemini:mock-vision",
    });
    expect(ids(config.chains.supervisor)).toEqual(["custom:mock-router", "gemini:mock-router"]);
    for (const model of Object.values(config.chains).flat()) expect(model.provider.baseUrl).toBe(MOCK);
    expect(config).toMatchObject({ enabled: true, poseEnabled: true, ownKeyEnabled: true, geminiBaseUrl: MOCK });
    expect(config.geminiModels.guide).toEqual(["mock-guide"]);
  });

  it("offers users' own keys only when Gemini points at a local mock", () => {
    const env = { AI_CUSTOM_BASE_URL: MOCK, AI_CUSTOM_API_KEY: "mock", AI_SUPERVISOR_MODELS: "custom:r,gemini:r", AI_GUIDE_MODELS: "custom:g,gemini:g" };
    const config = e2eBuild(env);
    expect(config).toMatchObject({ enabled: true, ownKeyEnabled: false });
    expect(config.geminiModels).toEqual({ supervisor: [], guide: [], vision: [] });
    expect(availabilityOf(config).ownKey).toBe(false);
    expect(e2eBuild({ ...env, AI_GEMINI_BASE_URL: MOCK }).ownKeyEnabled).toBe(true);
  });

  it.each([
    ["http://localhost:3015/v1", true],
    ["http://127.0.0.1:3015/v1", true],
    ["http://[::1]:3015/v1", true],
    ["https://localhost:3015/v1", false],
    ["http://localhost.example.com/v1", false],
    ["http://localhost@llm.example.com/v1", false],
    ["http://192.168.1.20:3015/v1", false],
    ["https://llm.example.com/v1", false],
  ])("custom provider at %s → used: %s", (url, used) => {
    const config = e2eBuild({ AI_CUSTOM_BASE_URL: url, AI_CUSTOM_API_KEY: "mock", AI_SUPERVISOR_MODELS: "custom:r", AI_GUIDE_MODELS: "custom:g" });
    expect(config.enabled).toBe(used);
  });
});

describe.each([
  ["a normal build", false],
  ["an E2E build", true],
])("provider keys set to a space in %s", (_kind, e2e) => {
  // The E2E harness blanks the keys of .env.local this way (CMP-13, TEST_PLAN §4.24).
  const BLANK_KEYS = { GEMINI_API_KEY: " ", OPENROUTER_API_KEY: " ", GROQ_API_KEY: " " };

  it("count as no key: no provider, so with nothing else configured the assistant is off", () => {
    const config = readAssistantConfig(BLANK_KEYS, { e2eBuild: e2e });
    expect(config.chains).toEqual({ supervisor: [], guide: [], vision: [] });
    expect(config).toMatchObject({ enabled: false, poseEnabled: false, ownKeyEnabled: false });
    expect(availabilityOf(config)).toEqual({ enabled: false, pose: false, providers: [], ownKey: false });
    // Also when the chains name those providers.
    const named = readAssistantConfig({ ...BLANK_KEYS, AI_SUPERVISOR_MODELS: "gemini:a,openrouter:b,groq:c", AI_GUIDE_MODELS: "groq:c" }, { e2eBuild: e2e });
    expect(named.chains).toEqual({ supervisor: [], guide: [], vision: [] });
    expect(named.enabled).toBe(false);
  });
});
