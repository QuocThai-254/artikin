import "server-only";

import { z } from "zod";

import { ASSISTANT_LIMITS, type AssistantResponse } from "@/features/assistant/contract";
import { db as appDb, type Database } from "@/lib/db";

import {
  AppError,
  AssistantBusyError,
  AssistantNotConfiguredError,
  AssistantProviderError,
  AssistantTimeoutError,
  ValidationError,
} from "../errors";
import { type AssistantConfig, getAssistantConfig } from "./config";
import { type LoadedGuide, answerFromGuide, loadGuide } from "./guide";
import { validateAssistantImage } from "./image";
import { InvalidModelOutputError } from "./json";
import { LlmChainError } from "./llm";
import { readPoseFromImage } from "./pose-agent";
import { consumeAssistantQuota, readAssistantUsage } from "./quota";
import { runSupervisor } from "./supervisor";

/**
 * Orchestrates one assistant request (ARCHITECTURE §9.13): validate → count the chat quota →
 * supervisor → guide agent, pose agent (after counting the pose quota) or the supervisor's own
 * reply. Nothing is stored except the daily counters; images and messages only pass through to
 * the configured AI provider.
 */

/** No model call starts later than this after the request began (the route allows 60 s). */
export const ASSISTANT_DEADLINE_MS = 55_000;
/** The supervisor's share, so a slow router still leaves time for the answer. */
const SUPERVISOR_BUDGET_MS = 15_000;

const OTHER_REPLY = "I can explain how to use Artikin and turn a photo into a pose. What would you like to do?";
const PHOTO_REQUEST_REPLY = "Attach a photo of a person (a drawing, mannequin or 3D render works too) and I'll read the pose from it.";
const PHOTO_READING_OFF_REPLY = "Reading poses from photos isn't set up on this site yet.";
const POSE_UNREADABLE_MESSAGE = "The assistant couldn't read a pose from this photo. Please try again or use another photo.";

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

/** Maps model-chain failures to the API's error responses. */
export function toAssistantError(error: unknown): unknown {
  if (error instanceof LlmChainError) {
    if (error.kind === "busy") return new AssistantBusyError(error.retryAfterSeconds);
    if (error.kind === "timeout") return new AssistantTimeoutError();
    return new AssistantProviderError();
  }
  if (error instanceof InvalidModelOutputError) return new AssistantProviderError(POSE_UNREADABLE_MESSAGE);
  return error;
}

export interface AssistantServiceDeps {
  db: Database;
  config: AssistantConfig;
  fetch?: typeof fetch;
  now?: () => number;
  loadGuide?: () => Promise<LoadedGuide>;
}

export async function askAssistant(userId: string, body: unknown, deps: AssistantServiceDeps): Promise<AssistantResponse> {
  const { config } = deps;
  if (!config.enabled) throw new AssistantNotConfiguredError();
  const request = parseAssistantRequest(body);
  const image = request.image ? validateAssistantImage(request.image) : undefined;
  if (image && !config.poseEnabled) {
    throw new AssistantNotConfiguredError("Reading poses from photos isn't set up on this server.");
  }

  const now = deps.now ?? Date.now;
  const started = now();
  const deadline = started + ASSISTANT_DEADLINE_MS;
  const llm = { ...(deps.fetch ? { fetch: deps.fetch } : {}), now, deadline };
  await consumeAssistantQuota(deps.db, { userId, kind: "chat", limits: config.limits, now: new Date(started) });

  const history = request.history ?? [];
  const decision = await runSupervisor(
    config.chains.supervisor,
    { message: request.message, hasImage: image !== undefined, history, photoReading: config.poseEnabled },
    { ...llm, deadline: Math.min(deadline, started + SUPERVISOR_BUDGET_MS) },
  );

  const respond = async (rest: Omit<AssistantResponse, "usage" | "language">): Promise<AssistantResponse> => ({
    ...rest,
    language: decision.language,
    usage: await readAssistantUsage(deps.db, userId, config.limits, new Date(now())),
  });

  try {
    if (decision.route === "other") {
      return await respond({ route: "other", reply: decision.reply || OTHER_REPLY });
    }
    if (decision.route === "pose" && !image) {
      const fallback = config.poseEnabled ? PHOTO_REQUEST_REPLY : PHOTO_READING_OFF_REPLY;
      return await respond({ route: "pose", reply: decision.reply || fallback });
    }
    if (decision.route === "pose" && image) {
      await consumeAssistantQuota(deps.db, { userId, kind: "pose", limits: config.limits, now: new Date(now()) });
      const reading = await readPoseFromImage(
        config.chains.vision,
        { image, message: request.message, language: decision.language },
        llm,
      );
      return await respond({
        route: "pose",
        reply: reading.reply,
        ...(reading.pose ? { pose: reading.pose } : {}),
        ...(reading.warnings.length > 0 ? { warnings: reading.warnings.slice(0, 20) } : {}),
      });
    }
    let guide: LoadedGuide;
    try {
      guide = await (deps.loadGuide ?? loadGuide)();
    } catch (error) {
      console.error(`[assistant] The user guide could not be loaded: ${error instanceof Error ? error.name : "unknown"}`);
      throw new AssistantNotConfiguredError("The user guide isn't available on this server.");
    }
    const answer = await answerFromGuide(
      config.chains.guide,
      guide,
      {
        message: request.message,
        searchQuery: decision.searchQuery,
        language: decision.language,
        history,
        ...(request.figure ? { figure: request.figure } : {}),
      },
      llm,
    );
    return await respond({ route: "guide", reply: answer.reply });
  } catch (error) {
    const mapped = toAssistantError(error);
    if (mapped instanceof AppError) throw mapped;
    throw error;
  }
}

export function getAssistantDeps(): AssistantServiceDeps {
  return { db: appDb, config: getAssistantConfig() };
}
