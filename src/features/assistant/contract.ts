import type { DetectedPose } from "@/lib/pose-estimation/keypoints";

/**
 * AI assistant HTTP contract (PROJECT F16, ARCHITECTURE §9.13, §12): `POST /api/assistant`.
 * Client-safe: shared by the route handler, the assistant service and the editor UI. Errors use
 * the workspace API's error body (`ApiErrorBody`) with the `AI_*` codes.
 */

/**
 * `guide` — answered from the user guide; `pose` — a photo read as a pose (or a canned request for
 * one); `unsupported` — refused with a fixed reply (`ASSISTANT_REPLIES.unsupported`): anything
 * outside usage questions and photo → pose, and every attempt to change the assistant's rules.
 */
export type AssistantRoute = "guide" | "pose" | "unsupported";

/** A photo for the pose agent: a JPEG, PNG or WebP data URL and its pixel size. */
export interface AssistantImageInput {
  dataUrl: string;
  width: number;
  height: number;
}

export interface AssistantHistoryItem {
  role: "user" | "assistant";
  text: string;
}

/** The figure the user is working on (helps the guide answer "why can't I move it?"). */
export interface AssistantFigureContext {
  name: string;
  locked?: boolean;
}

export interface AssistantRequestBody {
  /** Trimmed, at most `ASSISTANT_LIMITS.messageLength` characters; text or an image is required. */
  message: string;
  image?: AssistantImageInput;
  /** The last turns, oldest first (at most `ASSISTANT_LIMITS.historyItems`). */
  history?: AssistantHistoryItem[];
  figure?: AssistantFigureContext;
}

export interface AssistantUsageCounter {
  used: number;
  limit: number;
}

/** The user's usage today (UTC); `resetsAt` is the next UTC midnight. */
export interface AssistantUsage {
  chat: AssistantUsageCounter;
  pose: AssistantUsageCounter;
  resetsAt: string;
}

/** `POST /api/assistant` → 200. */
export interface AssistantResponse {
  route: AssistantRoute;
  /** Plain text with light Markdown (paragraphs, lists, **bold**, `code`); never HTML. */
  reply: string;
  /** BCP-47 language of the user's message, e.g. `vi` or `en`. */
  language: string;
  /** Keypoints read from the photo (route `pose`). */
  pose?: DetectedPose;
  /** Notes about the reading, e.g. keypoints that were dropped. */
  warnings?: string[];
  usage: AssistantUsage;
}

/** What the editor pages tell the UI (build or request time, server config). */
export interface AssistantAvailability {
  /** The supervisor and guide roles have at least one model with a key. */
  enabled: boolean;
  /** The vision role is configured too (photos → poses). */
  pose: boolean;
  /** Labels of the AI providers that may process messages, in chain order (disclosure). */
  providers: string[];
  /** Users may use their own Gemini key (the chains list Gemini models; only when `enabled`). */
  ownKey?: boolean;
}

export const ASSISTANT_DISABLED: AssistantAvailability = { enabled: false, pose: false, providers: [], ownKey: false };

/**
 * A user's own Gemini API key travels only in this request header of assistant requests (never in
 * a body, a cookie or the database; ARCHITECTURE §9.13 "Own key").
 */
export const OWN_KEY_HEADER = "X-Artikin-AI-Key";
/** Length and characters only (key formats change; the server asks the provider on save). */
export const OWN_KEY_PATTERN = /^[A-Za-z0-9._-]{30,200}$/;

/** `POST /api/assistant/key-check` → 200: the provider accepted the key (`limited`: but it is rate-limited now). */
export interface AssistantKeyCheckResponse {
  ok: true;
  limited: boolean;
}

export const ASSISTANT_LIMITS = {
  messageLength: 2000,
  historyItems: 6,
  historyTextLength: 2000,
  /** Decoded image bytes accepted by the API. */
  imageBytes: 1.5 * 1024 * 1024,
  /** Longest image side accepted by the API, in pixels. */
  imageSide: 2048,
  /** The browser downscales photos to this longest side before sending. */
  uploadSide: 1280,
  uploadQuality: 0.85,
  /** Largest request body read by the API (before JSON parsing): a 1.5 MB photo is 2 MB in base64. */
  requestBytes: 2.25 * 1024 * 1024,
  figureNameLength: 80,
} as const;
