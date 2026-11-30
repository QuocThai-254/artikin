/**
 * Camera conventions shared by the pose fitter, the synthetic detections and the editor.
 *
 * - Camera frame (fitting): x right, y up, z toward the camera, like three.js view space.
 * - Azimuth of a camera around the subject: degrees, 0 = in front of the subject, +90 = on the
 *   subject's left. Elevation: degrees, + = above (looking down).
 * - A figure's heading frame: the scene frame turned by the figure's heading (yaw) only, so its +Z is
 *   the direction the figure faces on the floor. `PoseFitResult.viewDirection` is expressed in it.
 */

import { DEG2RAD, type Vec3 } from "@/lib/mannequin/quat";

import type { DetectedPoseView } from "./keypoints";

/** Camera azimuth for the horizontal view labels. */
export const VIEW_AZIMUTH: Readonly<Partial<Record<DetectedPoseView, number>>> = {
  front: 0,
  "front-left": 45,
  left: 90,
  "back-left": 135,
  back: 180,
  "back-right": -135,
  right: -90,
  "front-right": -45,
};

/** Assumed camera elevation for a view label: high-angle and low-angle shots, else level. */
export function viewElevation(view: DetectedPoseView | undefined): number {
  if (view === "above") return 40;
  if (view === "below") return -25;
  return 0;
}

/** The view label a detector would give a camera at this azimuth and elevation (degrees). */
export function viewLabelFor(azimuth: number, elevation: number): DetectedPoseView {
  if (elevation >= 30) return "above";
  if (elevation <= -30) return "below";
  const labels: DetectedPoseView[] = [
    "front",
    "front-left",
    "left",
    "back-left",
    "back",
    "back-right",
    "right",
    "front-right",
  ];
  const step = Math.round((((azimuth % 360) + 360) % 360) / 45) % 8;
  return labels[step];
}

/** Unit direction from the subject toward a camera at this azimuth and elevation (heading frame). */
export function directionFromAngles(azimuth: number, elevation: number): Vec3 {
  const a = azimuth * DEG2RAD;
  const e = elevation * DEG2RAD;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
}

/**
 * Scene-space direction of a heading-frame direction for a figure whose heading (scene
 * `transform.rotation[1]`) is `headingDeg`: a rotation about the vertical axis.
 */
export function headingFrameToWorld(direction: Readonly<Vec3>, headingDeg: number): Vec3 {
  const h = headingDeg * DEG2RAD;
  const c = Math.cos(h);
  const s = Math.sin(h);
  return [c * direction[0] + s * direction[2], direction[1], -s * direction[0] + c * direction[2]];
}
