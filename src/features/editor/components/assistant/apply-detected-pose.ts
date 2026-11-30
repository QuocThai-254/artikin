import { resolveFigureModel } from "@/lib/model-import/figure-model";
import { applyHandPresetToPose } from "@/lib/mannequin/pose-math";
import { getBodyPreset } from "@/lib/mannequin/presets/body";
import { FIGURE_PRESET_VERSION, type FigurePresetData } from "@/lib/mannequin/presets/figure-preset";
import { DEFAULT_HAND_PRESET } from "@/lib/mannequin/presets/hand";
import type { Vec3 } from "@/lib/mannequin/quat";
import { type DetectedPose, type PoseFitResult, fitPoseFromKeypoints } from "@/lib/pose-estimation";
import type { SceneMannequin } from "@/lib/scene";

import type { EditorStore } from "../../store/editor-store";
import { canEditPose, canMoveCamera } from "../../store/guards";

/**
 * From a pose the assistant read in a photo to the scene (PROJECT F16, ARCHITECTURE §9.12–§9.13):
 * S2's fitter turns the keypoints into a `PosePreset` for one figure's skeleton, which the store
 * applies as one undo step behind the pose lock; the photo's camera angle can be matched behind the
 * view lock.
 */

/** Body of a figure added from a photo: the default faceless mannequin. */
export const PHOTO_FIGURE_BODY_ID = "classic-wooden";
export const PHOTO_FIGURE_NAME = "Pose from photo";

type FigureShape = Pick<SceneMannequin, "presetId" | "proportions" | "model">;

const photoFigureShape = (): FigureShape => ({ presetId: PHOTO_FIGURE_BODY_ID, proportions: {} });

/** Fits the detected keypoints to a figure's skeleton (its body preset, proportions or imported model). */
export function fitDetectedPose(detected: DetectedPose, figure: FigureShape | null): PoseFitResult {
  return fitPoseFromKeypoints(detected, resolveFigureModel(figure ?? photoFigureShape()).layout, {
    id: "photo-pose",
    name: PHOTO_FIGURE_NAME,
  });
}

/**
 * Moves the camera to the photo's angle around a figure (S2's `viewFigureFrom`: frames the figure
 * head to toe). Returns false while the view lock is on (the store shows its "View locked" notice).
 */
export function matchPhotoCamera(store: EditorStore, mannequinId: string, viewDirection: Readonly<Vec3>): boolean {
  const state = store.getState();
  const movable = canMoveCamera(state.scene);
  state.viewFigureFrom(mannequinId, [...viewDirection], true);
  return movable;
}

export type DetectedPoseApplyResult = "applied" | "locked" | "missing";

/** Applies a fit to a figure: one undo step, keeping its place and heading. */
export function applyFittedPose(store: EditorStore, mannequinId: string, fit: PoseFitResult, options: { matchCamera?: boolean } = {}): DetectedPoseApplyResult {
  const state = store.getState();
  if (!state.scene.mannequins.some((m) => m.id === mannequinId)) return "missing";
  if (!canEditPose(state.scene, mannequinId)) {
    // The store refuses with its usual lock notice.
    state.applyPosePreset(mannequinId, fit.preset);
    return "locked";
  }
  state.applyPosePreset(mannequinId, fit.preset);
  if (options.matchCamera) matchPhotoCamera(store, mannequinId, fit.viewDirection);
  return "applied";
}

/** The figure document for a new figure in this pose (fingers relaxed unless the photo showed them). */
export function photoFigureData(fit: PoseFitResult): FigurePresetData {
  const body = getBodyPreset(PHOTO_FIGURE_BODY_ID);
  const { preset } = fit;
  const pose = preset.includesHands ? preset.pose : applyHandPresetToPose({ ...preset.pose }, DEFAULT_HAND_PRESET, "both");
  const grounded = preset.grounded ?? true;
  const orientation = preset.hips?.orientation ?? [0, 0, 0];
  const height = preset.hips?.height;
  return {
    version: FIGURE_PRESET_VERSION,
    body: { presetId: body.id, proportions: { ...body.proportions }, material: { ...body.material } },
    pose: { pose, hips: !grounded && height !== undefined ? { orientation, height } : { orientation }, grounded },
  };
}

/**
 * Adds a figure in the photo's pose (one undo step; refused with the store's notice at the
 * 8-figure limit). `fit` must come from `fitDetectedPose(detected, null)` (the new figure's body).
 * Returns the new figure's id.
 */
export function addFigureFromFit(store: EditorStore, fit: PoseFitResult, options: { matchCamera?: boolean } = {}): string | null {
  const id = store.getState().addFigureFromPreset(photoFigureData(fit), PHOTO_FIGURE_NAME);
  if (id && options.matchCamera) matchPhotoCamera(store, id, fit.viewDirection);
  return id;
}
