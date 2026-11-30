"use client";

import { ArrowUp, ImagePlus, KeyRound, RotateCcw, Sparkles, SquarePen, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useAuthHintState } from "@/components/auth-switch";
import { Button } from "@/components/ui/button";
import { authPageHref } from "@/features/auth/callback-url";
import { useAssistantAvailability } from "@/features/assistant/availability";
import { hasAssistantConsent, saveAssistantConsent } from "@/features/assistant/consent";
import { ASSISTANT_LIMITS, type AssistantFigureContext, type AssistantImageInput, type AssistantUsage } from "@/features/assistant/contract";
import { ASSISTANT_IMAGE_TYPES, AssistantImageError, prepareAssistantImage } from "@/features/assistant/image-prep";
import { maskOwnKey } from "@/features/assistant/own-key";
import { cn } from "@/lib/utils";

import { useEditor } from "../../store/context";
import { canEditPose } from "../../store/guards";
import { editorReturnPath } from "../presets/my-presets-shared";
import { useAssistantTargetFigure } from "./assistant-figure";
import { type AssistantErrorInfo, type AssistantMessage, assistantUiStore, useAssistantUi } from "./assistant-store";
import { OwnKeyDialog } from "./own-key-dialog";
import { PoseResult } from "./pose-result";
import { SafeMarkdown } from "./safe-markdown";

/**
 * The AI assistant panel (PROJECT F16): a non-modal panel over the viewport, so the figure stays
 * visible and editable while chatting. Guests get a sign-in prompt; a one-time disclosure names the
 * AI provider before the first message. Keys pressed inside never reach the editor's shortcuts
 * (Delete must not remove a figure); Escape closes the panel.
 */

export const ASSISTANT_PANEL_ID = "assistant-panel";

const SUGGESTIONS = ["How do I lock the pose?", "Which keys move the camera?", "How do I save my figure as a preset?"];
const RETRYABLE = new Set(["AI_BUSY", "AI_TIMEOUT", "AI_PROVIDER_ERROR", "NETWORK_ERROR", "UNKNOWN", "INTERNAL"]);
const MAX_TEXTAREA_PX = 144;

export function closeAssistantPanel(): void {
  assistantUiStore.getState().setOpen(false);
  // Back to what opened it: the toolbar button, or the More menu on small screens (the button is
  // `display: none` there).
  const inline = document.querySelector<HTMLElement>('[data-testid="toolbar-assistant"]');
  const target = inline && getComputedStyle(inline).display !== "none" ? inline : document.querySelector<HTMLElement>('[data-testid="toolbar-more"]');
  target?.focus();
}

/** The figure context sent with a message (the guide can explain a locked pose). */
function useFigureContext(): AssistantFigureContext | undefined {
  const figure = useAssistantTargetFigure();
  const locked = useEditor((s) => (figure ? !canEditPose(s.scene, figure.id) : false));
  return figure ? { name: figure.name, locked } : undefined;
}

function localTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function usageText(usage: AssistantUsage, pose: boolean): string {
  const chat = Math.max(0, usage.chat.limit - usage.chat.used);
  const photos = Math.max(0, usage.pose.limit - usage.pose.used);
  return `${chat} message${chat === 1 ? "" : "s"}${pose ? ` · ${photos} photo${photos === 1 ? "" : "s"}` : ""} left today`;
}

function waitText(seconds: number): string {
  return seconds < 90 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
}

function errorText(error: AssistantErrorInfo): string {
  const resetsAt = typeof error.details?.resetsAt === "string" ? localTime(error.details.resetsAt) : "";
  if (error.code === "AI_QUOTA_REACHED" && resetsAt) return `${error.message} (${resetsAt} your time)`;
  const wait = typeof error.details?.retryAfter === "number" ? error.details.retryAfter : null;
  if (error.code === "AI_BUSY" && wait) {
    return error.details?.ownKey === true
      ? `Your Gemini key has reached its limit for now. Try again in ${waitText(wait)}.`
      : `The assistant is busy right now. Try again in ${waitText(wait)}.`;
  }
  return error.message;
}

/** What an error offers about the user's own key, and whether it can be retried. */
function errorActions(error: AssistantErrorInfo, ownKeyAvailable: boolean, hasOwnKey: boolean) {
  const ownKeyCap = error.code === "AI_QUOTA_REACHED" && error.details?.scope === "own-key";
  const keyProblem = error.code === "AI_USER_KEY_INVALID" || (error.code === "AI_BUSY" && error.details?.ownKey === true);
  const freeLimit = (error.code === "AI_QUOTA_REACHED" && !ownKeyCap) || (error.code === "AI_BUSY" && !keyProblem);
  return {
    keyAction: !ownKeyAvailable ? null : keyProblem ? "Replace key" : freeLimit && !hasOwnKey ? "Use your own Gemini key" : null,
    // With a key saved after the error, the free-limit and bad-key errors can be retried on it.
    retryable: RETRYABLE.has(error.code) || (hasOwnKey && (error.code === "AI_USER_KEY_INVALID" || (error.code === "AI_QUOTA_REACHED" && !ownKeyCap))),
  };
}

function SignInPrompt() {
  const returnPath = editorReturnPath();
  const unauthorized = useAssistantUi((s) => s.unauthorized);
  return (
    <div data-testid="assistant-sign-in" className="flex flex-col gap-3 p-4 text-sm">
      <p className="font-medium text-foreground">
        {unauthorized ? "Your session has ended. Sign in again to use the assistant." : "Sign in to use the assistant"}
      </p>
      <p className="text-muted-foreground">
        It answers questions about Artikin and turns a photo into a pose for your figure. Free with an account, with a daily
        limit.{returnPath === "/editor" ? " Your guest scene stays in this browser." : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href={authPageHref("/sign-in", returnPath)} data-testid="assistant-sign-in-link" data-assistant-autofocus="">
            Sign in
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link href={authPageHref("/sign-up", returnPath)} data-testid="assistant-sign-up-link">
            Create account
          </Link>
        </Button>
      </div>
    </div>
  );
}

function Disclosure({ providers, pose, onAccept }: { providers: string[]; pose: boolean; onAccept: () => void }) {
  const list = providers.length > 1 ? `${providers.slice(0, -1).join(", ")} or ${providers.at(-1)}` : (providers[0] ?? "an AI provider");
  return (
    <div data-testid="assistant-consent" className="flex flex-col gap-3 p-4 text-sm">
      <p className="font-medium text-foreground">Before you start</p>
      <ul className="flex list-disc flex-col gap-2 pl-5 text-muted-foreground marker:text-muted-foreground/60">
        <li>
          Your messages{pose ? " and photos" : ""} are sent to <span className="text-foreground">{list}</span> to write the answers.
          Artikin doesn&apos;t keep them.
        </li>
        <li>
          On free plans the provider may have people review them and use them to improve its products. Don&apos;t send personal or
          sensitive information.
        </li>
        {pose && (
          <li>
            Only send photos you have the right to use, and avoid identifiable people: crop or blur faces. Drawings, mannequins and 3D
            renders work well.
          </li>
        )}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" data-testid="assistant-consent-accept" data-assistant-autofocus="" onClick={onAccept}>
          I understand
        </Button>
        <Button size="sm" variant="ghost" data-testid="assistant-consent-decline" onClick={closeAssistantPanel}>
          Not now
        </Button>
      </div>
    </div>
  );
}

function EmptyState({ pose, onAsk, onAttach }: { pose: boolean; onAsk: (text: string) => void; onAttach: () => void }) {
  return (
    <div data-testid="assistant-empty" className="flex flex-col gap-4 px-1 py-2 text-sm">
      <p className="text-muted-foreground">
        Ask how to do something in Artikin{pose ? ", or attach a photo of a person and I'll turn it into a pose" : ""}.
      </p>
      <div className="flex flex-col items-start gap-1.5">
        {SUGGESTIONS.map((text) => (
          <Button key={text} variant="outline" size="sm" className="h-auto min-h-7 py-1 text-left whitespace-normal" onClick={() => onAsk(text)}>
            {text}
          </Button>
        ))}
      </div>
      {pose && (
        <div className="flex flex-col items-start gap-1.5">
          <Button variant="secondary" size="sm" onClick={onAttach}>
            <ImagePlus /> Turn a photo into a pose
          </Button>
          <p className="text-xs text-muted-foreground">Full-body photos read best. Crop or blur faces first.</p>
        </div>
      )}
    </div>
  );
}

function ErrorNote({ error, onRetry, keyAction }: { error: AssistantErrorInfo; onRetry?: (() => void) | undefined; keyAction?: string | null }) {
  return (
    <div role="alert" data-testid="assistant-error" data-code={error.code} className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      <p className="flex gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{errorText(error)}</span>
      </p>
      {(onRetry || keyAction) && (
        <div className="flex flex-wrap gap-1">
          {onRetry && (
            <Button variant="ghost" size="xs" className="text-destructive hover:text-destructive" data-testid="assistant-retry" onClick={onRetry}>
              <RotateCcw /> Try again
            </Button>
          )}
          {keyAction && (
            <Button
              variant="ghost"
              size="xs"
              className="text-foreground"
              data-testid="assistant-use-own-key"
              onClick={() => assistantUiStore.getState().setOwnKeyDialogOpen(true)}
            >
              <KeyRound /> {keyAction}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function MessageItem({ message, isLast, onRetry }: { message: AssistantMessage; isLast: boolean; onRetry: () => void }) {
  const ownKeyAvailable = useAssistantAvailability().ownKey === true;
  const hasOwnKey = useAssistantUi((s) => s.ownKey !== null);
  if (message.role === "user") {
    return (
      <li data-testid="assistant-message" data-role="user" className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
        {message.image && (
          // eslint-disable-next-line @next/next/no-img-element -- the user's own photo as a data URL
          <img src={message.image.dataUrl} alt="Attached photo" className="max-h-28 w-auto rounded-md border border-border" />
        )}
        {message.text && <p className="rounded-lg rounded-br-sm bg-secondary px-3 py-2 text-sm whitespace-pre-wrap text-secondary-foreground">{message.text}</p>}
      </li>
    );
  }
  if (message.error) {
    const { keyAction, retryable } = errorActions(message.error, ownKeyAvailable, hasOwnKey);
    return (
      <li data-testid="assistant-message" data-role="assistant">
        <ErrorNote error={message.error} onRetry={isLast && retryable ? onRetry : undefined} keyAction={keyAction} />
      </li>
    );
  }
  return (
    <li
      data-testid="assistant-message"
      data-role="assistant"
      data-route={message.route}
      className={cn(
        "max-w-[94%] text-sm leading-relaxed",
        // Refusals are fixed texts; muted so they read as a notice rather than an answer.
        message.route === "unsupported" ? "text-muted-foreground" : "text-foreground/90",
      )}
    >
      <SafeMarkdown text={message.text} />
      {message.pose && <PoseResult message={message} />}
    </li>
  );
}

function Thinking() {
  return (
    <li data-testid="assistant-pending" className="flex items-center gap-2 text-sm text-muted-foreground">
      <span className="flex gap-1" aria-hidden="true">
        {[0, 150, 300].map((delay) => (
          <span key={delay} className="size-1.5 animate-pulse rounded-full bg-primary/80" style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
      Thinking…
    </li>
  );
}

function hasImageFile(event: DragEvent<HTMLElement>): boolean {
  return [...event.dataTransfer.items].some((item) => item.kind === "file" && item.type.startsWith("image/"));
}

export function AssistantPanel() {
  const availability = useAssistantAvailability();
  const hint = useAuthHintState();
  const messages = useAssistantUi((s) => s.messages);
  const pending = useAssistantUi((s) => s.pending);
  const usage = useAssistantUi((s) => s.usage);
  const unauthorized = useAssistantUi((s) => s.unauthorized);
  const ownKey = useAssistantUi((s) => s.ownKey);
  const figure = useFigureContext();
  const titleId = useId();
  const [consented, setConsented] = useState(() => hasAssistantConsent(availability.providers));
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<AssistantImageInput | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const signedIn = hint === "in" && !unauthorized;
  const ready = signedIn && consented;
  const photos = availability.pose;
  const ownKeyAvailable = availability.ownKey === true;

  useEffect(() => {
    if (signedIn) void assistantUiStore.getState().loadUsage();
  }, [signedIn]);

  useEffect(() => {
    if (signedIn && ownKeyAvailable) assistantUiStore.getState().loadOwnKey();
  }, [signedIn, ownKeyAvailable]);

  useEffect(() => {
    if (hint === "out" || hint === "signed-out") {
      assistantUiStore.getState().reset();
      // A shared device: the next person must not use this user's key.
      assistantUiStore.getState().removeOwnKey();
    }
  }, [hint]);

  // Focus the composer (or the first control) on open. A Radix menu that opened the panel returns
  // focus to its trigger when its exit animation ends; take it back once.
  useEffect(() => {
    const focusFirst = () => {
      const panel = document.getElementById(ASSISTANT_PANEL_ID);
      (inputRef.current ?? panel?.querySelector<HTMLElement>("[data-assistant-autofocus]"))?.focus();
    };
    focusFirst();
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('[data-slot="dropdown-menu-trigger"]')) focusFirst();
    };
    document.addEventListener("focusin", onFocusIn);
    const timer = window.setTimeout(() => document.removeEventListener("focusin", onFocusIn), 1000);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [ready]);

  useLayoutEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length, pending]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }, [text, ready]);

  const attach = async (file: File | undefined | null) => {
    if (!file || !photos) return;
    setImageError(null);
    setPreparing(true);
    try {
      setAttachment(await prepareAssistantImage(file));
      inputRef.current?.focus();
    } catch (error) {
      setImageError(error instanceof AssistantImageError ? error.message : "This photo could not be prepared.");
    } finally {
      setPreparing(false);
    }
  };

  const send = (value: string, image: AssistantImageInput | null) => {
    if (pending || (!value.trim() && !image)) return;
    setText("");
    setAttachment(null);
    setImageError(null);
    void assistantUiStore.getState().send({ text: value, image, ...(figure ? { figure } : {}) });
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send(text, attachment);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      closeAssistantPanel();
    }
  };

  const onInputKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(text, attachment);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const file = [...event.clipboardData.files].find((item) => item.type.startsWith("image/"));
    if (file && photos) {
      event.preventDefault();
      void attach(file);
    }
  };

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!ready || !photos || !hasImageFile(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    setDragging(false);
    if (!ready || !photos) return;
    const file = [...event.dataTransfer.files].find((item) => item.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void attach(file);
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    void attach(event.target.files?.[0]);
    event.target.value = "";
  };

  const remaining = ASSISTANT_LIMITS.messageLength - text.length;

  return (
    <section
      id={ASSISTANT_PANEL_ID}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-testid="assistant-panel"
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      className={cn(
        // Below lg: a floating panel over the viewport. From lg: docked over the Properties column,
        // so the figure and the view controls stay clear (the grid around it is `relative`).
        "fixed right-2 bottom-9 z-40 flex h-[min(40rem,calc(100dvh-5.75rem))] w-[min(26rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-border bg-card/95 shadow-[0_18px_48px_-12px_rgb(0_0_0/0.65)] backdrop-blur-md duration-200 animate-in fade-in-0 slide-in-from-bottom-2 sm:right-3",
        "lg:absolute lg:top-0 lg:right-0 lg:bottom-0 lg:z-30 lg:h-auto lg:w-80 lg:rounded-none lg:border-y-0 lg:border-r-0 lg:bg-card lg:shadow-[-12px_0_32px_-16px_rgb(0_0_0/0.6)] lg:backdrop-blur-none lg:slide-in-from-bottom-0 lg:slide-in-from-right-2",
        dragging && "ring-2 ring-primary/70 ring-inset",
      )}
    >
      <header className="flex items-center gap-2 border-b border-border py-2 pr-2 pl-3">
        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-sm leading-tight font-semibold">
            Assistant
          </h2>
          <p data-testid="assistant-usage" className="truncate text-[11px] text-muted-foreground tabular-nums">
            {ready && ownKey
              ? `Using your Gemini key ${maskOwnKey(ownKey.key)}`
              : ready && usage
                ? usageText(usage, photos)
                : photos
                  ? "Help with Artikin · photo to pose"
                  : "Help with Artikin"}
          </p>
        </div>
        {ready && ownKeyAvailable && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={ownKey ? "Your Gemini key" : "Use your own Gemini key"}
            title={ownKey ? "Your Gemini key" : "Use your own Gemini key"}
            data-testid="assistant-own-key"
            className={ownKey ? "text-primary hover:text-primary" : undefined}
            onClick={() => assistantUiStore.getState().setOwnKeyDialogOpen(true)}
          >
            <KeyRound />
          </Button>
        )}
        {ready && messages.length > 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="New conversation"
            title="New conversation"
            data-testid="assistant-new"
            disabled={pending}
            onClick={() => {
              assistantUiStore.getState().reset();
              void assistantUiStore.getState().loadUsage();
              inputRef.current?.focus();
            }}
          >
            <SquarePen />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label="Close assistant" title="Close (Esc)" data-testid="assistant-close" onClick={closeAssistantPanel}>
          <X />
        </Button>
      </header>

      {!signedIn ? (
        <SignInPrompt />
      ) : !consented ? (
        <Disclosure
          providers={availability.providers}
          pose={photos}
          onAccept={() => {
            saveAssistantConsent(availability.providers);
            setConsented(true);
          }}
        />
      ) : (
        <>
          <div
            ref={logRef}
            role="log"
            aria-live="polite"
            aria-label="Conversation"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3"
          >
            <ol className="flex flex-col gap-4">
              {messages.length === 0 && !pending && (
                <li>
                  <EmptyState pose={photos} onAsk={(value) => send(value, null)} onAttach={() => fileRef.current?.click()} />
                </li>
              )}
              {messages.map((message, index) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  isLast={index === messages.length - 1}
                  onRetry={() => void assistantUiStore.getState().retry(figure)}
                />
              ))}
              {pending && <Thinking />}
            </ol>
          </div>

          <form onSubmit={onSubmit} className="flex flex-col gap-1.5 border-t border-border p-2.5">
            {(attachment || preparing) && (
              <div data-testid="assistant-attachment" className="flex items-center gap-2 rounded-md bg-muted/60 p-1.5 text-xs text-muted-foreground">
                {attachment ? (
                  // eslint-disable-next-line @next/next/no-img-element -- the user's own photo as a data URL
                  <img src={attachment.dataUrl} alt="Photo to send" className="size-10 rounded object-cover" />
                ) : (
                  <span className="size-10 animate-pulse rounded bg-muted" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate tabular-nums">
                  {attachment ? `Photo · ${attachment.width} × ${attachment.height}` : "Preparing the photo…"}
                </span>
                {attachment && (
                  <Button type="button" variant="ghost" size="icon-xs" aria-label="Remove photo" data-testid="assistant-attachment-remove" onClick={() => setAttachment(null)}>
                    <X />
                  </Button>
                )}
              </div>
            )}
            {imageError && (
              <p role="alert" data-testid="assistant-image-error" className="text-xs text-destructive">
                {imageError}
              </p>
            )}
            <div className="flex items-end gap-1 rounded-lg border border-input bg-input/30 p-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
              {photos && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Attach a photo"
                  title="Attach a photo (or paste / drop one)"
                  data-testid="assistant-attach"
                  disabled={preparing}
                  onClick={() => fileRef.current?.click()}
                >
                  <ImagePlus />
                </Button>
              )}
              <textarea
                ref={inputRef}
                rows={1}
                value={text}
                maxLength={ASSISTANT_LIMITS.messageLength}
                aria-label="Message the assistant"
                placeholder={photos ? "Ask how to… or attach a photo" : "Ask how to…"}
                data-testid="assistant-input"
                className="max-h-36 min-h-7 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm leading-5 outline-none placeholder:text-muted-foreground"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onInputKeyDown}
                onPaste={onPaste}
              />
              <Button type="submit" size="icon-sm" aria-label="Send" data-testid="assistant-send" disabled={pending || preparing || (!text.trim() && !attachment)}>
                <ArrowUp />
              </Button>
            </div>
            <p className="flex justify-between gap-2 px-0.5 text-[11px] text-muted-foreground">
              <span>Enter to send · Shift+Enter for a new line</span>
              {remaining < 200 && <span className="tabular-nums">{remaining} left</span>}
            </p>
            {photos && (
              <input ref={fileRef} type="file" accept={ASSISTANT_IMAGE_TYPES.join(",")} className="hidden" data-testid="assistant-file-input" tabIndex={-1} aria-hidden="true" onChange={onFile} />
            )}
          </form>
        </>
      )}
      {ownKeyAvailable && signedIn && <OwnKeyDialog />}
    </section>
  );
}

/** Mounted in the editor chrome; renders nothing unless the assistant is configured and open. */
export function AssistantRoot() {
  const { enabled } = useAssistantAvailability();
  const open = useAssistantUi((s) => s.open);
  if (!enabled || !open) return null;
  return <AssistantPanel />;
}
