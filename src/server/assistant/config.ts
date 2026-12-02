import "server-only";

import { z } from "zod";

import type { AssistantAvailability } from "@/features/assistant/contract";

/**
 * AI assistant configuration from environment variables (ARCHITECTURE §9.13, §16.1). Everything is
 * optional: without any provider key the assistant is disabled and invisible. Keys never leave the
 * server and are never logged. E2E builds use local mock providers only (see `E2E_BUILD`).
 */

/**
 * A build made with `NEXT_PUBLIC_E2E=1`. next.config.ts inlines the flag at build time ("0" in every
 * other build), so the runtime environment can't switch it off. Such a build calls only providers at
 * plain `http://` on this machine (the E2E mock): a test server that loads the owner's real key from
 * `.env.local` never reaches a real AI provider (AGENTS.md rule 2) and, without a mock, answers
 * `503 AI_NOT_CONFIGURED`.
 */
const E2E_BUILD = process.env.NEXT_PUBLIC_E2E === "1";

export const AI_PROVIDER_IDS = ["gemini", "openrouter", "groq", "custom"] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export const AI_ROLES = ["supervisor", "guide", "vision"] as const;
export type AiRole = (typeof AI_ROLES)[number];

export interface AiProvider {
  id: AiProviderId;
  label: string;
  /** OpenAI-compatible base URL; requests go to `${baseUrl}/chat/completions`. */
  baseUrl: string;
  apiKey: string;
  headers: Readonly<Record<string, string>>;
}

export interface AiModel {
  provider: AiProvider;
  model: string;
}

export interface AssistantLimits {
  user: { chat: number; pose: number };
  global: { chat: number; pose: number };
  /** Per user and UTC day for requests with the user's own key (protects the site's functions). */
  ownKey: { chat: number; pose: number };
}

export interface AssistantConfig {
  /** The supervisor and guide chains each have at least one model with a key. */
  enabled: boolean;
  /** …and the vision chain too. */
  poseEnabled: boolean;
  chains: Readonly<Record<AiRole, readonly AiModel[]>>;
  limits: AssistantLimits;
  /** Refuse requests from the EEA, Switzerland and the UK (free-tier terms). */
  regionRestriction: boolean;
  /**
   * The Gemini models of each role's configured chain, in order, whether or not the site has a Gemini
   * key (none in an E2E build without a local Gemini mock).
   */
  geminiModels: Readonly<Record<AiRole, readonly string[]>>;
  /** Gemini's OpenAI-compatible base URL (`AI_GEMINI_BASE_URL` may point it at a local mock). */
  geminiBaseUrl: string;
  /** Users may bring their own Gemini key: enabled, and Gemini models for the supervisor and guide. */
  ownKeyEnabled: boolean;
}

const PROVIDERS: Readonly<Record<AiProviderId, { label: string; baseUrl: string }>> = {
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  custom: { label: "Custom AI provider", baseUrl: "" },
};

export const GEMINI_PROVIDER_LABEL = PROVIDERS.gemini.label;

const TEXT_CHAIN =
  "gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite,openrouter:google/gemma-4-26b-a4b-it:free,groq:openai/gpt-oss-20b";

/** Default model chains, tried in order (only providers with a key are kept). */
export const DEFAULT_MODEL_CHAINS: Readonly<Record<AiRole, string>> = {
  supervisor: TEXT_CHAIN,
  guide: TEXT_CHAIN,
  vision:
    "gemini:gemini-3.8-flash,gemini:gemini-3.6-flash,gemini:gemini-3.5-flash-lite,openrouter:google/gemma-4-31b-it:free",
};

export const DEFAULT_ASSISTANT_LIMITS: AssistantLimits = {
  user: { chat: 40, pose: 10 },
  global: { chat: 400, pose: 40 },
  ownKey: { chat: 200, pose: 50 },
};

const optionalText = z.preprocess(
  (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined),
  z.string().optional(),
);

const limit = (fallback: number) =>
  z.preprocess(
    (value) => (value === "" || value === undefined ? undefined : value),
    z.coerce.number().int().min(0).max(1_000_000).default(fallback),
  );

const AssistantEnvSchema = z.object({
  GEMINI_API_KEY: optionalText,
  OPENROUTER_API_KEY: optionalText,
  GROQ_API_KEY: optionalText,
  AI_CUSTOM_BASE_URL: optionalText,
  AI_CUSTOM_API_KEY: optionalText,
  AI_SUPERVISOR_MODELS: optionalText,
  AI_GUIDE_MODELS: optionalText,
  AI_VISION_MODELS: optionalText,
  AI_USER_DAILY_CHAT_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.user.chat),
  AI_USER_DAILY_POSE_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.user.pose),
  AI_GLOBAL_DAILY_CHAT_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.global.chat),
  AI_GLOBAL_DAILY_POSE_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.global.pose),
  AI_USER_KEY_DAILY_CHAT_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.ownKey.chat),
  AI_USER_KEY_DAILY_POSE_LIMIT: limit(DEFAULT_ASSISTANT_LIMITS.ownKey.pose),
  AI_GEMINI_BASE_URL: optionalText,
  AI_REGION_RESTRICTION: optionalText,
  BETTER_AUTH_URL: optionalText,
});

/** Plain `http://` on this machine: a local mock provider in tests. */
function isLocalMockUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

/** `https://…` or a local mock; in an E2E build a local mock only. */
function isAllowedBaseUrl(value: string, e2eBuild = false): boolean {
  if (isLocalMockUrl(value)) return true;
  if (e2eBuild) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Parses a comma-separated `provider:model` chain. Only the first colon separates the provider
 * (model ids such as `google/gemma-4-26b-a4b-it:free` contain colons). Unknown providers and
 * empty entries are skipped and reported in `skipped`.
 */
export function parseModelChain(value: string): { entries: { provider: AiProviderId; model: string }[]; skipped: string[] } {
  const entries: { provider: AiProviderId; model: string }[] = [];
  const skipped: string[] = [];
  for (const raw of value.split(",")) {
    const item = raw.trim();
    if (!item) continue;
    const colon = item.indexOf(":");
    const provider = colon > 0 ? item.slice(0, colon).trim().toLowerCase() : "";
    const model = colon > 0 ? item.slice(colon + 1).trim() : "";
    if (!model || !(AI_PROVIDER_IDS as readonly string[]).includes(provider)) {
      skipped.push(item);
      continue;
    }
    entries.push({ provider: provider as AiProviderId, model });
  }
  return { entries, skipped };
}

export interface AssistantBuildOptions {
  /** Read the environment as an E2E build does (default: this build's inlined flag). */
  e2eBuild?: boolean;
}

/** Reads the assistant configuration from an environment (pure; `getAssistantConfig` memoizes). */
export function readAssistantConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  { e2eBuild = E2E_BUILD }: AssistantBuildOptions = {},
): AssistantConfig {
  const parsed = AssistantEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid assistant environment: ${z.prettifyError(parsed.error)}`);
  }
  const vars = parsed.data;
  const geminiBaseUrl =
    vars.AI_GEMINI_BASE_URL && isAllowedBaseUrl(vars.AI_GEMINI_BASE_URL, e2eBuild) ? vars.AI_GEMINI_BASE_URL : PROVIDERS.gemini.baseUrl;
  // Only false in an E2E build without a local Gemini mock: then neither the site's key nor a
  // user's own key may reach Gemini.
  const geminiReachable = isAllowedBaseUrl(geminiBaseUrl, e2eBuild);
  const providers = new Map<AiProviderId, AiProvider>();
  const add = (id: AiProviderId, apiKey: string | undefined, baseUrl = PROVIDERS[id].baseUrl, headers: Record<string, string> = {}) => {
    if (apiKey && baseUrl && isAllowedBaseUrl(baseUrl, e2eBuild)) {
      providers.set(id, { id, label: PROVIDERS[id].label, baseUrl, apiKey, headers });
    }
  };
  add("gemini", vars.GEMINI_API_KEY, geminiBaseUrl);
  add("openrouter", vars.OPENROUTER_API_KEY, undefined, {
    // Optional attribution headers (OpenRouter's app rankings).
    "X-Title": "Artikin",
    ...(vars.BETTER_AUTH_URL && isAllowedBaseUrl(vars.BETTER_AUTH_URL) ? { "HTTP-Referer": vars.BETTER_AUTH_URL } : {}),
  });
  add("groq", vars.GROQ_API_KEY);
  add("custom", vars.AI_CUSTOM_API_KEY, vars.AI_CUSTOM_BASE_URL);

  const overrides: Record<AiRole, string | undefined> = {
    supervisor: vars.AI_SUPERVISOR_MODELS,
    guide: vars.AI_GUIDE_MODELS,
    vision: vars.AI_VISION_MODELS,
  };
  const chains = {} as Record<AiRole, AiModel[]>;
  const geminiModels = {} as Record<AiRole, string[]>;
  for (const role of AI_ROLES) {
    const { entries } = parseModelChain(overrides[role] ?? DEFAULT_MODEL_CHAINS[role]);
    const seen = new Set<string>();
    chains[role] = [];
    geminiModels[role] = [];
    for (const entry of entries) {
      const provider = providers.get(entry.provider);
      const key = `${entry.provider}:${entry.model}`;
      if (entry.provider === "gemini" && geminiReachable && !geminiModels[role].includes(entry.model)) {
        geminiModels[role].push(entry.model);
      }
      if (!provider || seen.has(key)) continue;
      seen.add(key);
      chains[role].push({ provider, model: entry.model });
    }
  }

  const enabled = chains.supervisor.length > 0 && chains.guide.length > 0;
  return {
    enabled,
    poseEnabled: enabled && chains.vision.length > 0,
    chains,
    limits: {
      user: { chat: vars.AI_USER_DAILY_CHAT_LIMIT, pose: vars.AI_USER_DAILY_POSE_LIMIT },
      global: { chat: vars.AI_GLOBAL_DAILY_CHAT_LIMIT, pose: vars.AI_GLOBAL_DAILY_POSE_LIMIT },
      ownKey: { chat: vars.AI_USER_KEY_DAILY_CHAT_LIMIT, pose: vars.AI_USER_KEY_DAILY_POSE_LIMIT },
    },
    regionRestriction: (vars.AI_REGION_RESTRICTION ?? "on").toLowerCase() !== "off",
    geminiModels,
    geminiBaseUrl,
    ownKeyEnabled: enabled && geminiModels.supervisor.length > 0 && geminiModels.guide.length > 0,
  };
}

let cached: AssistantConfig | undefined;

export function getAssistantConfig(): AssistantConfig {
  cached ??= readAssistantConfig();
  return cached;
}

/** Test helper: forget the memoized configuration. */
export function resetAssistantConfigForTests(): void {
  cached = undefined;
}

/** What the editor pages pass to the UI: no keys, only whether and with whom it works. */
export function availabilityOf(config: AssistantConfig): AssistantAvailability {
  if (!config.enabled) return { enabled: false, pose: false, providers: [], ownKey: false };
  const labels: string[] = [];
  for (const role of AI_ROLES) {
    for (const { provider } of config.chains[role]) {
      if (!labels.includes(provider.label)) labels.push(provider.label);
    }
  }
  return { enabled: true, pose: config.poseEnabled, providers: labels, ownKey: config.ownKeyEnabled };
}

export function getAssistantAvailability(): AssistantAvailability {
  try {
    return availabilityOf(getAssistantConfig());
  } catch (error) {
    console.error(`[assistant] Configuration error: ${error instanceof Error ? error.name : "unknown"}`);
    return { enabled: false, pose: false, providers: [], ownKey: false };
  }
}
