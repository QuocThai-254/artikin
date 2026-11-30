/**
 * Where each detected keypoint sits on an Artikin skeleton: a bone and a point in that bone's local
 * frame (rest frame: Y up, the figure faces +Z, the figure's left is +X). Joints are bone origins.
 * The face points, the heel, the big-toe tip and the thumb tip are surface points measured on the
 * procedural mesh; they scale with `layout.dims`, so they follow every body and imported layouts.
 */

import { type HumanBoneName, sideBoneName } from "@/lib/mannequin/bones";
import { type FkResult, bonePoint, forwardKinematics } from "@/lib/mannequin/kinematics";
import type { Pose } from "@/lib/mannequin/pose-math";
import type { SkeletonLayout } from "@/lib/mannequin/proportions";
import type { Vec3 } from "@/lib/mannequin/quat";

import { KEYPOINT_NAMES, type KeypointName } from "./keypoints";

export interface Landmark {
  bone: HumanBoneName;
  /** Point in the bone's local frame (metres). */
  local: Vec3;
}

export type KeypointLandmarks = Readonly<Record<KeypointName, Landmark>>;

/**
 * Face points relative to the head joint, in head heights, measured on the neutral face (ADR-061):
 * nose tip, eye (centre of the socket's surface) and ear canal, left side. x is scaled by the head
 * width and z by the head depth relative to the procedural head (0.74 and 0.88 head heights).
 */
const NOSE: Vec3 = [0, 0.02, 0.53];
const EYE: Vec3 = [0.125, 0.27, 0.44];
const EAR: Vec3 = [0.36, 0.2, 0];
const HEAD_WIDTH_RATIO = 0.74;
const HEAD_DEPTH_RATIO = 0.88;

const cache = new WeakMap<Readonly<SkeletonLayout>, KeypointLandmarks>();

function headPoint(layout: Readonly<SkeletonLayout>, point: Readonly<Vec3>, sign: 1 | -1): Landmark {
  const d = layout.dims;
  const hh = d.headHeight;
  return {
    bone: "head",
    local: [
      (sign * point[0] * d.headWidth) / HEAD_WIDTH_RATIO,
      point[1] * hh,
      (point[2] * d.headDepth) / HEAD_DEPTH_RATIO,
    ],
  };
}

/** Keypoint → skeleton landmark for one layout (cached per layout object). */
export function keypointLandmarks(layout: Readonly<SkeletonLayout>): KeypointLandmarks {
  const hit = cache.get(layout);
  if (hit) return hit;
  const d = layout.dims;
  const out = {} as Record<KeypointName, Landmark>;
  const joint = (bone: HumanBoneName): Landmark => ({ bone, local: [0, 0, 0] });
  out.nose = headPoint(layout, NOSE, 1);
  for (const side of ["left", "right"] as const) {
    const s = side === "left" ? 1 : -1;
    const b = (suffix: string) => sideBoneName(side, suffix);
    out[`${side}Eye`] = headPoint(layout, EYE, s);
    out[`${side}Ear`] = headPoint(layout, EAR, s);
    out[`${side}Shoulder`] = joint(b("UpperArm"));
    out[`${side}Elbow`] = joint(b("LowerArm"));
    out[`${side}Wrist`] = joint(b("Hand"));
    out[`${side}Index`] = joint(b("IndexProximal"));
    out[`${side}Pinky`] = joint(b("LittleProximal"));
    out[`${side}Thumb`] = { bone: b("ThumbDistal"), local: [0, -layout.lengths[b("ThumbDistal")], 0] };
    out[`${side}Hip`] = joint(b("UpperLeg"));
    out[`${side}Knee`] = joint(b("LowerLeg"));
    out[`${side}Ankle`] = joint(b("Foot"));
    // Back of the heel and the front of the big toe (medial side), measured on the foot mesh.
    out[`${side}Heel`] = { bone: b("Foot"), local: [0, -0.58 * d.foot.ankleHeight, -1.05 * d.foot.heel] };
    out[`${side}Toe`] = {
      bone: b("Toes"),
      local: [-s * 0.2 * d.toes.width, -0.15 * d.foot.ballHeight, 0.9 * d.toes.length],
    };
  }
  const landmarks = Object.freeze(
    Object.fromEntries(KEYPOINT_NAMES.map((name) => [name, out[name]])) as Record<KeypointName, Landmark>,
  );
  cache.set(layout, landmarks);
  return landmarks;
}

/** Position of one landmark after forward kinematics (same frame as `fk`). */
export function landmarkPosition(fk: Readonly<FkResult>, landmark: Readonly<Landmark>): Vec3 {
  return bonePoint(fk, landmark.bone, landmark.local);
}

/** Every keypoint's position on a posed figure (root at the origin unless `fk` says otherwise). */
export function keypointPositions(
  layout: Readonly<SkeletonLayout>,
  fkOrPose: Readonly<FkResult> | Readonly<Pose>,
): Record<KeypointName, Vec3> {
  const fk = "positions" in fkOrPose ? (fkOrPose as FkResult) : forwardKinematics(layout, fkOrPose as Pose);
  const landmarks = keypointLandmarks(layout);
  const out = {} as Record<KeypointName, Vec3>;
  for (const name of KEYPOINT_NAMES) out[name] = landmarkPosition(fk, landmarks[name]);
  return out;
}
