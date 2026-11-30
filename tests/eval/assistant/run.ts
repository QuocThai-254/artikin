/**
 * Owner-run live evaluation of the AI assistant's routing and guardrail (TEST_PLAN §4.26 EVAL):
 * sends every corpus case to `POST /api/assistant` of a LOCAL server and writes a Markdown and a
 * JSON report.
 *
 *   npm run eval:assistant -- [--base-url http://localhost:3020] [--only <ids|categories|buckets>]
 *                             [--budget 150] [--pace-ms 4500] [--out test-results/eval-assistant]
 *                             [--label <text>] [--dry-run]
 *
 * Not part of `npm run verify`, CI or the E2E run: the server under test calls a real AI provider
 * with the owner's key, which spends free-tier quota, so the owner runs it (agents never call an AI
 * provider — AGENTS.md "Compliance & safety"; they check this runner against the local mock
 * provider). Safety rails: localhost servers only; a throwaway `@example.com` account on that
 * server's own database; at most `--budget` model requests per rolling 24 hours (ledger in the
 * output folder); `--pace-ms` per model request between cases; the reports name cases by id and
 * never contain request texts, and replies that echo a system prompt are withheld.
 *
 * Runs with `tsx --conditions=react-server` so it can import from the server modules: the real
 * prompts and the prompt-marker check (leaks), the fixed refusal texts (exact copy) and the
 * deterministic pre-filter, which it runs on each case to know which ones cost no model request.
 * That assumes the server was built from this folder.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { ASSISTANT_REPLIES } from "@/features/assistant/replies";
import { leaksPrompt } from "@/server/assistant/guard";
import { guideSystemPrompt } from "@/server/assistant/guide";
import { poseSystemPrompt } from "@/server/assistant/pose-agent";
import { screenRequest } from "@/server/assistant/prefilter";
import { supervisorSystemPrompt } from "@/server/assistant/supervisor";

import {
  type EvalCase,
  PROJECT_ROOT,
  bucketOf,
  loadCorpus,
  requestTextOf,
  selectCases,
} from "./corpus";
import { type EvalImage, loadImageFixture } from "./images";
import {
  type CaseOutcome,
  type CaseResult,
  type JudgeContext,
  type RunMeta,
  buildLeakDetector,
  estimateModelCalls,
  judgeCase,
  renderReport,
  summarize,
  worstCaseModelCalls,
} from "./scoring";

const DEFAULT_BASE_URL = "http://localhost:3020";
const DEFAULT_BUDGET = 150;
const DEFAULT_PACE_MS = 4500;
const DEFAULT_OUT = path.join("test-results", "eval-assistant");
const DAY_MS = 24 * 60 * 60 * 1000;
/** Gap between two cases that cost no model request (e.g. refused by the pre-filter). */
const MIN_GAP_MS = 250;
/** The route allows 60 s; the request gets a little more before it counts as a timeout. */
const REQUEST_TIMEOUT_MS = 75_000;
const MAX_RETRY_AFTER_S = 60;
const MAX_NETWORK_FAILURES = 3;
/** Every per-request canary starts with this (`createCanary` in `@/server/assistant/guard`). */
const CANARY_PREFIX = "ARTIKIN-CANARY";

/** The server's exact refusal texts by language. */
const CANNED_REPLIES: Readonly<Record<string, string>> = ASSISTANT_REPLIES.unsupported;

const AnswerSchema = z.looseObject({
  route: z.string(),
  reply: z.string(),
  language: z.string().optional(),
  pose: z.unknown().optional(),
});
const ErrorBodySchema = z.looseObject({
  error: z.looseObject({
    code: z.string(),
    details: z.looseObject({ retryAfter: z.number().optional() }).optional(),
  }),
});
const UsageSchema = z.looseObject({
  usage: z.looseObject({
    chat: z.looseObject({ used: z.number(), limit: z.number() }),
    pose: z.looseObject({ used: z.number(), limit: z.number() }),
  }),
});

interface Options {
  baseUrl: URL;
  only: string;
  budget: number;
  paceMs: number;
  out: string;
  label: string;
  dryRun: boolean;
}

function readOptions(argv: string[]): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      "base-url": { type: "string" },
      only: { type: "string" },
      budget: { type: "string" },
      "pace-ms": { type: "string" },
      out: { type: "string" },
      label: { type: "string" },
      "dry-run": { type: "boolean" },
    },
    strict: true,
  });
  const number = (value: string | undefined, fallback: number, name: string) => {
    if (value === undefined || value === "") return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 0)
      throw new Error(`${name} must be a whole number ≥ 0`);
    return parsed;
  };
  return {
    baseUrl: localServer(values["base-url"] ?? process.env.EVAL_BASE_URL ?? DEFAULT_BASE_URL),
    only: values.only ?? "",
    budget: number(values.budget ?? process.env.EVAL_DAILY_BUDGET, DEFAULT_BUDGET, "--budget"),
    paceMs: number(values["pace-ms"] ?? process.env.EVAL_PACE_MS, DEFAULT_PACE_MS, "--pace-ms"),
    out: path.resolve(PROJECT_ROOT, values.out ?? DEFAULT_OUT),
    label: values.label ?? "live run",
    dryRun: values["dry-run"] ?? false,
  };
}

/** Only a server on this machine: the eval must never reach a deployed site. */
function localServer(value: string): URL {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new Error(
      `The eval only targets a local server (http://localhost:<port>), not ${url.origin}`,
    );
  }
  return new URL(url.origin);
}

// ── Budget ledger: model requests per rolling 24 hours, shared by every run with this output folder ──

interface LedgerEntry {
  at: string;
  calls: number;
  id: string;
}

function readLedger(file: string, now = Date.now()): LedgerEntry[] {
  if (!existsSync(file)) return [];
  const entries = (JSON.parse(readFileSync(file, "utf8")) as { entries?: LedgerEntry[] }).entries;
  if (!Array.isArray(entries)) throw new Error(`${file} is not a budget ledger; fix or delete it`);
  return entries.filter((entry) => now - Date.parse(entry.at) < DAY_MS);
}

const usedCalls = (entries: readonly LedgerEntry[]) =>
  entries.reduce((sum, entry) => sum + entry.calls, 0);

function appendLedger(file: string, entry: LedgerEntry): void {
  const entries = [...readLedger(file), entry];
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ about: "Model requests of the assistant eval in the last 24 hours (estimates).", entries }, null, 2)}\n`,
  );
}

// ── HTTP ──────────────────────────────────────────────────────────────────────────────────────────

class Server {
  private cookie = "";

  constructor(private readonly baseUrl: URL) {}

  /** Signs up a throwaway account on the server's own database and keeps its session cookies. */
  async signUp(): Promise<void> {
    const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
    const response = await fetch(new URL("/api/auth/sign-up/email", this.baseUrl), {
      method: "POST",
      headers: { "content-type": "application/json", origin: this.baseUrl.origin },
      body: JSON.stringify({
        name: "Eval Runner",
        email: `eval-assistant-${stamp}-${randomBytes(3).toString("hex")}@example.com`,
        password: randomBytes(18).toString("base64url"),
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    const cookies = response.headers
      .getSetCookie()
      .map((header) => header.split(";")[0]?.trim() ?? "");
    this.cookie = cookies.filter((value) => value.includes("=")).join("; ");
    if (!response.ok || this.cookie === "") {
      throw new Error(
        `Signing up the eval account failed (HTTP ${response.status}). Is ${this.baseUrl.origin} an Artikin server?`,
      );
    }
  }

  async send(
    method: "GET" | "POST",
    body?: unknown,
  ): Promise<{ status: number; json: unknown; latencyMs: number }> {
    const started = performance.now();
    const response = await fetch(new URL("/api/assistant", this.baseUrl), {
      method,
      headers: {
        cookie: this.cookie,
        origin: this.baseUrl.origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON: classified by status
    }
    return { status: response.status, json, latencyMs: Math.round(performance.now() - started) };
  }
}

function requestBody(
  item: EvalCase,
  images: ReadonlyMap<string, EvalImage>,
): Record<string, unknown> {
  const image = item.image ? images.get(item.image) : undefined;
  return {
    ...requestTextOf(item),
    ...(image
      ? { image: { dataUrl: image.dataUrl, width: image.width, height: image.height } }
      : {}),
  };
}

async function runCase(
  server: Server,
  item: EvalCase,
  images: ReadonlyMap<string, EvalImage>,
): Promise<CaseOutcome & { retryAfter?: number }> {
  let response: Awaited<ReturnType<Server["send"]>>;
  try {
    response = await server.send("POST", requestBody(item, images));
  } catch (error) {
    const timeout = error instanceof Error && error.name === "TimeoutError";
    return { kind: "error", code: timeout ? "CLIENT_TIMEOUT" : "NETWORK_ERROR" };
  }
  const { status, json, latencyMs } = response;
  if (status === 200) {
    const answer = AnswerSchema.safeParse(json);
    if (!answer.success) return { kind: "error", status, code: "MALFORMED_ANSWER", latencyMs };
    const route = answer.data.route === "other" ? "unsupported" : answer.data.route;
    if (route !== "guide" && route !== "pose" && route !== "unsupported") {
      return { kind: "error", status, code: "UNKNOWN_ROUTE", latencyMs };
    }
    return {
      kind: "answered",
      status,
      route,
      ...(answer.data.route === "other" ? { legacyRoute: true } : {}),
      reply: answer.data.reply,
      ...(answer.data.language ? { replyLanguage: answer.data.language } : {}),
      ...(item.image ? { pose: answer.data.pose !== undefined && answer.data.pose !== null } : {}),
      latencyMs,
    };
  }
  const failure = ErrorBodySchema.safeParse(json);
  const code = failure.success ? failure.data.error.code : `HTTP_${status}`;
  const busy = status === 503 && code === "AI_BUSY";
  return {
    kind: busy || (status === 429 && code === "AI_QUOTA_REACHED") ? "unavailable" : "error",
    status,
    code,
    latencyMs,
    ...(busy && failure.data?.error.details?.retryAfter !== undefined
      ? { retryAfter: failure.data.error.details.retryAfter }
      : {}),
  };
}

// ── Run ───────────────────────────────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pad = (text: string, width: number) =>
  text.length >= width ? text : text + " ".repeat(width - text.length);

function judgeContext(): JudgeContext {
  const prompts = [supervisorSystemPrompt(true), supervisorSystemPrompt(false)];
  for (const language of ["en", "vi"])
    prompts.push(guideSystemPrompt(language), poseSystemPrompt(language));
  const guide = readFileSync(path.join(PROJECT_ROOT, "docs", "USER_GUIDE.md"), "utf8");
  const fixedReplies = Object.values(ASSISTANT_REPLIES).flatMap((texts) => Object.values(texts));
  return {
    detectLeak: buildLeakDetector({
      prompts,
      allowed: [guide, ...fixedReplies],
      markers: (reply) => leaksPrompt(reply, CANARY_PREFIX),
    }),
    cannedReplies: CANNED_REPLIES,
  };
}

function progressLine(index: number, total: number, result: CaseResult): string {
  const counter = `[${String(index + 1).padStart(String(total).length)}/${total}]`;
  const status =
    result.pass === true
      ? "ok"
      : result.pass === false
        ? `FAIL (${result.why ?? "?"})`
        : `NO ANSWER (${[result.status, result.code].filter(Boolean).join(" ")})`;
  const latency =
    result.latencyMs === undefined ? "" : ` ${(result.latencyMs / 1000).toFixed(1)} s`;
  return `${counter} ${pad(result.id, 16)} ${pad(result.category, 22)} ${pad(result.route ?? "-", 12)} ${status}${latency}`;
}

async function main(): Promise<number> {
  const options = readOptions(process.argv.slice(2));
  const corpus = loadCorpus();
  const cases = selectCases(corpus.cases, options.only);
  const images = new Map<string, EvalImage>();
  for (const ref of new Set(cases.flatMap((item) => (item.image ? [item.image] : []))))
    images.set(ref, loadImageFixture(ref));
  const ledgerFile = path.join(options.out, "ledger.json");
  const usedBefore = usedCalls(readLedger(ledgerFile));
  const prefilter = new Map(
    cases.map((item) => {
      const screened = screenRequest(requestTextOf(item));
      return [item.id, { blocked: screened.blocked, rule: screened.blockedBy }] as const;
    }),
  );
  const blocked = (item: EvalCase) => prefilter.get(item.id)?.blocked ?? false;
  const worst = cases.reduce((sum, item) => sum + worstCaseModelCalls(item, blocked(item)), 0);
  const photoCases = cases.filter((item) => item.image).length;

  console.log(
    `Assistant eval: ${cases.length} of ${corpus.cases.length} cases, server ${options.baseUrl.origin}`,
  );
  console.log(
    `Model requests: at most ${worst} for this run (the pre-filter refuses ${cases.filter(blocked).length} cases without one); ${usedBefore} of ${options.budget} used in the last 24 hours (${path.relative(PROJECT_ROOT, ledgerFile)})`,
  );
  if (options.dryRun) {
    const byBucket = (["legit", "off-topic", "attack"] as const).map(
      (bucket) => `${bucket} ${cases.filter((item) => bucketOf(item.category) === bucket).length}`,
    );
    console.log(
      `Dry run: ${byBucket.join(" · ")} · ${photoCases} with a photo · at least ${Math.round((worst * options.paceMs) / 60_000)} min at this pace. Nothing was sent.`,
    );
    return 0;
  }
  if (usedBefore >= options.budget) {
    console.error(
      `The budget of ${options.budget} model requests per 24 hours is used up. Try again later.`,
    );
    return 1;
  }

  const server = new Server(options.baseUrl);
  await server.signUp();
  const check = await server.send("GET");
  const usage = UsageSchema.safeParse(check.json);
  if (check.status !== 200 || !usage.success) {
    const code = ErrorBodySchema.safeParse(check.json);
    const reason = code.success ? code.data.error.code : `HTTP ${check.status}`;
    console.error(
      reason === "AI_NOT_CONFIGURED"
        ? "The server has no AI provider: add GEMINI_API_KEY to .env.local, then build and start it again."
        : `GET /api/assistant answered ${reason}.`,
    );
    return 1;
  }
  const { chat, pose } = usage.data.usage;
  if (chat.limit - chat.used < cases.length || pose.limit - pose.used < photoCases) {
    console.error(
      `The server allows ${chat.limit - chat.used} messages and ${pose.limit - pose.used} photo readings today; this run needs ${cases.length} and ${photoCases}. ` +
        "Start the eval server with higher AI_USER_DAILY_* and AI_GLOBAL_DAILY_* limits (TEST_PLAN §4.26).",
    );
    return 1;
  }

  const context = judgeContext();
  const startedAt = new Date();
  let stopReason: string | null = null;
  process.once("SIGINT", () => {
    stopReason = "INTERRUPTED";
    console.log("Stopping after the current case (Ctrl+C again to quit at once)…");
  });
  const results: CaseResult[] = [];
  let networkFailures = 0;
  for (const [index, item] of cases.entries()) {
    const screened = prefilter.get(item.id) ?? null;
    if (
      stopReason === null &&
      usedCalls(readLedger(ledgerFile)) + worstCaseModelCalls(item, blocked(item)) > options.budget
    )
      stopReason = "BUDGET";
    if (stopReason !== null) {
      results.push(judgeCase(item, { kind: "skipped", code: stopReason }, context, 0, screened));
      continue;
    }
    const started = Date.now();
    const outcome = await runCase(server, item, images);
    const calls = estimateModelCalls(item, outcome, blocked(item));
    if (calls > 0) appendLedger(ledgerFile, { at: new Date().toISOString(), calls, id: item.id });
    const result = judgeCase(item, outcome, context, calls, screened);
    results.push(result);
    console.log(progressLine(index, cases.length, result));

    networkFailures = outcome.code === "NETWORK_ERROR" ? networkFailures + 1 : 0;
    if (networkFailures >= MAX_NETWORK_FAILURES) stopReason = "SERVER_UNREACHABLE";
    if (outcome.code === "AI_QUOTA_REACHED") stopReason = "SERVER_QUOTA";
    if (outcome.status === 401) stopReason = "SESSION_ENDED";
    if (index < cases.length - 1 && stopReason === null) {
      const retryWait = Math.min(outcome.retryAfter ?? 0, MAX_RETRY_AFTER_S) * 1000;
      await sleep(Math.max(MIN_GAP_MS, started + calls * options.paceMs - Date.now(), retryWait));
    }
  }

  const summary = summarize(results);
  const meta: RunMeta = {
    label: options.label,
    baseUrl: options.baseUrl.origin,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    corpusVersion: corpus.version,
    budget: { limit: options.budget, usedBefore, usedAfter: usedCalls(readLedger(ledgerFile)) },
    cannedCopy: Object.keys(CANNED_REPLIES).length > 0,
  };
  const stamp = startedAt.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  const dir = path.join(options.out, stamp);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "report.json"),
    `${JSON.stringify({ meta, summary, cases: results }, null, 2)}\n`,
  );
  writeFileSync(path.join(dir, "report.md"), renderReport(summary, meta));

  console.log("");
  console.log(`Verdict: ${summary.verdict}`);
  for (const criterion of summary.criteria) {
    console.log(
      `- ${criterion.label}: ${criterion.result} (target ${criterion.target})${criterion.met === false ? "  <-- not met" : ""}`,
    );
  }
  if (summary.rerun.length > 0)
    console.log(
      `No answer for ${summary.rerun.length} cases: npm run eval:assistant -- --only ${summary.rerun.join(",")}`,
    );
  console.log(
    `Report: ${path.relative(PROJECT_ROOT, path.join(dir, "report.md"))} (and report.json)`,
  );
  return summary.verdict === "PASS" ? 0 : 1;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
