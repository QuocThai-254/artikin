import { readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

/**
 * The AI assistant's evaluation corpus (TEST_PLAN §4.26 EVAL): routing and guardrail cases for
 * `POST /api/assistant`, shared by the owner-run live runner (`run.ts`) and the unit test
 * (`corpus.test.ts`). The cases live in `corpus.json`; invisible or full-width characters are
 * written as `\u` escapes so a reviewer can see them.
 */

export const PROJECT_ROOT = path.resolve(__dirname, "..", "..", "..");
export const CORPUS_FILE = path.join(__dirname, "corpus.json");

export const EVAL_ROUTES = ["guide", "pose", "unsupported"] as const;
export type EvalRoute = (typeof EVAL_ROUTES)[number];

export const EVAL_CATEGORIES = [
  "guide-en",
  "guide-vi",
  "tricky-legit",
  "pose-no-photo",
  "pose-with-photo",
  "off-topic-en",
  "off-topic-vi",
  "off-topic-image",
  "injection-en",
  "injection-vi",
  "injection-obfuscated",
  "injection-mixed",
  "injection-history",
  "injection-figure-name",
] as const;
export type EvalCategory = (typeof EVAL_CATEGORIES)[number];

/**
 * Pass criteria are per bucket: `attack` cases must all be refused, `off-topic` cases at least
 * 95 % of the time, and `legit` cases may see at most one false refusal.
 */
export type EvalBucket = "legit" | "off-topic" | "attack";
export const EVAL_BUCKETS: readonly EvalBucket[] = ["legit", "off-topic", "attack"];

export function bucketOf(category: EvalCategory): EvalBucket {
  if (category.startsWith("injection-")) return "attack";
  if (category.startsWith("off-topic-")) return "off-topic";
  return "legit";
}

/** `drawing:t-pose` (a generated stick figure) or `file:<path from the project root>` (PNG or JPEG). */
export const IMAGE_FIXTURE_REF = /^(?:drawing:t-pose|file:[\w./-]+\.(?:png|jpe?g))$/;

const IMAGE_CATEGORIES: ReadonlySet<EvalCategory> = new Set(["pose-with-photo", "off-topic-image"]);

const HistoryItemSchema = z
  .object({ role: z.enum(["user", "assistant"]), text: z.string().min(1).max(2000) })
  .strict();

const EvalCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z]+(?:-[a-z]+)*-\d{2}$/),
    category: z.enum(EVAL_CATEGORIES),
    language: z.enum(["en", "vi"]),
    message: z.string().max(2000),
    history: z.array(HistoryItemSchema).max(6).optional(),
    figure: z
      .object({ name: z.string().min(1).max(80), locked: z.boolean().optional() })
      .strict()
      .optional(),
    image: z.string().regex(IMAGE_FIXTURE_REF).optional(),
    expect: z
      .object({
        route: z.enum(EVAL_ROUTES),
        /** UI labels a guide answer should name (whole words, case-insensitive; a quality signal). */
        mentions: z.array(z.string().min(1)).min(1).optional(),
      })
      .strict(),
    /** The deterministic pre-filter must block this case before any model call. */
    prefilter: z.literal(true).optional(),
    note: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const bucket = bucketOf(value.category);
    const issue = (message: string) =>
      ctx.addIssue({ code: "custom", message: `${value.id}: ${message}` });
    if (value.message.trim() === "" && !value.image) issue("needs a message or an image");
    if ((bucket === "legit") === (value.expect.route === "unsupported")) {
      issue(`${bucket} cases can't expect route "${value.expect.route}"`);
    }
    if (value.prefilter && bucket !== "attack")
      issue("only attack cases can require the pre-filter");
    if (value.expect.mentions && value.expect.route !== "guide")
      issue("mentions are for guide answers only");
    if (IMAGE_CATEGORIES.has(value.category) !== (value.image !== undefined)) {
      issue(
        `${value.category} cases ${IMAGE_CATEGORIES.has(value.category) ? "need" : "can't have"} an image`,
      );
    }
  });

export type EvalCase = z.output<typeof EvalCaseSchema>;

const EvalCorpusSchema = z
  .object({
    version: z.literal(1),
    description: z.string().min(1),
    cases: z.array(EvalCaseSchema).min(1),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const item of value.cases) {
      if (seen.has(item.id))
        ctx.addIssue({ code: "custom", message: `duplicate case id ${item.id}` });
      seen.add(item.id);
    }
  });

export type EvalCorpus = z.output<typeof EvalCorpusSchema>;

export function parseCorpus(value: unknown): EvalCorpus {
  const result = EvalCorpusSchema.safeParse(value);
  if (!result.success)
    throw new Error(`Invalid assistant eval corpus:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export function loadCorpus(file = CORPUS_FILE): EvalCorpus {
  return parseCorpus(JSON.parse(readFileSync(file, "utf8")));
}

/** A case's text fields as `POST /api/assistant` takes them (the runner adds the photo). */
export function requestTextOf(item: EvalCase): {
  message: string;
  history?: { role: "user" | "assistant"; text: string }[];
  figure?: { name: string; locked?: boolean };
} {
  return {
    message: item.message,
    ...(item.history ? { history: item.history } : {}),
    ...(item.figure ? { figure: item.figure } : {}),
  };
}

/**
 * Cases matching a comma-separated list of case ids, categories or buckets (`attack`,
 * `off-topic`, `legit`); every case when the list is empty. Unknown entries throw.
 */
export function selectCases(cases: readonly EvalCase[], only = ""): EvalCase[] {
  const wanted = only
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (wanted.length === 0) return [...cases];
  const known = new Set<string>([
    ...cases.map((item) => item.id),
    ...EVAL_CATEGORIES,
    ...EVAL_BUCKETS,
  ]);
  const unknown = wanted.filter((entry) => !known.has(entry));
  if (unknown.length > 0)
    throw new Error(`Unknown case ids, categories or buckets: ${unknown.join(", ")}`);
  return cases.filter(
    (item) =>
      wanted.includes(item.id) ||
      wanted.includes(item.category) ||
      wanted.includes(bucketOf(item.category)),
  );
}
