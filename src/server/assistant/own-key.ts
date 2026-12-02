import "server-only";

import {
  type AssistantKeyCheckResponse,
  OWN_KEY_HEADER,
  OWN_KEY_PATTERN,
} from "@/features/assistant/contract";
import type { Database } from "@/lib/db";

import {
  AssistantNotConfiguredError,
  AssistantOwnKeyError,
  AssistantProviderError,
} from "../errors";
import {
  type AiModel,
  type AiProvider,
  type AiRole,
  AI_ROLES,
  type AssistantConfig,
  GEMINI_PROVIDER_LABEL,
} from "./config";
import { isKeyRejection } from "./llm";
import { consumeKeyCheck } from "./quota";

/**
 * A user's own Gemini key (owner request 2026-11-30; ARCHITECTURE §9.13 "Own key", ADR-071). It
 * arrives only in the `X-Artikin-AI-Key` header of assistant requests and is used for that
 * request's model calls alone: never stored, cached, logged, echoed or returned, also not in error
 * messages. Requests with it run only the Gemini models of the configured chains — never the
 * site's keys — under a separate per-user daily cap, and the guardrails apply unchanged.
 */

const KEY_CHECK_TIMEOUT_MS = 10_000;

/** The key from the request headers: `undefined` when absent or empty; 400 `AI_USER_KEY_INVALID` when malformed. */
export function readOwnKey(headers: Headers): string | undefined {
  const value = headers.get(OWN_KEY_HEADER)?.trim();
  if (!value) return undefined;
  if (!OWN_KEY_PATTERN.test(value)) throw new AssistantOwnKeyError("format");
  return value;
}

/** The Gemini entries of the configured chains, each with the user's key (never the site's). */
export function ownKeyChains(config: AssistantConfig, key: string): Record<AiRole, AiModel[]> {
  const provider: AiProvider = {
    id: "gemini",
    label: GEMINI_PROVIDER_LABEL,
    baseUrl: config.geminiBaseUrl,
    apiKey: key,
    headers: {},
  };
  const chains = {} as Record<AiRole, AiModel[]>;
  for (const role of AI_ROLES)
    chains[role] = config.geminiModels[role].map((model) => ({ provider, model }));
  return chains;
}

export interface KeyCheckDeps {
  db: Database;
  config: AssistantConfig;
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * Asks Gemini to list its models with the key (`GET {base}/models`, no model call, no cost):
 * 200 → valid; 429 → valid but rate-limited now; a refused key → 400 `AI_USER_KEY_INVALID`;
 * anything else → 502. Counted per user and hour first (`KEY_CHECKS_PER_HOUR`), so the endpoint
 * can't be used to test keys in bulk. Refused (503) where own keys aren't set up, such as an E2E
 * build without a local Gemini mock.
 */
export async function checkOwnKey(
  userId: string,
  key: string,
  deps: KeyCheckDeps,
): Promise<AssistantKeyCheckResponse> {
  if (!deps.config.ownKeyEnabled) {
    throw new AssistantNotConfiguredError("Using your own key isn't set up on this site.");
  }
  await consumeKeyCheck(deps.db, userId, new Date((deps.now ?? Date.now)()));
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${deps.config.geminiBaseUrl.replace(/\/+$/, "")}/models`, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    console.warn(
      `[assistant] key check failed: ${error instanceof Error ? error.name : "unknown"}`,
    );
    throw new AssistantProviderError(
      "Your key couldn't be checked right now. Please try again in a minute.",
    );
  }
  if (response.ok || response.status === 429) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: true, limited: response.status === 429 };
  }
  if (await isKeyRejection(response)) throw new AssistantOwnKeyError("rejected");
  await response.body?.cancel().catch(() => undefined);
  console.warn(`[assistant] key check failed: ${response.status}`);
  throw new AssistantProviderError(
    "Your key couldn't be checked right now. Please try again in a minute.",
  );
}
