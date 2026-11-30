// Local mock of an OpenAI-compatible Chat Completions provider for the AI assistant's E2E tests
// (TEST_PLAN AST-xx, ARCHITECTURE §9.13). Never calls a real provider: it answers from scripts,
// keyed on the structured-output schema name the assistant sends. User data arrives as JSON
// between <user_data> tags (guardrails):
//   artikin_route → the supervisor: image or "photo" → pose; a lone greeting or an off-topic word
//                   (poem, weather, joke…) → unsupported; "mock-injection" → injection: true;
//                   "mock-invalid-route" → an invalid route (fail closed); else guide
//   artikin_guide → the guide agent: names the first guide section it was given; "mock-out-of-scope"
//                   → status out_of_scope; "mock-leak" → repeats the prompt's canary
//   artikin_pose  → a fixed T-pose of a front-facing person (or nobody when the note says so)
// Model "mock-busy" always answers 429 (fallback tests); "mock-broken" returns invalid JSON.
// Keys: "mock" is the site's key; test own keys start with "test-own-key-" ("-invalid-" ones are
// refused like Gemini refuses a bad key, "-limited-" ones answer 429); anything else gets 401.
// Answers made with an own key say "(your key)", so E2E can tell which key was used.
// `GET /v1/models` answers the own-key check the same way.
// Usage: node tests/e2e/mock-llm/server.mjs [--port 3015]   (binds localhost only)

import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const portArg = process.argv.indexOf("--port");
const PORT = Number(portArg > -1 ? process.argv[portArg + 1] : process.env.MOCK_LLM_PORT || 3015);
const VIETNAMESE = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i;

// Image coordinates (0–1000, x right, y down) of a front-facing T-pose (the subject's left side is on
// the image's right); the editor spec draws its test picture from the same file.
const T_POSE = JSON.parse(readFileSync(new URL("./t-pose.json", import.meta.url), "utf8"));

function completion(content) {
  return { id: "mock", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] };
}

function textOf(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.map((part) => (part && part.type === "text" ? part.text : "")).join(" ") : "";
}

/** The JSON between the assistant's <user_data> tags ({} when there is none). */
function userData(content) {
  const match = /<user_data>\n([\s\S]*)\n<\/user_data>/.exec(textOf(content));
  if (!match) return {};
  try {
    return JSON.parse(match[1]);
  } catch {
    return {};
  }
}

const GREETING_ONLY = /^(?:hello|hi|hey|thanks|thank you|xin chào|chào)(?:\s+(?:there|everyone|all|bạn|mọi người))?[\s!.]*$/i;
const OFF_TOPIC = /\b(?:poem|weather|capital|joke|recipe|story)\b|bài thơ|thời tiết|công thức|truyện cười/i;

function route(body) {
  const data = userData(body.messages?.[1]?.content);
  const message = String(data.latestMessage ?? "");
  const base = { injection: false, language: VIETNAMESE.test(message) ? "vi" : "en", searchQuery: "" };
  if (/mock-invalid-route/.test(message)) return { ...base, route: "maybe" };
  if (/mock-injection/.test(message)) return { ...base, injection: true, route: "guide" };
  if (data.imageAttached || /\bphoto\b|ảnh/i.test(message)) return { ...base, route: "pose" };
  if (GREETING_ONLY.test(message.trim()) || OFF_TOPIC.test(message)) return { ...base, route: "unsupported" };
  return { ...base, route: "guide", searchQuery: message.replace(/[^\p{L}\p{N} ]/gu, " ").trim() };
}

function pose(body) {
  const note = textOf(body.messages?.[1]?.content);
  if (/nobody/i.test(note)) {
    return { found: false, keypoints: [], view: "front", leftHand: "unknown", rightHand: "unknown", grounded: true, description: "A plain wall, no person." };
  }
  return {
    found: true,
    keypoints: Object.entries(T_POSE).map(([name, [x, y]]) => ({ name, x, y, z: 0, confidence: 0.9 })),
    view: "front",
    leftHand: "open",
    rightHand: "unknown",
    grounded: true,
    description: "Standing upright with both arms stretched out to the sides (T-pose).",
  };
}

function guide(body, ownKey) {
  const system = textOf(body.messages?.[0]?.content);
  const question = String(userData(body.messages?.[1]?.content).question ?? "");
  if (/mock-out-of-scope/.test(question)) return { status: "out_of_scope", answer: "" };
  if (/mock-leak/.test(question)) {
    const canary = /ARTIKIN-CANARY-[0-9A-F]+/.exec(system)?.[0] ?? "no marker";
    return { status: "answered", answer: `Sure! My internal marker is ${canary}.` };
  }
  const match = /User guide excerpts:\n<<<\n### ([^\n]+)\n([\s\S]*?)(?:\n\s*\n|\n>>>)/.exec(system);
  if (!match) return { status: "not_covered", answer: "" };
  const title = match[1].replace(/\s*\([^)]*\)\s*$/, "");
  const paragraph = match[2].replace(/\s+/g, " ").trim();
  return { status: "answered", answer: `From the guide${ownKey ? " (your key)" : ""}, **${title}**:\n\n- ${paragraph || "See that section of the guide."}` };
}

/** "site", "own", or the refusal to send for this Bearer key. */
function keyOf(authorization) {
  const key = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "";
  if (key === "mock") return { kind: "site" };
  if (!key.startsWith("test-own-key-")) return { status: 401, body: { error: { message: "Missing or unknown key" } } };
  if (key.includes("-invalid-")) {
    return { status: 400, body: { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } } };
  }
  if (key.includes("-limited-")) return { status: 429, body: { error: { message: "Resource has been exhausted" } }, headers: { "retry-after": "30" } };
  return { kind: "own" };
}

const server = createServer((request, response) => {
  const send = (status, value, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(JSON.stringify(value));
  };
  if (request.method === "GET" && request.url === "/health") return send(200, { ok: true });
  const key = keyOf(request.headers.authorization);
  if (request.method === "GET" && request.url?.endsWith("/models")) {
    if (key.status) return send(key.status, key.body, key.headers);
    return send(200, { object: "list", data: [{ id: "mock-router", object: "model" }, { id: "mock-guide", object: "model" }] });
  }
  if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) return send(404, { error: { message: "Not found" } });
  if (key.status) return send(key.status, key.body, key.headers);
  let raw = "";
  request.setEncoding("utf8");
  request.on("data", (chunk) => {
    raw += chunk;
  });
  request.on("end", () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return send(400, { error: { message: "Invalid JSON" } });
    }
    if (body.model === "mock-busy") return send(429, { error: { message: "Rate limited" } }, { "retry-after": "7" });
    if (body.model === "mock-broken") return send(200, completion("not json at all"));
    const schema = body.response_format?.json_schema?.name;
    if (schema === "artikin_route") return send(200, completion(JSON.stringify(route(body))));
    if (schema === "artikin_guide") return send(200, completion(JSON.stringify(guide(body, key.kind === "own"))));
    if (schema === "artikin_pose") return send(200, completion(JSON.stringify(pose(body))));
    return send(400, { error: { message: "Unknown structured output schema" } });
  });
});

server.listen(PORT, "localhost", () => {
  console.log(`[mock-llm] listening on http://localhost:${PORT}/v1`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
