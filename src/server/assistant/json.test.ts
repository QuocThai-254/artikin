import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AiModel } from "./config";
import { InvalidModelOutputError, completeJson, extractJson } from "./json";

describe("extractJson", () => {
  it("parses plain JSON, fenced JSON and JSON wrapped in prose", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a": {"b": [1, 2]}}\n```')).toEqual({ a: { b: [1, 2] } });
    expect(extractJson('Sure! Here it is: {"route":"guide"} Hope that helps.')).toEqual({ route: "guide" });
  });

  it("throws when there is no object", () => {
    expect(() => extractJson("no json here")).toThrow(SyntaxError);
    expect(() => extractJson("{broken")).toThrow(SyntaxError);
  });
});

const MODEL: AiModel = {
  provider: { id: "custom", label: "Custom", baseUrl: "http://localhost:1/v1", apiKey: "k", headers: {} },
  model: "m",
};

function replies(...texts: string[]) {
  return vi.fn(async () => {
    const text = texts.shift() ?? "";
    return Response.json({ choices: [{ message: { content: text } }] });
  }) as unknown as typeof fetch;
}

const Schema = z.object({ route: z.enum(["guide", "other"]) });
const REQUEST = { messages: [{ role: "user" as const, content: "x" }], maxTokens: 50, temperature: 0, timeoutMs: 5000, json: { name: "t", schema: {} } };

describe("completeJson", () => {
  it("validates the extracted object", async () => {
    const result = await completeJson([MODEL], REQUEST, Schema, { fetch: replies('```{"route":"other"}```') });
    expect(result).toEqual({ value: { route: "other" }, provider: "custom", model: "m" });
  });

  it("retries once on invalid output", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetch = replies("not json", '{"route":"guide"}');
    await expect(completeJson([MODEL], REQUEST, Schema, { fetch })).resolves.toMatchObject({ value: { route: "guide" } });
    await expect(completeJson([MODEL], REQUEST, Schema, { fetch: replies('{"route":"nope"}', "{}") })).rejects.toBeInstanceOf(
      InvalidModelOutputError,
    );
  });
});
