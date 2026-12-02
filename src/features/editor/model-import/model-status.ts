"use client";

/**
 * Per-model status on this device (S8): loading · downloading (from the account) · ready ·
 * missing · error. No three.js.
 */

import { useSyncExternalStore } from "react";

export type ModelLoadState = "loading" | "downloading" | "ready" | "missing" | "error";

export interface ModelStatus {
  state: ModelLoadState;
  message?: string;
  /** `downloading`: share done, 0…1 (null: size unknown). */
  progress?: number | null;
  /** `missing`: the account has a copy (e.g. its download was cancelled) — offer "Download". */
  inAccount?: boolean;
  /** `error`: a download from the account failed — offer "Try again". */
  retry?: boolean;
}

const statuses = new Map<string, ModelStatus>();
const listeners = new Set<() => void>();

const same = (a: ModelStatus, b: ModelStatus) =>
  a.state === b.state &&
  a.message === b.message &&
  a.progress === b.progress &&
  a.inAccount === b.inAccount &&
  a.retry === b.retry;

export function setModelStatus(id: string, status: ModelStatus): void {
  const current = statuses.get(id);
  if (current && same(current, status)) return;
  statuses.set(id, status);
  for (const listener of listeners) listener();
}

export function getModelStatus(id: string): ModelStatus | undefined {
  return statuses.get(id);
}

export function subscribeModelStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useModelStatus(id: string | undefined): ModelStatus | undefined {
  return useSyncExternalStore(
    subscribeModelStatus,
    () => (id ? statuses.get(id) : undefined),
    () => undefined,
  );
}
