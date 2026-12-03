"use client";

/**
 * The viewport scale handle of a selected static model (Move tool, ADR-075): S2's
 * `UniformScaleHandle` with a static-model target. It edits what the panel's Size field edits —
 * the reference side (height, or the largest side when flat) — through `setPropTransform`, so the
 * model scales about its pivot (the bottom centre of its box) exactly as with the field.
 */

import { useMemo } from "react";

import {
  propHighestPoint,
  propReferenceSize,
  referenceSizeRange,
  scaleForReferenceSize,
} from "@/lib/model-import/static-model";
import { SCENE_BOUNDS, type SceneProp, type Vec3 } from "@/lib/scene";
import { type UniformScaleTarget, UniformScaleHandle } from "../../scene/uniform-scale-handle";
import { useEditor, useEditorStore } from "../../store/context";
import type { EditorStore } from "../../store/editor-store";
import { canEditProp } from "../../store/guards";
import { LOCKED_PROP_NOTICE } from "./static-models";

/** The handle sits over the top of the model's turned box; the model scales about its pivot. */
export function propScaleFrame(p: SceneProp): { top: Vec3; pivot: Vec3 } {
  const [x, y, z] = p.transform.position;
  const top = y + propHighestPoint(p.size, p.transform.scale, p.transform.rotation);
  return { top: [x, top, z], pivot: [x, y, z] };
}

function propScaleTarget(store: EditorStore, propId: string): UniformScaleTarget {
  const prop = () => store.getState().scene.props.find((p) => p.id === propId);
  return {
    frame: () => {
      const p = prop();
      return p ? propScaleFrame(p) : null;
    },
    size: () => {
      const p = prop();
      return p ? propReferenceSize(p.size, p.transform.scale) : 1;
    },
    // Live: replacing the file changes the model's proportions, and so the range of its side.
    get min() {
      const p = prop();
      return p ? referenceSizeRange(p.size).min : SCENE_BOUNDS.propSize.min;
    },
    get max() {
      const p = prop();
      return p ? referenceSizeRange(p.size).max : SCENE_BOUNDS.propSize.max;
    },
    editable: () => canEditProp(store.getState().scene, propId),
    lockedNotice: () =>
      store.getState().scene.lock.pose ? "Pose locked — unlock to edit" : LOCKED_PROP_NOTICE,
    apply: (meters) => {
      const p = prop();
      if (p)
        store.getState().setPropTransform(propId, { scale: scaleForReferenceSize(p.size, meters) });
    },
  };
}

/** A selected static model's scale handle; grey and explaining the lock while it can't be edited. */
export function PropScaleHandle({ propId }: { propId: string }) {
  const store = useEditorStore();
  const locked = useEditor((s) => !canEditProp(s.scene, propId));
  const target = useMemo(() => propScaleTarget(store, propId), [store, propId]);
  return <UniformScaleHandle target={target} locked={locked} />;
}
