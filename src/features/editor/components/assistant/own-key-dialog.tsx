"use client";

import { ExternalLink, KeyRound, LoaderCircle } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AssistantApiError } from "@/features/assistant/api-client";
import { OWN_KEY_PATTERN } from "@/features/assistant/contract";
import { maskOwnKey } from "@/features/assistant/own-key";

import { keepKeysInside } from "../presets/my-presets-shared";
import { assistantUiStore, useAssistantUi } from "./assistant-store";

/**
 * "Use your own Gemini key" (PROJECT F16 own key, ARCHITECTURE §9.13): add, replace or remove the
 * user's own Gemini API key. The server checks a new key with the provider before it is saved; the
 * key itself stays in this browser (`own-key.ts`) and travels only as a request header.
 */

/** Google AI Studio's API key page (nominative: where users create the key the feature needs). */
export const AI_STUDIO_KEYS_URL = "https://aistudio.google.com/app/apikey";

const FORMAT_ERROR =
  "This doesn't look like a Gemini API key. Copy the whole key from Google AI Studio.";

export function OwnKeyDialog() {
  const open = useAssistantUi((s) => s.ownKeyDialogOpen);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => assistantUiStore.getState().setOwnKeyDialogOpen(next)}
    >
      {/* Mounted only while open, so every opening starts with an empty field. */}
      {open && <OwnKeyDialogContent />}
    </Dialog>
  );
}

function OwnKeyDialogContent() {
  const ownKey = useAssistantUi((s) => s.ownKey);
  const [value, setValue] = useState("");
  const [remember, setRemember] = useState(
    () => assistantUiStore.getState().ownKey?.remember ?? false,
  );
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const rememberId = useId();
  const statusId = useId();

  const close = () => assistantUiStore.getState().setOwnKeyDialogOpen(false);
  const holdWhileChecking = (event: Event) => {
    if (checking) event.preventDefault();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const key = value.trim();
    setNotice(null);
    if (!OWN_KEY_PATTERN.test(key)) {
      setError(FORMAT_ERROR);
      inputRef.current?.focus();
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const { limited } = await assistantUiStore.getState().checkAndSaveOwnKey(key, remember);
      setValue("");
      if (limited)
        setNotice(
          "Saved. Your key works, but Google is limiting it right now. Try again in a minute.",
        );
      else close();
    } catch (caught) {
      setError(
        caught instanceof AssistantApiError
          ? caught.message
          : "Your key couldn't be checked. Please try again.",
      );
      inputRef.current?.focus();
    } finally {
      setChecking(false);
    }
  };

  return (
    <DialogContent
      data-testid="assistant-own-key-dialog"
      onKeyDown={keepKeysInside}
      onEscapeKeyDown={holdWhileChecking}
      onInteractOutside={holdWhileChecking}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}
      className="gap-5 sm:max-w-md"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <KeyRound className="size-4 text-primary" aria-hidden="true" />
          Use your own Gemini key
        </DialogTitle>
        <DialogDescription>
          When today&apos;s free messages run out or the assistant is busy, keep going with your own
          Gemini API key.
        </DialogDescription>
      </DialogHeader>

      {ownKey && (
        <div
          data-testid="assistant-own-key-current"
          className="flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-2"
        >
          <p className="min-w-0 text-sm">
            <span className="font-medium">Saved key</span>{" "}
            <span className="font-mono text-muted-foreground tabular-nums">
              {maskOwnKey(ownKey.key)}
            </span>
            <span className="block text-xs text-muted-foreground">
              {ownKey.remember ? "Remembered on this device" : "Kept for this tab only"}
            </span>
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            data-testid="assistant-own-key-remove"
            disabled={checking}
            onClick={() => {
              assistantUiStore.getState().removeOwnKey();
              assistantUiStore.getState().setOwnKeyDialogOpen(false);
            }}
          >
            Remove key
          </Button>
        </div>
      )}

      <form
        id={`${inputId}-form`}
        onSubmit={(event) => void save(event)}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={inputId}>{ownKey ? "Replace with a new key" : "Gemini API key"}</Label>
          <Input
            ref={inputRef}
            id={inputId}
            type="password"
            value={value}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your key"
            aria-invalid={error ? true : undefined}
            aria-describedby={statusId}
            data-testid="assistant-own-key-input"
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
          />
          <div id={statusId} aria-live="polite">
            {error && (
              <p
                role="alert"
                data-testid="assistant-own-key-error"
                className="text-xs text-destructive"
              >
                {error}
              </p>
            )}
            {notice && (
              <p data-testid="assistant-own-key-notice" className="text-xs text-foreground">
                {notice}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Switch
            id={rememberId}
            checked={remember}
            onCheckedChange={setRemember}
            data-testid="assistant-own-key-remember"
            className="mt-0.5"
          />
          <Label htmlFor={rememberId} className="flex flex-col items-start gap-0.5 font-normal">
            <span>Remember on this device</span>
            <span className="text-xs text-muted-foreground">
              Otherwise it&apos;s forgotten when you close this tab. Signing out always forgets it.
            </span>
          </Label>
        </div>

        <div className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Get a free key</p>
          <ol className="flex list-decimal flex-col gap-1 pl-4 marker:text-muted-foreground/70">
            <li>
              Open{" "}
              <a
                href={AI_STUDIO_KEYS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 text-foreground underline underline-offset-2 hover:text-primary"
              >
                Google AI Studio
                <ExternalLink className="size-3" aria-hidden="true" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>{" "}
              and sign in with your Google account.
            </li>
            <li>Click Create API key and choose a project.</li>
            <li>Copy the key and paste it here.</li>
          </ol>
          <p>Tip: in the Google Cloud console, restrict the key to the Generative Language API.</p>
        </div>

        <ul className="flex list-disc flex-col gap-1 pl-4 text-xs text-muted-foreground marker:text-muted-foreground/60">
          <li>
            The key stays in your browser and is sent only with your assistant requests. Artikin
            never stores it.
          </li>
          <li>
            Requests count against your key and fall under your Google account&apos;s terms. On the
            free tier Google may use them to improve its products.
          </li>
        </ul>
      </form>

      <DialogFooter>
        <Button type="button" variant="ghost" disabled={checking} onClick={close}>
          {notice ? "Done" : "Cancel"}
        </Button>
        <Button
          type="submit"
          form={`${inputId}-form`}
          disabled={checking || !value.trim()}
          data-testid="assistant-own-key-save"
        >
          {checking ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
          {checking ? "Checking…" : "Check and save"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
