"use client";

import { useMemo, useSyncExternalStore } from "react";
import { getImportedFigureModelsVersion, subscribeImportedFigureModels } from "@/lib/model-import/figure-model";
import { type SceneScale, parseSceneScaleKey, sceneScale, sceneScaleKey } from "../lib/scene-scale";
import { useEditor } from "../store/context";

/**
 * The scene scale (ARCHITECTURE §9.14) of the editor's scene: re-renders only when it changes, also
 * when a figure's imported model finishes loading on this device.
 */
export function useSceneScale(): SceneScale {
  const models = useSyncExternalStore(subscribeImportedFigureModels, getImportedFigureModelsVersion, getImportedFigureModelsVersion);
  // The selector reads the model registry too (through `resolveFigureModel`): it depends on `models`.
  const key = useEditor((s) => (models >= 0 ? sceneScaleKey(sceneScale(s.scene)) : ""));
  return useMemo(() => parseSceneScaleKey(key), [key]);
}
