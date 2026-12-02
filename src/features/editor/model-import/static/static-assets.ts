"use client";

/**
 * Loaded static models on this device (ADR-074): one asset per file id, shared by every static model
 * in the scene that shows that file (each draws a clone of its template). Their load status lives in
 * `model-status.ts` under `staticStatusKey(id)`, apart from the same file's status as a figure model.
 */

import { useSyncExternalStore } from "react";
import type { StaticModelAsset } from "./load-static-model";

const assets = new Map<string, StaticModelAsset>();
const listeners = new Set<() => void>();

/** Status key of a file loaded as a static model (`model-status.ts`). */
export const staticStatusKey = (id: string) => `static:${id}`;

function emit() {
  for (const listener of listeners) listener();
}

/** Scene objects re-render on the next React commit; dispose GPU resources only after that. */
function disposeLater(asset: StaticModelAsset) {
  setTimeout(() => asset.dispose(), 1000);
}

export function registerStaticModelAsset(asset: StaticModelAsset): void {
  const previous = assets.get(asset.id);
  if (previous === asset) return;
  assets.set(asset.id, asset);
  emit();
  if (previous) disposeLater(previous);
}

export function unregisterStaticModelAsset(id: string): void {
  const asset = assets.get(id);
  if (!asset) return;
  assets.delete(id);
  emit();
  disposeLater(asset);
}

export function getStaticModelAsset(id: string): StaticModelAsset | undefined {
  return assets.get(id);
}

/** Ids of the loaded static models (e.g. to free the ones no scene object uses any more). */
export function loadedStaticModelIds(): string[] {
  return [...assets.keys()];
}

export function subscribeStaticModelAssets(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The loaded static model for a file id, or `null` (no id, still loading, not on this device). */
export function useStaticModelAsset(modelId: string | undefined): StaticModelAsset | null {
  return useSyncExternalStore(
    subscribeStaticModelAssets,
    () => (modelId ? (assets.get(modelId) ?? null) : null),
    () => null,
  );
}
