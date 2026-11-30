import { describe, expect, it } from "vitest";

import { DEFAULT_ASSISTANT_LIMITS, availabilityOf, parseModelChain, readAssistantConfig } from "./config";

const ids = (models: readonly { provider: { id: string }; model: string }[]) =>
  models.map((entry) => `${entry.provider.id}:${entry.model}`);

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

describe("readAssistantConfig", () => {
  it("is disabled and invisible without any key", () => {
    const config = readAssistantConfig({});
    expect(config).toMatchObject({ enabled: false, poseEnabled: false, limits: DEFAULT_ASSISTANT_LIMITS, regionRestriction: true, ownKeyEnabled: false });
    expect(availabilityOf(config)).toEqual({ enabled: false, pose: false, providers: [], ownKey: false });
  });

  it("keeps only the default-chain models whose provider has a key, in order", () => {
    const config = readAssistantConfig({ GEMINI_API_KEY: "g-key", GROQ_API_KEY: "q-key" });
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
    const config = readAssistantConfig({ GROQ_API_KEY: "q-key" });
    expect(config.enabled).toBe(true);
    expect(config.poseEnabled).toBe(false);
    expect(availabilityOf(config)).toEqual({ enabled: true, pose: false, providers: ["Groq"], ownKey: true });
  });

  it("keeps the chains' Gemini models for users' own keys, also without a site Gemini key", () => {
    const config = readAssistantConfig({ GROQ_API_KEY: "q-key", AI_VISION_MODELS: "gemini:eyes,gemini:eyes,openrouter:x" });
    expect(config.geminiModels).toEqual({
      supervisor: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      guide: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"],
      vision: ["eyes"],
    });
    expect(config.geminiBaseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai/");
    expect(config.ownKeyEnabled).toBe(true);
    const noGemini = readAssistantConfig({ GROQ_API_KEY: "q", AI_SUPERVISOR_MODELS: "groq:a", AI_GUIDE_MODELS: "groq:a" });
    expect(noGemini.ownKeyEnabled).toBe(false);
    // A local mock may stand in for Gemini; other plain-http hosts are ignored.
    expect(readAssistantConfig({ AI_GEMINI_BASE_URL: "http://localhost:3015/v1" }).geminiBaseUrl).toBe("http://localhost:3015/v1");
    expect(readAssistantConfig({ AI_GEMINI_BASE_URL: "http://example.com/v1" }).geminiBaseUrl).toMatch(/^https:\/\/generativelanguage/);
  });

  it("accepts a custom provider over https or on localhost only", () => {
    const local = readAssistantConfig({
      AI_CUSTOM_BASE_URL: "http://localhost:3016/v1",
      AI_CUSTOM_API_KEY: "mock",
      AI_SUPERVISOR_MODELS: "custom:router",
      AI_GUIDE_MODELS: "custom:guide",
      AI_VISION_MODELS: "custom:vision",
    });
    expect(ids(local.chains.vision)).toEqual(["custom:vision"]);
    expect(local.chains.guide[0]?.provider).toMatchObject({ baseUrl: "http://localhost:3016/v1", apiKey: "mock", label: "Custom AI provider" });

    const plainHttp = readAssistantConfig({ AI_CUSTOM_BASE_URL: "http://example.com/v1", AI_CUSTOM_API_KEY: "k", AI_SUPERVISOR_MODELS: "custom:m", AI_GUIDE_MODELS: "custom:m" });
    expect(plainHttp.enabled).toBe(false);
    const noKey = readAssistantConfig({ AI_CUSTOM_BASE_URL: "https://llm.example.com/v1", AI_SUPERVISOR_MODELS: "custom:m", AI_GUIDE_MODELS: "custom:m" });
    expect(noKey.enabled).toBe(false);
  });

  it("applies chain overrides (deduplicated), limits and the region switch", () => {
    const config = readAssistantConfig({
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
    expect(() => readAssistantConfig({ AI_USER_DAILY_CHAT_LIMIT: "lots" })).toThrow(/AI_USER_DAILY_CHAT_LIMIT/);
    expect(() => readAssistantConfig({ AI_GLOBAL_DAILY_CHAT_LIMIT: "-1" })).toThrow();
  });
});
