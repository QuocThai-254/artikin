"use client";

/**
 * Read-only E2E / development hook `window.__artikinModelImport` (S8), installed only when
 * `NEXT_PUBLIC_E2E === "1"` or in development, like the editor's `window.__artikin`.
 */

import { forwardKinematics, rootTransformOf } from "@/lib/mannequin/kinematics";
import {
  figureBaseHeight,
  figureHeight,
  figureScaleFactor,
  resolveFigureModel,
} from "@/lib/model-import/figure-model";
import type { EditorStore } from "../store/editor-store";
import { getModelAsset } from "./assets";
import { cloudLibrary } from "./cloud-state";
import { getModelStatus } from "./model-status";
import { getStaticModelAsset, staticStatusKey } from "./static/static-assets";

/** A figure's size as the editor uses it (ADR-075). */
export interface FigureSizeReading {
  /** The figure's `modelHeight` (meters), or null at the file's own height. */
  modelHeight: number | null;
  /** Height of the model without `modelHeight`: the file's own, or the mannequin standing in. */
  baseHeight: number;
  /** Uniform factor applied to the model (1 without `modelHeight`). */
  factor: number;
  /** Height shown, in meters. */
  height: number;
  /** Joint positions in world meters (kinematics of `resolveFigureModel`, what the editor uses). */
  joints: Record<string, [number, number, number]>;
}

export interface ModelImportTestHook {
  /** Status of a model on this device (`loading`, `downloading`, `ready`, `missing`, `error`) or null. */
  status: (id: string) => string | null;
  /** Summary of a loaded model: format, height (m), missing optional bones and driven node count. */
  asset: (
    id: string,
  ) => { format: string; height: number; missingBones: string[]; drivenNodes: number } | null;
  /** Status of a file loaded as a static model (ADR-074), like `status`, or null. */
  staticStatus: (id: string) => string | null;
  /** Summary of a loaded static model: format, bounding-box size (file units), triangles. */
  staticAsset: (id: string) => { format: string; size: number[]; triangles: number } | null;
  /** The account library as this page knows it: availability, kept model ids, uploads by id. */
  cloud: () => { availability: string; models: string[]; uploads: Record<string, string> };
  /** A figure's model height, factor and joints (ADR-075), or null without that figure. */
  figure: (mannequinId: string) => FigureSizeReading | null;
}

export function installModelImportTestHook(store: EditorStore): () => void {
  const hook: ModelImportTestHook = {
    status: (id) => getModelStatus(id)?.state ?? null,
    asset: (id) => {
      const asset = getModelAsset(id);
      if (!asset) return null;
      return {
        format: asset.format,
        height: asset.figureModel.layout.dims.height,
        missingBones: [...asset.missingBones],
        drivenNodes: asset.plan.bones.length,
      };
    },
    staticStatus: (id) => getModelStatus(staticStatusKey(id))?.state ?? null,
    staticAsset: (id) => {
      const asset = getStaticModelAsset(id);
      return asset
        ? { format: asset.format, size: [...asset.size], triangles: asset.triangles }
        : null;
    },
    cloud: () => {
      const state = cloudLibrary.getState();
      return {
        availability: state.availability,
        models: Object.keys(state.models).sort(),
        uploads: Object.fromEntries(Object.entries(state.uploads).map(([id, u]) => [id, u.state])),
      };
    },
    figure: (mannequinId) => {
      const m = store.getState().scene.mannequins.find((x) => x.id === mannequinId);
      if (!m) return null;
      const fk = forwardKinematics(
        resolveFigureModel(m).layout,
        m.pose,
        rootTransformOf(m.transform),
      );
      return {
        modelHeight: m.modelHeight ?? null,
        baseHeight: figureBaseHeight(m),
        factor: figureScaleFactor(m),
        height: figureHeight(m),
        joints: Object.fromEntries(
          Object.entries(fk.positions).map(([bone, p]) => [bone, [p[0], p[1], p[2]]]),
        ),
      };
    },
  };
  const w = window as unknown as { __artikinModelImport?: ModelImportTestHook };
  w.__artikinModelImport = hook;
  return () => {
    if (w.__artikinModelImport === hook) delete w.__artikinModelImport;
  };
}
