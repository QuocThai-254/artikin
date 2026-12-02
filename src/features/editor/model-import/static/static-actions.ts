"use client";

/** Static model actions shared by the import dialog, Saved models and the panel (ADR-074). */

import { initialPropScale } from "@/lib/model-import/static-model";
import type { MannequinModelRef, Vec3 } from "@/lib/scene";
import type { EditorStore } from "../../store/editor-store";

/** Adds a static model showing an imported file, at the file's own size when plausible (one undo step). */
export function addStaticModel(
  store: EditorStore,
  ref: MannequinModelRef,
  size: Vec3,
): string | null {
  return store.getState().addProp({ model: ref, size, scale: initialPropScale(size) });
}

/** Shows another file on a static model, keeping its height in the scene; false when it is locked. */
export function replacePropModel(
  store: EditorStore,
  propId: string,
  ref: MannequinModelRef,
  size: Vec3,
): boolean {
  return store.getState().setPropModel(propId, ref, size);
}
