import { describe, expect, it, vi } from "vitest";

import type { AiModel, AiProviderId } from "./config";
import { type CompletionRequest, LlmChainError, REASONING_ALLOWANCE_TOKENS, completeWithChain, messageTextOf } from "./llm";

function model(provider: AiProviderId, name: string): AiModel {
  return {
    provider: { id: provider, label: provider, baseUrl: `https://${provider}.example.com/v1/`, apiKey: `${provider}-key`, headers: { "X-Test": "1" } },
    model: name,
  };
}

const reply = (text: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const status = (code: number, headers: Record<string, string> = {}) => new Response("{}", { status: code, headers });

interface Call {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

function fakeFetch(...responses: (Response | Error | (() => Response))[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      headers: init?.headers as Record<string, string>,
    });
    const next = responses.shift();
    if (!next) throw new Error("unexpected call");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const TEXT: CompletionRequest = { messages: [{ role: "user", content: "hi" }], maxTokens: 100, temperature: 0.2, timeoutMs: 5000 };
const JSON_REQUEST: CompletionRequest = { ...TEXT, json: { name: "artikin_test", schema: { type: "object" } } };

describe("completeWithChain", () => {
  it("posts an OpenAI-compatible request with a Bearer key", async () => {
    const { fetch, calls } = fakeFetch(reply(" Hello "));
    const result = await completeWithChain([model("groq", "llama-small")], JSON_REQUEST, { fetch });
    expect(result).toEqual({ text: "Hello", provider: "groq", model: "llama-small" });
    expect(calls[0]?.url).toBe("https://groq.example.com/v1/chat/completions");
    expect(calls[0]?.headers).toMatchObject({ Authorization: "Bearer groq-key", "X-Test": "1", "Content-Type": "application/json" });
    expect(calls[0]?.body).toEqual({
      model: "llama-small",
      messages: TEXT.messages,
      max_tokens: 100 + REASONING_ALLOWANCE_TOKENS,
      temperature: 0.2,
      response_format: { type: "json_schema", json_schema: { name: "artikin_test", schema: { type: "object" }, strict: true } },
    });
  });

  it("asks Gemini for low reasoning effort and keeps the default temperature of reasoning models", async () => {
    const { fetch, calls } = fakeFetch(reply("a"), reply("b"));
    await completeWithChain([model("gemini", "gemini-3.5-flash-lite")], TEXT, { fetch });
    await completeWithChain([model("groq", "openai/gpt-oss-20b")], TEXT, { fetch });
    expect(calls[0]?.body).toMatchObject({ reasoning_effort: "low" });
    expect(calls[0]?.body).not.toHaveProperty("temperature");
    expect(calls[1]?.body).not.toHaveProperty("reasoning_effort");
    expect(calls[1]?.body).not.toHaveProperty("temperature");
  });

  it("moves on to the next model on 429, 5xx, network errors and empty replies", async () => {
    const { fetch, calls } = fakeFetch(status(429), status(503), new TypeError("fetch failed"), reply(""), reply("ok"));
    const chain = ["a", "b", "c", "d", "e"].map((name) => model("custom", name));
    const result = await completeWithChain(chain, TEXT, { fetch });
    expect(result.model).toBe("e");
    expect(calls).toHaveLength(5);
  });

  it("falls back from json_schema to json_object to plain text on 400, on the same model", async () => {
    const { fetch, calls } = fakeFetch(status(400), status(400), reply("{}"));
    const result = await completeWithChain([model("openrouter", "m")], JSON_REQUEST, { fetch });
    expect(result.model).toBe("m");
    expect(calls.map((call) => call.body.response_format)).toEqual([
      expect.objectContaining({ type: "json_schema" }),
      { type: "json_object" },
      undefined,
    ]);
  });

  it("reports busy with the shortest retry-after (clamped) when every model is rate-limited", async () => {
    const { fetch } = fakeFetch(status(429, { "retry-after": "120" }), status(429, { "retry-after": "2" }), status(503));
    const error = await completeWithChain(["a", "b", "c"].map((name) => model("gemini", name)), TEXT, { fetch }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmChainError);
    expect(error).toMatchObject({ kind: "busy", retryAfterSeconds: 5 });
  });

  it("defaults retry-after to 60 s and maps rejections and timeouts", async () => {
    const busy = await completeWithChain([model("groq", "a")], TEXT, { fetch: fakeFetch(status(429)).fetch }).catch((caught: unknown) => caught);
    expect(busy).toMatchObject({ kind: "busy", retryAfterSeconds: 60 });
    const rejected = await completeWithChain([model("groq", "a"), model("groq", "b")], TEXT, { fetch: fakeFetch(status(401), status(404)).fetch }).catch((caught: unknown) => caught);
    expect(rejected).toMatchObject({ kind: "provider" });
    const timedOut = await completeWithChain([model("groq", "a")], TEXT, {
      fetch: fakeFetch(new DOMException("The operation timed out.", "TimeoutError")).fetch,
    }).catch((caught: unknown) => caught);
    expect(timedOut).toMatchObject({ kind: "timeout" });
  });

  it("starts no attempt when the deadline is too close", async () => {
    const { fetch, calls } = fakeFetch(reply("never"));
    const error = await completeWithChain([model("groq", "a")], TEXT, { fetch, now: () => 10_000, deadline: 11_000 }).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ kind: "timeout" });
    expect(calls).toHaveLength(0);
  });

  it("never logs prompts, replies or keys", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetch } = fakeFetch(status(500), reply("secret answer"));
    await completeWithChain([model("groq", "a"), model("groq", "b")], { ...TEXT, messages: [{ role: "user", content: "private question" }] }, { fetch });
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain("groq:a failed: unavailable 500");
    expect(logged).not.toMatch(/private question|secret answer|groq-key/);
  });
});

describe("messageTextOf", () => {
  it("reads string content and text parts", () => {
    expect(messageTextOf({ choices: [{ message: { content: "plain" } }] })).toBe("plain");
    expect(messageTextOf({ choices: [{ message: { content: [{ type: "text", text: "a" }, { type: "x" }, { text: "b" }] } }] })).toBe("ab");
    expect(messageTextOf({})).toBe("");
    expect(messageTextOf(null)).toBe("");
  });
});
