import { createStore, type StoreApi, useStore } from "zustand";

import { announceAuthHintChange } from "@/components/auth-switch";
import { type AssistantApiClient, AssistantApiError, assistantApi } from "@/features/assistant/api-client";
import {
  ASSISTANT_LIMITS,
  type AssistantFigureContext,
  type AssistantHistoryItem,
  type AssistantImageInput,
  type AssistantRoute,
  type AssistantUsage,
} from "@/features/assistant/contract";
import { type StoredOwnKey, clearOwnKey, loadOwnKey, saveOwnKey } from "@/features/assistant/own-key";
import type { DetectedPose } from "@/lib/pose-estimation/keypoints";

/**
 * UI state of the editor's AI assistant (PROJECT F16): whether the panel is open and the current
 * conversation. Memory only — chats and photos are never persisted (PROJECT §16); a reload starts
 * a new conversation. The user's own Gemini key (if any) is kept by `own-key.ts` and sent only as a
 * request header.
 */

export interface AssistantErrorInfo {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** The photo the user attached (user messages). */
  image?: AssistantImageInput;
  route?: AssistantRoute;
  /** Keypoints read from `photo` (assistant messages of route `pose`). */
  pose?: DetectedPose;
  photo?: AssistantImageInput;
  warnings?: string[];
  error?: AssistantErrorInfo;
}

export interface SendInput {
  text: string;
  image?: AssistantImageInput | null;
  figure?: AssistantFigureContext;
}

export interface AssistantUiState {
  open: boolean;
  messages: AssistantMessage[];
  pending: boolean;
  usage: AssistantUsage | null;
  /** The API answered 401: the panel shows the sign-in prompt. */
  unauthorized: boolean;
  /** The user's own Gemini key (`null` = the site's free quota). */
  ownKey: StoredOwnKey | null;
  /** The "Use your own Gemini key" dialog. */
  ownKeyDialogOpen: boolean;
  setOpen: (open: boolean) => void;
  send: (input: SendInput) => Promise<void>;
  /** Sends the last user message again, replacing its error. */
  retry: (figure?: AssistantFigureContext) => Promise<void>;
  loadUsage: () => Promise<void>;
  /** Reads a saved key from this tab or device (on first use of the panel). */
  loadOwnKey: () => void;
  /** Checks a key with the server (the provider lists its models) and saves it when accepted. */
  checkAndSaveOwnKey: (key: string, remember: boolean) => Promise<{ limited: boolean }>;
  /** Forgets the key everywhere. */
  removeOwnKey: () => void;
  setOwnKeyDialogOpen: (open: boolean) => void;
  /** A new conversation (also after signing out). */
  reset: () => void;
}

/** Messages kept in memory (photos are data URLs of a few hundred KB). */
export const MAX_ASSISTANT_MESSAGES = 40;

let nextId = 0;
const messageId = () => `msg-${Date.now().toString(36)}-${(nextId += 1)}`;

/**
 * The text history sent with a message: the last turns without errors or photos. A refused turn
 * (route `unsupported`: the user's message and the fixed reply) is shown but never sent back.
 */
export function historyOf(messages: readonly AssistantMessage[]): AssistantHistoryItem[] {
  const refused = (message: AssistantMessage | undefined) => message?.role === "assistant" && message.route === "unsupported";
  return messages
    .filter((message, index) => !message.error && !refused(message) && !(message.role === "user" && refused(messages[index + 1])))
    .slice(-ASSISTANT_LIMITS.historyItems)
    .map((message) => ({
      role: message.role,
      text: (message.text || (message.image ? "[photo]" : "")).slice(0, ASSISTANT_LIMITS.historyTextLength),
    }))
    .filter((item) => item.text.length > 0);
}

function errorInfoOf(error: unknown): AssistantErrorInfo {
  if (error instanceof AssistantApiError) {
    return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  }
  return { code: "UNKNOWN", message: "Something went wrong. Please try again." };
}

export function createAssistantUiStore(api: AssistantApiClient = assistantApi): StoreApi<AssistantUiState> {
  return createStore<AssistantUiState>()((set, get) => {
    const append = (message: AssistantMessage) =>
      set((state) => ({ messages: [...state.messages, message].slice(-MAX_ASSISTANT_MESSAGES) }));

    const handleUnauthorized = (error: unknown) => {
      if (error instanceof AssistantApiError && error.status === 401) {
        set({ unauthorized: true });
        announceAuthHintChange("session-ended");
        return true;
      }
      return false;
    };

    return {
      open: false,
      messages: [],
      pending: false,
      usage: null,
      unauthorized: false,
      ownKey: null,
      ownKeyDialogOpen: false,
      setOpen: (open) => set({ open }),
      async send({ text, image, figure }) {
        const message = text.trim();
        if (get().pending || (!message && !image)) return;
        const history = historyOf(get().messages);
        const ownKey = get().ownKey?.key;
        append({ id: messageId(), role: "user", text: message, ...(image ? { image } : {}) });
        set({ pending: true });
        try {
          const body = {
            message,
            ...(image ? { image } : {}),
            ...(history.length > 0 ? { history } : {}),
            ...(figure ? { figure } : {}),
          };
          const response = await (ownKey ? api.send(body, { ownKey }) : api.send(body));
          append({
            id: messageId(),
            role: "assistant",
            text: response.reply,
            route: response.route,
            ...(response.pose ? { pose: response.pose, ...(image ? { photo: image } : {}) } : {}),
            ...(response.warnings ? { warnings: response.warnings } : {}),
          });
          set({ usage: response.usage });
        } catch (error) {
          if (!handleUnauthorized(error)) append({ id: messageId(), role: "assistant", text: "", error: errorInfoOf(error) });
        } finally {
          set({ pending: false });
        }
      },
      async retry(figure) {
        const { messages, pending } = get();
        const last = messages.at(-1);
        const question = messages.at(-2);
        if (pending || !last?.error || question?.role !== "user") return;
        set({ messages: messages.slice(0, -2) });
        await get().send({ text: question.text, image: question.image ?? null, ...(figure ? { figure } : {}) });
      },
      async loadUsage() {
        try {
          set({ usage: await api.usage() });
        } catch (error) {
          // The panel works without the counters; a 401 shows the sign-in prompt.
          handleUnauthorized(error);
        }
      },
      loadOwnKey: () => set({ ownKey: loadOwnKey() }),
      async checkAndSaveOwnKey(key, remember) {
        try {
          const { limited } = await api.checkOwnKey(key);
          set({ ownKey: saveOwnKey(key, remember) });
          return { limited };
        } catch (error) {
          handleUnauthorized(error);
          throw error;
        }
      },
      removeOwnKey: () => {
        clearOwnKey();
        set({ ownKey: null });
      },
      setOwnKeyDialogOpen: (ownKeyDialogOpen) => set({ ownKeyDialogOpen }),
      reset: () => set({ messages: [], pending: false, usage: null, unauthorized: false }),
    };
  });
}

/** The editor's assistant UI store (one per page). */
export const assistantUiStore = createAssistantUiStore();

export function useAssistantUi<T>(selector: (state: AssistantUiState) => T): T {
  return useStore(assistantUiStore, selector);
}
