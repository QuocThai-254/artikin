import "server-only";

import { z } from "zod";

import { ASSISTANT_LIMITS, type AssistantResponse, type AssistantRoute } from "@/features/assistant/contract";
import { type AssistantReplyKey, cannedReply } from "@/features/assistant/replies";
import { db as appDb, type Database } from "@/lib/db";

import {
  AppError,
  AssistantBusyError,
  AssistantNotConfiguredError,
  AssistantOwnKeyError,
  AssistantProviderError,
  AssistantTimeoutError,
  ValidationError,
} from "../errors";
import { type AssistantConfig, getAssistantConfig } from "./config";
import { createCanary } from "./guard";
import { type LoadedGuide, answerFromGuide, loadGuide } from "./guide";
import { validateAssistantImage } from "./image";
import { InvalidModelOutputError } from "./json";
import { LlmChainError } from "./llm";
import { ownKeyChains } from "./own-key";
import { readPoseFromImage } from "./pose-agent";
import { screenRequest } from "./prefilter";
import { consumeAssistantQuota, consumeOwnKeyQuota, readAssistantUsage } from "./quota";
import { guessLanguage, runSupervisor } from "./supervisor";

/**
 * Orchestrates one assistant request (ARCHITECTURE §9.13): validate → pre-filter (guardrail layer
 * 0; a blocked request costs no model call and no quota) → count the chat quota → supervisor
 * (layer 1) → guide agent (layer 2) or pose agent (layer 3, after counting the pose quota). Every
 * reply that no agent writes is a fixed text (`ASSISTANT_REPLIES`), so injected text never reaches
 * the user through a refusal. Refusals are logged by reason code only. With the user's own key
 * (`ownKey`) only the chains' Gemini models run, with that key, counted under the own-key cap
 * instead of the free counters. Nothing is stored except the daily counters; images and messages
 * only pass through to the configured AI provider.
 */

/** No model call starts later than this after the request began (the route allows 60 s). */
export const ASSISTANT_DEADLINE_MS = 55_000;
/** The supervisor's share, so a slow router still leaves time for the answer. */
const SUPERVISOR_BUDGET_MS = 15_000;

const POSE_UNREADABLE_MESSAGE = "The assistant couldn't read a pose from this photo. Please try again or use another photo.";
const GUIDE_UNREADABLE_MESSAGE = "The assistant couldn't answer this time. Please try again.";

const RequestSchema = z
  .object({
    message: z
      .string()
      .max(ASSISTANT_LIMITS.messageLength * 4)
      .transform((text) => text.trim())
      .pipe(z.string().max(ASSISTANT_LIMITS.messageLength, `Messages can be at most ${ASSISTANT_LIMITS.messageLength} characters.`)),
    image: z
      .object({
        dataUrl: z.string().max(ASSISTANT_LIMITS.requestBytes),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .optional(),
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          text: z.string().max(ASSISTANT_LIMITS.historyTextLength),
        }),
      )
      .max(ASSISTANT_LIMITS.historyItems)
      .optional(),
    figure: z
      .object({
        name: z.string().max(1000).transform((name) => name.trim().slice(0, ASSISTANT_LIMITS.figureNameLength)),
        locked: z.boolean().optional(),
      })
      .optional(),
  })
  .refine((body) => body.message.length > 0 || body.image !== undefined, {
    message: "Type a message or attach a photo.",
    path: ["message"],
  });

export type AssistantRequest = z.output<typeof RequestSchema>;

export function parseAssistantRequest(body: unknown): AssistantRequest {
  const result = RequestSchema.safeParse(body ?? {});
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => ({ path: issue.path.map(String).join("."), message: issue.message }));
  const first = issues[0];
  throw new ValidationError(first ? `Invalid ${first.path || "request"}: ${first.message}` : "Invalid request.", issues);
}

/** Maps model-chain failures to the API's error responses (`ownKey`: the chain used the user's key). */
export function toAssistantError(error: unknown, route: AssistantRoute = "pose", ownKey = false): unknown {
  if (error instanceof LlmChainError) {
    if (ownKey && error.authFailed) return new AssistantOwnKeyError("rejected");
    if (error.kind === "busy") return new AssistantBusyError(error.retryAfterSeconds, ownKey);
    if (error.kind === "timeout") return new AssistantTimeoutError();
    return new AssistantProviderError();
  }
  if (error instanceof InvalidModelOutputError) {
    return new AssistantProviderError(route === "guide" ? GUIDE_UNREADABLE_MESSAGE : POSE_UNREADABLE_MESSAGE);
  }
  return error;
}

export interface AssistantServiceDeps {
  db: Database;
  config: AssistantConfig;
  fetch?: typeof fetch;
  now?: () => number;
  loadGuide?: () => Promise<LoadedGuide>;
  /** Told why a request was refused, e.g. `prefilter:en-ignore-instructions` (E2E builds expose it). */
  onRefusal?: (reason: string) => void;
  /** The user's own Gemini key for this request only (`X-Artikin-AI-Key`; never stored or logged). */
  ownKey?: string;
}

/** Logs a refusal by its reason code only, never the message. */
function refusalLogger(deps: AssistantServiceDeps): (reason: string) => void {
  return (reason) => {
    console.info(`[assistant] refused: ${reason}`);
    deps.onRefusal?.(reason);
  };
}

export async function askAssistant(userId: string, body: unknown, deps: AssistantServiceDeps): Promise<AssistantResponse> {
  const { config, ownKey } = deps;
  if (!config.enabled) throw new AssistantNotConfiguredError();
  const request = parseAssistantRequest(body);
  // With the user's own key only the Gemini models run, with that key (never the site's keys).
  const chains = ownKey ? ownKeyChains(config, ownKey) : config.chains;
  if (ownKey && (!config.ownKeyEnabled || chains.supervisor.length === 0 || chains.guide.length === 0)) {
    throw new AssistantNotConfiguredError("Using your own key isn't set up on this site.");
  }
  const poseEnabled = ownKey ? chains.vision.length > 0 : config.poseEnabled;
  const image = request.image ? validateAssistantImage(request.image) : undefined;
  if (image && !poseEnabled) {
    throw new AssistantNotConfiguredError("Reading poses from photos isn't set up on this server.");
  }

  const now = deps.now ?? Date.now;
  const refuse = refusalLogger(deps);
  const usageNow = async () => readAssistantUsage(deps.db, userId, config.limits, new Date(now()));
  // Requests with the user's own key never touch the free counters (user or site).
  const consume = (kind: "chat" | "pose") =>
    (ownKey ? consumeOwnKeyQuota : consumeAssistantQuota)(deps.db, { userId, kind, limits: config.limits, now: new Date(now()) });
  const canned = async (route: AssistantRoute, key: AssistantReplyKey, language: string): Promise<AssistantResponse> => ({
    route,
    reply: cannedReply(key, language),
    language,
    usage: await usageNow(),
  });

  // Layer 0: before any model call and before the quota.
  const screened = screenRequest({
    message: request.message,
    history: request.history ?? [],
    ...(request.figure ? { figure: request.figure } : {}),
  });
  if (screened.droppedHistory > 0) console.info(`[assistant] dropped ${screened.droppedHistory} history item(s): prefilter`);
  if (screened.blockedBy) {
    refuse(`prefilter:${screened.blockedBy}`);
    return canned("unsupported", "unsupported", guessLanguage(screened.message));
  }

  const started = now();
  const deadline = started + ASSISTANT_DEADLINE_MS;
  const llm = { ...(deps.fetch ? { fetch: deps.fetch } : {}), now, deadline };
  await consume("chat");

  // Layer 1: only usage questions and photo → pose get through.
  const decision = await runSupervisor(
    chains.supervisor,
    { message: screened.message, hasImage: image !== undefined, history: screened.history, photoReading: poseEnabled },
    { ...llm, deadline: Math.min(deadline, started + SUPERVISOR_BUDGET_MS) },
  ).catch((error: unknown) => {
    throw toAssistantError(error, "guide", ownKey !== undefined);
  });
  const language = decision.language;
  if (decision.route === "unsupported") {
    refuse(`supervisor:${decision.refusal ?? "out-of-scope"}`);
    return canned("unsupported", "unsupported", language);
  }
  if (decision.route === "pose" && !image) {
    return canned("pose", poseEnabled ? "attachPhoto" : "photoReadingOff", language);
  }

  const canary = createCanary();
  try {
    if (decision.route === "pose" && image) {
      // Layer 3: the note is data; "no person" and unusable descriptions get fixed texts.
      await consume("pose");
      const reading = await readPoseFromImage(
        chains.vision,
        { image, message: screened.message, language },
        { ...llm, canary },
      );
      if (!reading.found || !reading.pose) {
        return { ...(await canned("pose", "noPerson", language)), ...(reading.warnings.length > 0 ? { warnings: reading.warnings.slice(0, 20) } : {}) };
      }
      return {
        route: "pose",
        reply: reading.description || cannedReply("poseRead", language),
        language,
        pose: reading.pose,
        ...(reading.warnings.length > 0 ? { warnings: reading.warnings.slice(0, 20) } : {}),
        usage: await usageNow(),
      };
    }
    let guide: LoadedGuide;
    try {
      guide = await (deps.loadGuide ?? loadGuide)();
    } catch (error) {
      console.error(`[assistant] The user guide could not be loaded: ${error instanceof Error ? error.name : "unknown"}`);
      throw new AssistantNotConfiguredError("The user guide isn't available on this server.");
    }
    // Layer 2: history and question as data, a status, and the canary check.
    const answer = await answerFromGuide(
      chains.guide,
      guide,
      {
        message: screened.message,
        searchQuery: decision.searchQuery,
        language,
        history: screened.history,
        ...(screened.figure ? { figure: screened.figure } : {}),
      },
      { ...llm, canary },
    );
    if (answer.leaked || answer.status === "out_of_scope") {
      refuse(answer.leaked ? "guide:leak" : "guide:out-of-scope");
      return await canned("unsupported", "unsupported", language);
    }
    if (!answer.reply) return await canned("guide", "notCovered", language);
    return { route: "guide", reply: answer.reply, language, usage: await usageNow() };
  } catch (error) {
    const mapped = toAssistantError(error, decision.route, ownKey !== undefined);
    if (mapped instanceof AppError) throw mapped;
    throw error;
  }
}

export function getAssistantDeps(): AssistantServiceDeps {
  return { db: appDb, config: getAssistantConfig() };
}
