"use client";

/**
 * Account model library — state and entry points (S8, ADR-073). Signed-in users can keep a private
 * copy of a model in their account (S3's `/api/models`), so it opens on their other devices. This
 * module is small and synchronous; the API client and the transfers load on first use
 * (`cloud/cloud-library.ts`). Guests and signed-out visitors never cause a request: the auth hint
 * cookie decides first.
 */

import { createStore, useStore } from "zustand";

import { hasAuthHint } from "@/lib/auth/auth-hint";
import type { CloudModel, ModelCloudLimits, ModelCloudUsage } from "@/lib/model-cloud/contract";
import { formatModelSize } from "@/lib/model-import/format";

/**
 * `unknown`: not asked yet; `signed-out`: no account (guests); `enabled` / `disabled`: what the
 * server said; `error`: the list couldn't be read (the feature stays hidden, the message is kept).
 */
export type CloudAvailability = "unknown" | "signed-out" | "enabled" | "disabled" | "error";

export type UploadStatus =
  { state: "uploading"; progress: number | null } | { state: "failed"; message: string };

export interface CloudLibraryState {
  availability: CloudAvailability;
  /** A list request is running. */
  loading: boolean;
  error: string | null;
  /** Models kept in the account (complete uploads only), by id. */
  models: Record<string, CloudModel>;
  usage: ModelCloudUsage | null;
  limits: ModelCloudLimits | null;
  /** Running or failed uploads from this page, by model id. */
  uploads: Record<string, UploadStatus>;
}

const INITIAL: CloudLibraryState = {
  availability: "unknown",
  loading: false,
  error: null,
  models: {},
  usage: null,
  limits: null,
  uploads: {},
};

export const cloudLibrary = createStore<CloudLibraryState>()(() => ({ ...INITIAL }));

export function useCloudLibrary<T>(selector: (state: CloudLibraryState) => T): T {
  return useStore(cloudLibrary, selector);
}

/** The auth hint cookie says signed in (no request). */
export function isSignedIn(): boolean {
  return typeof document !== "undefined" && hasAuthHint(document.cookie);
}

/** Forgets the account's models (signed out, the session ended, or a test). */
export function resetCloudLibrary(availability: CloudAvailability = "unknown"): void {
  cloudLibrary.setState({ ...INITIAL, availability });
}

const load = () => import("./cloud/cloud-library");
let listing: Promise<void> | null = null;

/** Reads the account's list again (signed in only; one request at a time). */
export function refreshCloudLibrary(): Promise<void> {
  if (!isSignedIn()) {
    if (cloudLibrary.getState().availability !== "signed-out") resetCloudLibrary("signed-out");
    return Promise.resolve();
  }
  listing ??= load()
    .then((m) => m.refreshList())
    .finally(() => {
      listing = null;
    });
  return listing;
}

/** Reads the account's list once per page (signed in only); later calls reuse it. */
export function ensureCloudLibrary(): Promise<void> {
  const { availability } = cloudLibrary.getState();
  if (isSignedIn() && (availability === "enabled" || availability === "disabled"))
    return Promise.resolve();
  return refreshCloudLibrary();
}

export const isCloudEnabled = (state: CloudLibraryState = cloudLibrary.getState()): boolean =>
  state.availability === "enabled";

/** The account keeps a complete copy of the model. */
export const isInAccount = (
  id: string,
  state: CloudLibraryState = cloudLibrary.getState(),
): boolean => state.availability === "enabled" && state.models[id] !== undefined;

/**
 * Why a new file of `size` bytes can't be kept in the account, judged from the limits the list
 * reported (the server still decides), or null when it fits.
 */
export function accountRoomProblem(
  size: number,
  state: CloudLibraryState = cloudLibrary.getState(),
): string | null {
  const { limits, usage } = state;
  if (!limits || !usage) return null;
  if (!limits.models || !limits.bytes || !limits.fileBytes || !limits.uploadsPerMonth) {
    return "Your account can't keep new models right now.";
  }
  if (size > limits.fileBytes) {
    return `This file is ${formatModelSize(size)}; your account keeps files up to ${formatModelSize(limits.fileBytes)}.`;
  }
  if (usage.models >= limits.models) {
    return `Your account already keeps ${limits.models} models. Delete one in Saved models to make room.`;
  }
  if (usage.bytes + size > limits.bytes) {
    return `Your account has ${formatModelSize(Math.max(0, limits.bytes - usage.bytes))} left and this file is ${formatModelSize(size)}. Delete a model in Saved models to make room.`;
  }
  if (usage.uploadsThisMonth >= limits.uploadsPerMonth) {
    return `You've used this month's ${limits.uploadsPerMonth} uploads; more are possible from ${new Date(usage.resetsAt).toLocaleDateString()}.`;
  }
  return null;
}

/** "2 of 5 models · 120 MB of 400 MB" (null until the list is known). */
export function accountUsageLabel(
  state: CloudLibraryState = cloudLibrary.getState(),
): string | null {
  const { limits, usage } = state;
  if (!limits || !usage) return null;
  return `${usage.models} of ${limits.models} models · ${formatModelSize(usage.bytes)} of ${formatModelSize(limits.bytes)}`;
}

/**
 * Starts (or retries) keeping a model of this device in the account: reserve, upload, complete.
 * Progress and failures show in `uploads`; resolves to whether the account has the model now.
 * `file`: the picked file right after an import (else the stored copy is sent).
 */
export function keepModelInAccount(id: string, file?: Blob): Promise<boolean> {
  return load().then((m) => m.keepInAccount(id, file));
}

/** Deletes the account's copy (other devices then show the mannequin); throws with a message. */
export function deleteModelFromAccount(id: string): Promise<void> {
  return load().then((m) => m.deleteFromAccount(id));
}

const KEEP_COPY_KEY = "artikin:model-copy:v1";

/** Whether this device keeps a copy in the account by default (on unless the user unticked it). */
export function keepCopyPreference(): boolean {
  try {
    return window.localStorage.getItem(KEEP_COPY_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setKeepCopyPreference(on: boolean): void {
  try {
    window.localStorage.setItem(KEEP_COPY_KEY, on ? "on" : "off");
  } catch {
    // Storage blocked: the choice applies to this page only.
  }
}
