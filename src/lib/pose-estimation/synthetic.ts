/**
 * Synthetic detections: a posed figure's keypoints seen through a camera, as a `DetectedPose`
 * (source "test"), with optional detector-like noise and dropped points. The fitter's round-trip
 * tests and the development harness use it; it also documents the contract's conventions in code.
 */

import { HUMAN_BONE_NAMES, type HumanBoneName } from "@/lib/mannequin/bones";
import { forwardKinematics, rootQuatFromOrientation } from "@/lib/mannequin/kinematics";
import type { Pose } from "@/lib/mannequin/pose-math";
import type { SkeletonLayout } from "@/lib/mannequin/proportions";
import {
  type Quat,
  type Vec3,
  quatConjugate,
  quatFromAxisAngle,
  quatFromBasis,
  quatMultiply,
  quatRotateVec3,
  vecCross,
  vecDot,
  vecSub,
} from "@/lib/mannequin/quat";

import { directionFromAngles, viewLabelFor } from "./camera";
import {
  DETECTED_POSE_LIMITS,
  DETECTED_POSE_VERSION,
  type DetectedKeypoints,
  type DetectedPose,
  type DetectedPoseView,
  KEYPOINT_NAMES,
  type KeypointName,
} from "./keypoints";
import { keypointPositions } from "./landmarks";
import { unit } from "./math";

export interface SyntheticCamera {
  /** Degrees around the figure: 0 = in front, +90 = on the figure's left. */
  azimuth: number;
  /** Degrees, + = above, looking down. */
  elevation: number;
  /** Degrees about the viewing axis (a tilted camera), default 0. */
  roll?: number;
  /** Perspective camera distance in metres; default: framed to `fill` with `fov`. Ignored when orthographic. */
  distance?: number;
  /** Vertical field of view, degrees (default 40). */
  fov?: number;
  /** Weak-perspective (orthographic) projection instead of a perspective camera. */
  orthographic?: boolean;
}

export interface SyntheticOptions {
  image?: { width: number; height: number };
  /** Share of the image height the figure spans (default 0.8). */
  fill?: number;
  /** 2D noise σ, × the figure's height in the image (e.g. 0.015). */
  noise?: number;
  /** Depth noise σ, × the figure's height in the image (detector depth is coarse, e.g. 0.06). */
  depthNoise?: number;
  /** Include the `z` depth hints (default true). */
  depth?: boolean;
  /** Probability of dropping each keypoint (deterministic per seed). */
  dropRate?: number;
  /** Keypoints always dropped. */
  drop?: readonly KeypointName[];
  seed?: number;
  /** View label; default derived from the camera like a detector would, `null` = none. */
  view?: DetectedPoseView | null;
  hands?: DetectedPose["hands"];
  grounded?: boolean;
}

export interface SyntheticDetection {
  detection: DetectedPose;
  /** True joint positions in the camera frame (x right, y up, z toward the camera), root at the origin. */
  joints: Record<HumanBoneName, Vec3>;
  /** True figure-to-camera rotation. */
  rootQuaternion: Quat;
  /** True direction from the figure toward the camera, figure heading frame. */
  viewDirection: Vec3;
  /** Image widths per metre at the hips' depth (the fitter's `camera.scale`). */
  scale: number;
}

/** Deterministic PRNG (mulberry32), uniform in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  const u = Math.max(1e-12, random());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

/**
 * Projects a figure posed with `pose` and hips `orientation` `[pitch, yaw, roll]` (degrees; the
 * yaw only turns the figure relative to the camera's azimuth reference) into a detection.
 */
export function synthesizeDetection(
  layout: Readonly<SkeletonLayout>,
  pose: Readonly<Pose>,
  orientation: Readonly<Vec3>,
  camera: Readonly<SyntheticCamera>,
  options: SyntheticOptions = {},
): SyntheticDetection {
  const width = options.image?.width ?? 768;
  const height = options.image?.height ?? 1024;
  const fill = options.fill ?? 0.8;
  const random = seededRandom(options.seed ?? 1);
  const figure = rootQuatFromOrientation(orientation);
  const fk = forwardKinematics(layout, pose, { position: [0, 0, 0], quaternion: figure });
  const points = keypointPositions(layout, fk);

  // Camera basis (scene frame): z toward the camera, x right, y up; then the camera roll. The azimuth
  // is measured from the figure's facing.
  const heading = rootQuatFromOrientation([0, orientation[1], 0]);
  const toward = directionFromAngles(camera.azimuth, camera.elevation);
  const z = quatRotateVec3(heading, toward);
  let x = unit(vecCross([0, 1, 0], z)) ?? ([1, 0, 0] as Vec3);
  let y = vecCross(z, x);
  if (camera.roll) {
    const r = quatFromAxisAngle(z, (camera.roll * Math.PI) / 180);
    x = quatRotateVec3(r, x);
    y = quatRotateVec3(r, y);
  }
  const toCamera = quatConjugate(quatFromBasis(x, y, z));
  const names = KEYPOINT_NAMES;
  const centre: Vec3 = [0, 0, 0];
  for (const name of names) for (let i = 0; i < 3; i++) centre[i] += points[name][i] / names.length;
  const local = (p: Readonly<Vec3>): Vec3 => {
    const d = vecSub(p, centre);
    return [vecDot(d, x), vecDot(d, y), vecDot(d, z)];
  };
  const cam = Object.fromEntries(names.map((name) => [name, local(points[name])])) as Record<KeypointName, Vec3>;
  const xs = names.map((n) => cam[n][0]);
  const ys = names.map((n) => cam[n][1]);
  const zs = names.map((n) => cam[n][2]);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const spanZ = Math.max(...zs) - Math.min(...zs);
  const aspect = width / height;
  const tanHalf = Math.tan((((camera.fov ?? 40) / 2) * Math.PI) / 180);
  const focal = height / 2 / tanHalf;
  const distance =
    camera.distance ?? Math.max(spanY / (2 * tanHalf * fill), spanX / (2 * tanHalf * fill * aspect)) + spanZ / 2;
  const orthoScale = (fill * height) / Math.max(spanY, spanX / aspect, 1e-6);
  const project = (c: Readonly<Vec3>): { u: number; v: number; k: number } => {
    const k = camera.orthographic ? orthoScale : focal / Math.max(1e-3, distance - c[2]);
    return { u: width / 2 + k * c[0], v: height / 2 - k * c[1], k };
  };
  const projected = Object.fromEntries(names.map((name) => [name, project(cam[name])])) as Record<
    KeypointName,
    { u: number; v: number; k: number }
  >;
  const vs = names.map((n) => projected[n].v);
  const figurePx = Math.max(...vs) - Math.min(...vs);
  const hipZ = (cam.leftHip[2] + cam.rightHip[2]) / 2;
  const hipK = project([0, 0, hipZ]).k;

  const noise = options.noise ?? 0;
  const depthNoise = options.depthNoise ?? 0;
  const drop = new Set(options.drop ?? []);
  const keypoints: DetectedKeypoints = {};
  for (const name of names) {
    const { u, v } = projected[name];
    const px = u / width + (noise * figurePx * gaussian(random)) / width;
    const py = v / height + (noise * figurePx * gaussian(random)) / height;
    const pz = (-(cam[name][2] - hipZ) * hipK) / width + (depthNoise * figurePx * gaussian(random)) / width;
    const confidence = 0.6 + 0.4 * random();
    const dropped = drop.has(name) || random() < (options.dropRate ?? 0);
    const { min, max } = DETECTED_POSE_LIMITS.coordinate;
    if (dropped || px < min || px > max || py < min || py > max) continue;
    keypoints[name] = {
      x: px,
      y: py,
      ...(options.depth === false ? {} : { z: Math.max(-DETECTED_POSE_LIMITS.depth, Math.min(DETECTED_POSE_LIMITS.depth, pz)) }),
      confidence,
    };
  }

  const view = options.view === undefined ? viewLabelFor(camera.azimuth, camera.elevation) : options.view;
  const detection: DetectedPose = {
    version: DETECTED_POSE_VERSION,
    source: "test",
    image: { width, height },
    keypoints,
    ...(view ? { view } : {}),
    ...(options.hands ? { hands: options.hands } : {}),
    ...(options.grounded === undefined ? {} : { grounded: options.grounded }),
  };
  const joints = Object.fromEntries(
    HUMAN_BONE_NAMES.map((b) => {
      const d = vecSub(fk.positions[b], fk.positions.hips);
      return [b, [vecDot(d, x), vecDot(d, y), vecDot(d, z)] as Vec3];
    }),
  ) as Record<HumanBoneName, Vec3>;
  return {
    detection,
    joints,
    rootQuaternion: quatMultiply(toCamera, figure),
    viewDirection: toward,
    scale: hipK / width,
  };
}
