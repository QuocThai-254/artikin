/**
 * Figure model resolution for imported models (S8). Pure TypeScript, no three.js: the editor store
 * (grounding), IK, the test hook and the camera all ask `resolveFigureModel(m)` for a figure's
 * skeleton layout and grounding geometry. While a figure's imported model is loaded on this device
 * its exact layout (joint positions measured on the model) is returned; otherwise — no model, still
 * loading, or the file is missing on this device — the procedural mannequin's model. A figure's
 * `modelHeight` (ADR-075) scales either uniformly, so everything downstream works in world meters.
 */

import { type FigureModel, getFigureModel } from "@/lib/mannequin/figure-model";
import type { SceneMannequin } from "@/lib/scene";

import { scaleFigureModel } from "./figure-scale";

/** What decides a figure's model: its body, its imported model and that model's height. */
export type FigureShape = Pick<SceneMannequin, "presetId" | "proportions" | "model" | "modelHeight">;

const importedModels = new Map<string, FigureModel>();
const listeners = new Set<() => void>();
let version = 0;

/** Scaled copies kept per unscaled model, most recent last (a height drag makes one per step). */
const SCALED_PER_MODEL = 4;
const scaledModels = new WeakMap<FigureModel, Map<number, FigureModel>>();

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

/** Makes an analysed model available to `resolveFigureModel` (client side, after loading). */
export function registerImportedFigureModel(id: string, model: FigureModel): void {
  if (importedModels.get(id) === model) return;
  importedModels.set(id, model);
  emit();
}

export function unregisterImportedFigureModel(id: string): void {
  if (importedModels.delete(id)) emit();
}

export function getImportedFigureModel(id: string): FigureModel | undefined {
  return importedModels.get(id);
}

/** Change notifications (register/unregister); returns an unsubscribe function. */
export function subscribeImportedFigureModels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Increments on every registry change (for `useSyncExternalStore` snapshots). */
export function getImportedFigureModelsVersion(): number {
  return version;
}

/**
 * The figure's model at its own size: its imported model when one is referenced and loaded on this
 * device, else the procedural mannequin (`getFigureModel(presetId, proportions)`).
 */
export function unscaledFigureModel(m: Pick<SceneMannequin, "presetId" | "proportions" | "model">): FigureModel {
  if (m.model) {
    const imported = importedModels.get(m.model.id);
    if (imported) return imported;
  }
  return getFigureModel(m.presetId, m.proportions);
}

/**
 * Uniform factor that shows `base` (the model drawn for the figure, unscaled) at the figure's
 * `modelHeight` (ADR-075); 1 without a model height. The renderer passes the rig it draws.
 */
export function figureScaleFactorFor(m: Pick<SceneMannequin, "model" | "modelHeight">, base: FigureModel): number {
  if (!m.model || m.modelHeight === undefined) return 1;
  const factor = m.modelHeight / base.proportions.height;
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/** Uniform factor of the figure's model (ADR-075): `modelHeight` ÷ the base height; 1 without one. */
export function figureScaleFactor(m: FigureShape): number {
  return figureScaleFactorFor(m, unscaledFigureModel(m));
}

/**
 * Height in meters of the figure's model without its `modelHeight` (ADR-075): the file's own
 * height while the model is loaded on this device, else the procedural mannequin's.
 */
export function figureBaseHeight(m: FigureShape): number {
  return unscaledFigureModel(m).proportions.height;
}

/** The figure's standing height as shown, in meters (`modelHeight` when set). */
export function figureHeight(m: FigureShape): number {
  return m.model && m.modelHeight !== undefined ? m.modelHeight : figureBaseHeight(m);
}

function scaledModel(base: FigureModel, factor: number): FigureModel {
  if (factor === 1) return base;
  let byFactor = scaledModels.get(base);
  if (!byFactor) {
    byFactor = new Map();
    scaledModels.set(base, byFactor);
  }
  const hit = byFactor.get(factor);
  if (hit) {
    byFactor.delete(factor);
    byFactor.set(factor, hit);
    return hit;
  }
  const model = scaleFigureModel(base, factor);
  byFactor.set(factor, model);
  if (byFactor.size > SCALED_PER_MODEL) {
    const oldest = byFactor.keys().next().value;
    if (oldest !== undefined) byFactor.delete(oldest);
  }
  return model;
}

/**
 * The figure model to use for a scene figure (`unscaledFigureModel`), scaled uniformly to the
 * figure's `modelHeight` when it has one (ADR-075). Without a height it is the unscaled model itself.
 */
export function resolveFigureModel(m: FigureShape): FigureModel {
  const base = unscaledFigureModel(m);
  return scaledModel(base, figureScaleFactorFor(m, base));
}

/** True when the figure references a model that is loaded on this device. */
export function hasImportedFigureModel(m: Pick<SceneMannequin, "model">): boolean {
  return !!m.model && importedModels.has(m.model.id);
}
