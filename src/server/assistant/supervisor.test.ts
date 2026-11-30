import { describe, expect, it, vi } from "vitest";

import type { AiModel } from "./config";
import { guessLanguage, heuristicDecision, runSupervisor } from "./supervisor";

const CHAIN: AiModel[] = [
  { provider: { id: "custom", label: "Custom", baseUrl: "http://localhost:1/v1", apiKey: "k", headers: {} }, model: "router" },
];

function answering(content: string | Error) {
  const bodies: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    if (content instanceof Error) throw content;
    return Response.json({ choices: [{ message: { content } }] });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, bodies };
}

const INPUT = { message: "how do I orbit?", hasImage: false, history: [], photoReading: true };

describe("runSupervisor", () => {
  it("returns the model's route with an English search query", async () => {
    const { fetch, bodies } = answering(JSON.stringify({ route: "guide", language: "vi", searchQuery: " orbit camera rotate ", reply: "" }));
    await expect(runSupervisor(CHAIN, INPUT, { fetch })).resolves.toEqual({
      route: "guide",
      language: "vi",
      searchQuery: "orbit camera rotate",
      reply: "",
      source: "model",
    });
    const body = bodies[0] as { response_format: { json_schema: { name: string } }; messages: { content: string }[] };
    expect(body.response_format.json_schema.name).toBe("artikin_route");
    expect(JSON.parse(String(body.messages[1]?.content))).toEqual({ history: [], message: "how do I orbit?", imageAttached: false });
  });

  it("sends only the last turns and never the image", async () => {
    const { fetch, bodies } = answering('{"route":"pose","language":"en","searchQuery":"","reply":""}');
    const history = Array.from({ length: 6 }, (_, index) => ({ role: index % 2 ? ("assistant" as const) : ("user" as const), text: `turn ${index}` }));
    await runSupervisor(CHAIN, { ...INPUT, hasImage: true, history }, { fetch });
    const payload = JSON.parse(String((bodies[0] as { messages: { content: string }[] }).messages[1]?.content)) as { history: unknown[] };
    expect(payload.history).toHaveLength(4);
    expect(JSON.stringify(bodies[0])).not.toContain("data:image");
  });

  it("replaces an invalid language tag and trims long fields", async () => {
    const { fetch } = answering(JSON.stringify({ route: "other", language: "Vietnamese!", searchQuery: "", reply: "x".repeat(2000) }));
    const decision = await runSupervisor(CHAIN, { ...INPUT, message: "chào bạn" }, { fetch });
    expect(decision).toMatchObject({ route: "other", language: "vi", source: "model" });
    expect(decision.reply).toHaveLength(800);
  });

  it("falls back to heuristics when the model fails or answers nonsense", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(runSupervisor(CHAIN, { ...INPUT, hasImage: true }, answering(new TypeError("offline")))).resolves.toMatchObject({
      route: "pose",
      source: "heuristic",
    });
    await expect(runSupervisor(CHAIN, { ...INPUT, message: "phím tắt là gì" }, answering('{"route":"weather"}'))).resolves.toEqual({
      route: "guide",
      language: "vi",
      searchQuery: "",
      reply: "",
      source: "heuristic",
    });
  });
});

describe("heuristics", () => {
  it("guesses the language from Vietnamese letters", () => {
    expect(guessLanguage("Làm sao để xoay camera?")).toBe("vi");
    expect(guessLanguage("lam sao")).toBe("en");
    expect(heuristicDecision({ message: "hi", hasImage: false }).route).toBe("guide");
  });
});
