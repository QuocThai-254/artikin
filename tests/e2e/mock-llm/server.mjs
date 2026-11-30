// Local mock of an OpenAI-compatible Chat Completions provider for the AI assistant's E2E tests
// (TEST_PLAN AST-xx, ARCHITECTURE §9.13). Never calls a real provider: it answers from scripts,
// keyed on the structured-output schema name the assistant sends:
//   artikin_route → the supervisor's route (image → pose, "hello" → other, "photo" → pose, else guide)
//   artikin_pose  → a fixed T-pose of a front-facing person (or nobody when the note says so)
//   (no schema)   → the guide agent: names the first guide section it was given
// Model "mock-busy" always answers 429 (fallback tests); "mock-broken" returns invalid JSON.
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

function route(body) {
  let payload = { message: "", imageAttached: false };
  try {
    payload = JSON.parse(textOf(body.messages?.[1]?.content));
  } catch {
    // keep the defaults
  }
  const message = String(payload.message ?? "");
  const language = VIETNAMESE.test(message) ? "vi" : "en";
  if (payload.imageAttached) return { route: "pose", language, searchQuery: "", reply: "" };
  if (/\bphoto\b|ảnh/i.test(message)) {
    return { route: "pose", language, searchQuery: "", reply: "Attach a photo of a person and I'll read the pose from it." };
  }
  if (/^(hello|hi|xin chào|chào)\b/i.test(message.trim())) {
    return { route: "other", language, searchQuery: "", reply: "Hi! I can explain Artikin or turn a photo into a pose." };
  }
  return { route: "guide", language, searchQuery: message.replace(/[^\p{L}\p{N} ]/gu, " ").trim(), reply: "" };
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

function guide(body) {
  const system = textOf(body.messages?.[0]?.content);
  const match = /User guide excerpts:\n<<<\n### ([^\n]+)\n([\s\S]*?)(?:\n\s*\n|\n>>>)/.exec(system);
  if (!match) return "The user guide doesn't cover that. Try asking about posing, the camera, lights or presets.";
  const title = match[1].replace(/\s*\([^)]*\)\s*$/, "");
  const paragraph = match[2].replace(/\s+/g, " ").trim();
  return `From the guide, **${title}**:\n\n- ${paragraph || "See that section of the guide."}`;
}

const server = createServer((request, response) => {
  const send = (status, value, headers = {}) => {
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(JSON.stringify(value));
  };
  if (request.method === "GET" && request.url === "/health") return send(200, { ok: true });
  if (request.method !== "POST" || !request.url?.endsWith("/chat/completions")) return send(404, { error: { message: "Not found" } });
  if (!/^Bearer \S+/.test(request.headers.authorization ?? "")) return send(401, { error: { message: "Missing key" } });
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
    if (schema === "artikin_pose") return send(200, completion(JSON.stringify(pose(body))));
    return send(200, completion(guide(body)));
  });
});

server.listen(PORT, "localhost", () => {
  console.log(`[mock-llm] listening on http://localhost:${PORT}/v1`);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
