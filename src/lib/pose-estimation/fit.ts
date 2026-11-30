/**
 * Pose from keypoints (ARCHITECTURE §9.12): fits an Artikin pose to a `DetectedPose` for one
 * skeleton layout (any body preset or an imported model). Pure, deterministic, no three.js.
 *
 * 1. Observations: keypoints in a camera frame (x right, y up, z toward the camera) in image-width
 *    units, weighted by confidence; left/right labels checked against the view label and the face.
 * 2. Scale and lift (weak perspective, after Taylor 2000): the scale s (image widths per metre)
 *    from the least foreshortened rigid segments; a segment of length L seen with length l has the
 *    relative depth ±√(L² − (l/s)²). Compact or foreshortened poses make that estimate too small,
 *    so the whole fit also runs from 1.15 × s.
 * 3. Initial poses: every depth sign is chosen among the candidates by the depth hints, the view
 *    label, facing cues (nose ahead of the ears, toes ahead of the heels), a posture prior and the
 *    range of motion; each bone is aimed at its segment (two-vector alignment) and converted to
 *    semantic angles (`quatToSemantic`). Missing hips and shoulders are predicted from their
 *    partner, ankles and wrists from the foot and the knuckles, elbows and knees by two-bone IK
 *    (several bend directions). The runner-up torso is a second start; the other options of each
 *    limb (and of both arms or both legs) are tried later on the refined pose.
 * 4. Refinement: damped Gauss-Newton (Levenberg-Marquardt) on the 2D reprojection error
 *    (perspective camera of unknown distance), the depth hints (low weight), a prior toward a
 *    relaxed pose and the view label's yaw, over the root orientation, scale, camera distance,
 *    translation and every observable DOF; sparse analytic Jacobians from `dofMotion`; each step
 *    clamped to the range of motion. The lowest final cost wins. Bones without keypoints stay
 *    neutral.
 * 5. Output: a `PosePreset` (its yaw toward the camera removed, so applying it keeps the figure's
 *    place and heading), the photo camera's direction in the figure's heading frame, diagnostics.
 *
 * Limits: one person; a level camera unless the view label says "above" or "below" (assumed 40° /
 * −25°); depth only as good as the detector's hints and the 2D foreshortening (without hints,
 * whole limbs can come out mirrored toward or away from the camera).
 */

import { type HumanBoneName, POSABLE_BONE_NAMES, type PosableBoneName, getBoneAncestors } from "@/lib/mannequin/bones";
import { type FkResult, forwardKinematics } from "@/lib/mannequin/kinematics";
import { type Pose, applyHandPresetToPose, isFingerBone } from "@/lib/mannequin/pose-math";
import { DEFAULT_HAND_PRESET, HAND_PRESETS } from "@/lib/mannequin/presets/hand";
import type { HandPreset, PosePreset } from "@/lib/mannequin/presets/types";
import type { SkeletonLayout } from "@/lib/mannequin/proportions";
import {
  DEG2RAD,
  RAD2DEG,
  type Quat,
  type Vec3,
  eulerFromQuat,
  quatConjugate,
  quatMultiply,
  quatNormalize,
  quatRotateVec3,
  vecCross,
  vecDot,
  vecLength,
  vecScale,
  vecSub,
} from "@/lib/mannequin/quat";
import {
  type RomKind,
  type SemanticAngles,
  clampAngles,
  dofMotion,
  getBoneRom,
  quatToSemantic,
  semanticToQuat,
} from "@/lib/mannequin/rom";

import { VIEW_AZIMUTH, viewElevation } from "./camera";
import { type DetectedPose, type HandShapeId, KEYPOINT_NAMES, type KeypointName } from "./keypoints";
import { type KeypointLandmarks, type Landmark, keypointLandmarks, keypointPositions, landmarkPosition } from "./landmarks";
import {
  alignPair,
  axisRotation,
  choleskySolve,
  perpendicular,
  quatFromRotationVector,
  swingBetween,
  unit,
  weightedQuantile,
} from "./math";

export interface PoseFitOptions {
  /** Keypoints below this confidence count as missing (default 0.25). */
  minConfidence?: number;
  /** Refinement iterations per start (default 40); 0 keeps the initial (analytic) fit. */
  iterations?: number;
  /** Weight of the depth hints relative to the 2D positions (default 0.1: detector depth is coarse). */
  depthWeight?: number;
  /** Id and name of the returned preset (default "photo-pose" / "Pose from photo"). */
  id?: string;
  name?: string;
}

export interface PoseFitResult {
  /** Apply with the store's `applyPosePreset(mannequinId, preset)`: keeps the figure's place and heading. */
  preset: PosePreset;
  /**
   * Unit vector in the figure's heading frame (see `camera.ts`) from the figure toward the photo's
   * camera: the editor's `viewFigureFrom(mannequinId, viewDirection)` reproduces the photo's angle.
   */
  viewDirection: Vec3;
  /** Overall trust in the fit, 0..1 (coverage, keypoint confidence, residual error, depth hints). */
  confidence: number;
  /** Keypoints that were absent or below `minConfidence`, in `KEYPOINT_NAMES` order. */
  missing: KeypointName[];
  /** English, user-presentable notes about the fit. */
  warnings: string[];
  /** Body bones left neutral for lack of keypoints. */
  unfitted: PosableBoneName[];
  /** Body bones with a fitted angle at a range-of-motion limit. */
  clamped: PosableBoneName[];
  /** RMS distance between the detected and the fitted keypoints, × the figure's height in the image. */
  reprojectionError: number;
  /**
   * The fitted camera: figure-to-camera rotation (camera frame x right, y up, z toward the camera),
   * assumed elevation (degrees), scale (image widths per metre), distance (metres; null = very far).
   */
  camera: { rootQuaternion: Quat; elevation: number; scale: number; distance: number | null; labelsSwapped: boolean };
  /** Fitted keypoints in image fractions (x right, y down), e.g. for an overlay. */
  projected: Partial<Record<KeypointName, { x: number; y: number }>>;
}

const DEFAULT_MIN_CONFIDENCE = 0.25;
const DEFAULT_ITERATIONS = 40;
const DEFAULT_DEPTH_WEIGHT = 0.1;
/** Expected error of a detector's depth difference between two keypoints, × the figure height. */
const HINT_SIGMA = 0.12;
/** Prior residual per 1σ of a DOF, comparable to a 2 %-of-height reprojection error. */
const PRIOR_WEIGHT = 0.02;
const SCALE_PRIOR = { weight: 0.02, sigma: 0.3 };
/** Inverse camera distance (1/m): prior for a typical full-body photo (~3.3 m) and its bounds. */
const RHO_PRIOR = { mean: 0.3, sigma: 0.2, weight: 0.02, max: 0.7 };
/** Yaw prior from the view label (labels are 45° apart): residual per unit sine of the yaw error. */
const YAW_PRIOR_WEIGHT = 0.05;
/** Initial-pose cost per degree outside the range of motion. */
const ROM_COST = 0.1;
/** Below this angle (degrees) an elbow or a knee is too straight to show its bending plane. */
const STRAIGHT_LIMB = 12;
/** Alternative starts are refined only when their initial cost is this close to the best one. */
const ALTERNATIVE_MARGIN = 8;
/** Refinement iterations for a single-limb alternative before it is compared. */
const ALTERNATIVE_ITERATIONS = 15;
/**
 * Initial scales tried, as factors of the 2D estimate: a compact or foreshortened pose makes the
 * estimate too small (its bones all look short), which no refinement from there recovers.
 */
const SCALE_STARTS = [1, 1.15];
/** Airborne figures float this far (× figure height) above their grounded height. */
const AIRBORNE_CLEARANCE = 0.12;

interface DofPrior {
  /** σ (degrees) per `[flex, twist, side]`: how freely the fit may use each DOF. */
  sigma: readonly [number, number, number];
  /** Relaxed value (degrees) the prior pulls toward. */
  mean?: readonly [number, number, number];
}

const PRIOR: Readonly<Record<RomKind, DofPrior>> = {
  spine: { sigma: [20, 12, 12] },
  chest: { sigma: [18, 18, 10] },
  neck: { sigma: [25, 30, 15] },
  head: { sigma: [15, 20, 10] },
  Shoulder: { sigma: [1, 8, 10] },
  UpperArm: { sigma: [60, 40, 60], mean: [0, 0, 8] },
  LowerArm: { sigma: [60, 40, 1], mean: [20, 0, 0] },
  Hand: { sigma: [35, 1, 20] },
  ThumbMetacarpal: { sigma: [1, 1, 1] },
  ThumbProximal: { sigma: [1, 1, 1] },
  ThumbDistal: { sigma: [1, 1, 1] },
  FingerProximal: { sigma: [1, 1, 1] },
  FingerIntermediate: { sigma: [1, 1, 1] },
  FingerDistal: { sigma: [1, 1, 1] },
  UpperLeg: { sigma: [50, 25, 25], mean: [0, 0, 3] },
  LowerLeg: { sigma: [60, 1, 1], mean: [10, 0, 0] },
  Foot: { sigma: [25, 10, 12] },
  Toes: { sigma: [25, 1, 1] },
};

/** Body bones the fitter poses (fingers come from the hand shapes). */
const BODY_BONES: readonly PosableBoneName[] = POSABLE_BONE_NAMES.filter((bone) => !isFingerBone(bone));

type Side = "left" | "right";
const SIDES: readonly Side[] = ["left", "right"];

interface Obs {
  /** Image-plane position, image-width units, y up. */
  p: [number, number];
  /** Depth toward the camera relative to the hip centre, image-width units; null = no hint. */
  d: number | null;
  w: number;
}

type ObsMap = Partial<Record<KeypointName, Obs>>;

interface Segment {
  /** Image-plane components in metres (÷ scale). */
  vx: number;
  vy: number;
  /** Lifted relative depth magnitude, metres. */
  m: number;
  /** Detector depth difference, metres; null without hints. */
  hint: number | null;
}

interface Ctx {
  layout: Readonly<SkeletonLayout>;
  landmarks: KeypointLandmarks;
  rest: Record<KeypointName, Vec3>;
  height: number;
  obs: ObsMap;
  s: number;
  elevation: number;
  viewAzimuth: number | null;
  cue: { value: number; weight: number } | null;
}

const kp = (side: Side, part: string) => `${side}${part}` as KeypointName;
const bone = (side: Side, suffix: string) => `${side}${suffix}` as PosableBoneName;
const sideSign = (side: Side) => (side === "left" ? 1 : -1);
const dofIndex = (dof: string): 0 | 1 | 2 => (dof === "flex" ? 0 : dof === "twist" ? 1 : 2);

const midVec = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

function midObs(a: Obs, b: Obs): Obs {
  return {
    p: [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2],
    d: a.d !== null && b.d !== null ? (a.d + b.d) / 2 : null,
    w: Math.min(a.w, b.w),
  };
}

const mirrorName = (name: KeypointName): KeypointName => {
  if (name.startsWith("left")) return `right${name.slice(4)}` as KeypointName;
  if (name.startsWith("right")) return `left${name.slice(5)}` as KeypointName;
  return name;
};

/** Camera frame from the scene frame for a camera at `elevation` degrees (level camera: identity). */
const camFromWorld = (elevation: number): Quat => axisRotation(0, elevation);

function posed(...entries: [PosableBoneName, SemanticAngles][]): Pose {
  const pose: Pose = {};
  for (const [b, angles] of entries) pose[b] = angles;
  return pose;
}

function anglesOf(pose: Readonly<Pose>, b: PosableBoneName): SemanticAngles {
  const a = pose[b];
  return a ? [a[0], a[1], a[2]] : [0, 0, 0];
}

// ── Observations ────────────────────────────────────────────────────────────────────────────────

function observe(detected: Readonly<DetectedPose>, minConfidence: number): ObsMap {
  const aspect = detected.image.height / detected.image.width;
  const obs: ObsMap = {};
  for (const name of KEYPOINT_NAMES) {
    const point = detected.keypoints[name];
    const w = point?.confidence ?? 1;
    if (!point || !(w >= minConfidence) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    const z = point.z;
    obs[name] = { p: [point.x, -point.y * aspect], d: z === undefined || !Number.isFinite(z) ? null : -z, w };
  }
  return obs;
}

/** Image-plane x of `left − right` relative to its length (+1: the subject's left is on the image right). */
function lateralFacing(obs: ObsMap, part: string): { value: number; weight: number } | null {
  const l = obs[kp("left", part)];
  const r = obs[kp("right", part)];
  if (!l || !r) return null;
  const dx = l.p[0] - r.p[0];
  const len = Math.hypot(dx, l.p[1] - r.p[1]);
  return len > 1e-6 ? { value: dx / len, weight: Math.min(l.w, r.w) } : null;
}

/**
 * Detectors often label the image's left as the subject's left. Swap the labels when the torso
 * clearly faces the other way than the view label says, or, without a label, when a clearly
 * visible face (nose and both eyes) belongs to a torso that faces away from the camera.
 */
function labelsLookSwapped(obs: ObsMap, view: DetectedPose["view"]): boolean {
  const terms = [lateralFacing(obs, "Hip"), lateralFacing(obs, "Shoulder")].filter(
    (t): t is { value: number; weight: number } => t !== null,
  );
  if (terms.length === 0) return false;
  const torso = terms.reduce((sum, t) => sum + t.value * t.weight, 0) / terms.reduce((sum, t) => sum + t.weight, 0);
  const azimuth = view ? VIEW_AZIMUTH[view] : undefined;
  if (azimuth !== undefined) {
    const expected = Math.cos(azimuth * DEG2RAD);
    return Math.abs(expected) > 0.5 && torso * Math.sign(expected) < -0.35;
  }
  const nose = obs.nose;
  const eyes = lateralFacing(obs, "Eye");
  const faceVisible = !!nose && nose.w >= 0.5 && !!eyes && eyes.weight >= 0.5;
  return faceVisible && torso < -0.5 && !!eyes && eyes.value < -0.3;
}

function swapObservations(obs: ObsMap): ObsMap {
  const out: ObsMap = {};
  for (const name of KEYPOINT_NAMES) {
    const o = obs[mirrorName(name)];
    if (o) out[name] = o;
  }
  return out;
}

// ── Scale and lift ──────────────────────────────────────────────────────────────────────────────

const SCALE_PAIRS: readonly (readonly [KeypointName, KeypointName, number])[] = [
  ["leftShoulder", "leftElbow", 1],
  ["rightShoulder", "rightElbow", 1],
  ["leftElbow", "leftWrist", 1],
  ["rightElbow", "rightWrist", 1],
  ["leftHip", "leftKnee", 1],
  ["rightHip", "rightKnee", 1],
  ["leftKnee", "leftAnkle", 1],
  ["rightKnee", "rightAnkle", 1],
  ["leftHip", "rightHip", 0.7],
  ["leftShoulder", "rightShoulder", 0.5],
  ["leftHeel", "leftToe", 0.4],
  ["rightHeel", "rightToe", 0.4],
  ["leftEar", "rightEar", 0.3],
];

/** Image widths per metre from the least foreshortened rigid segments (NaN when none is visible). */
function estimateScale(obs: ObsMap, rest: Readonly<Record<KeypointName, Vec3>>): number {
  const ratios: number[] = [];
  const weights: number[] = [];
  const add = (a: Obs, b: Obs, length: number, weight: number) => {
    if (!(length > 1e-4)) return;
    ratios.push(Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) / length);
    weights.push(weight * Math.min(a.w, b.w) * length);
  };
  for (const [a, b, weight] of SCALE_PAIRS) {
    const oa = obs[a];
    const ob = obs[b];
    if (oa && ob) add(oa, ob, vecLength(vecSub(rest[b], rest[a])), weight);
  }
  const { leftHip, rightHip, leftShoulder, rightShoulder } = obs;
  if (leftHip && rightHip && leftShoulder && rightShoulder) {
    const restTorso = vecSub(midVec(rest.leftShoulder, rest.rightShoulder), midVec(rest.leftHip, rest.rightHip));
    add(midObs(leftHip, rightHip), midObs(leftShoulder, rightShoulder), vecLength(restTorso), 0.8);
  }
  return weightedQuantile(ratios, weights, 0.75);
}

function segment(ctx: Ctx, from: Obs, to: Obs, length: number): Segment {
  const vx = (to.p[0] - from.p[0]) / ctx.s;
  const vy = (to.p[1] - from.p[1]) / ctx.s;
  return {
    vx,
    vy,
    m: Math.sqrt(Math.max(0, length * length - vx * vx - vy * vy)),
    hint: from.d !== null && to.d !== null ? (to.d - from.d) / ctx.s : null,
  };
}

const lift = (sg: Readonly<Segment>, sign: number): Vec3 => [sg.vx, sg.vy, sign * sg.m];

function hintCost(ctx: Ctx, sg: Readonly<Segment> | null, sign: number): number {
  if (!sg || sg.hint === null) return 0;
  const e = (sign * sg.m - sg.hint) / (HINT_SIGMA * ctx.height);
  return e * e;
}

/** Both depth signs, or just one when the segment carries no depth (or is missing). */
const signsOf = (sg: Readonly<Segment> | null) => (sg && sg.m > 1e-6 ? [1, -1] : [1]);

/** ≈ sin(yaw toward the image right) from the nose ahead of the ears and the toes ahead of the heels. */
function facingCue(obs: ObsMap, rest: Readonly<Record<KeypointName, Vec3>>, s: number) {
  let sum = 0;
  let total = 0;
  const add = (ahead: Obs, behind: Obs, restAhead: Vec3, restBehind: Vec3, weight: number) => {
    const forward = restAhead[2] - restBehind[2];
    if (!(forward > 1e-4)) return;
    const w = weight * Math.min(ahead.w, behind.w);
    sum += w * Math.max(-1, Math.min(1, (ahead.p[0] - behind.p[0]) / (s * forward)));
    total += w;
  };
  for (const side of SIDES) {
    const heel = obs[kp(side, "Heel")];
    const toe = obs[kp(side, "Toe")];
    if (heel && toe) add(toe, heel, rest[kp(side, "Toe")], rest[kp(side, "Heel")], 1);
  }
  const { nose, leftEar, rightEar } = obs;
  if (nose && (leftEar || rightEar)) {
    const ear = leftEar && rightEar ? midObs(leftEar, rightEar) : (leftEar ?? rightEar);
    const restEar = leftEar && rightEar ? midVec(rest.leftEar, rest.rightEar) : leftEar ? rest.leftEar : rest.rightEar;
    if (ear) add(nose, ear, rest.nose, restEar, 0.6);
  }
  return total > 0 ? { value: sum / total, weight: Math.min(1, total / 1.5) } : null;
}

// ── Pseudo-observations for the initial pose ───────────────────────────────────────────────────

/** A missing joint rigidly attached to a visible one (partner hip or shoulder). */
function rigidPartner(ctx: Ctx, visible: Obs, restVisible: Vec3, restMissing: Vec3, frame: Quat): Obs {
  const d = quatRotateVec3(frame, vecSub(restMissing, restVisible));
  return {
    p: [visible.p[0] + ctx.s * d[0], visible.p[1] + ctx.s * d[1]],
    d: visible.d !== null ? visible.d + ctx.s * d[2] : null,
    w: 0.5 * visible.w,
  };
}

/** A missing elbow or knee placed by two-bone IK between its neighbours, bent toward `pole`. */
function middleJoint(ctx: Ctx, start: Obs, end: Obs, upper: number, lower: number, pole: Vec3): Obs {
  const vx = (end.p[0] - start.p[0]) / ctx.s;
  const vy = (end.p[1] - start.p[1]) / ctx.s;
  const reach = upper + lower;
  const feasible = Math.sqrt(Math.max(0, 0.98 * reach * reach - vx * vx - vy * vy));
  const hint = start.d !== null && end.d !== null ? (end.d - start.d) / ctx.s : 0;
  const v: Vec3 = [vx, vy, Math.max(-feasible, Math.min(feasible, hint))];
  const dir = unit(v) ?? [0, -1, 0];
  const distance = Math.min(reach - 1e-3, Math.max(Math.abs(upper - lower) + 1e-3, vecLength(v)));
  const cos = Math.max(-1, Math.min(1, (upper * upper + distance * distance - lower * lower) / (2 * upper * distance)));
  const bend = unit(perpendicular(pole, dir)) ?? unit(perpendicular([0, 0, 1], dir)) ?? [1, 0, 0];
  const sin = Math.sqrt(1 - cos * cos);
  const mid: Vec3 = [0, 1, 2].map((i) => upper * (cos * dir[i] + sin * bend[i])) as Vec3;
  return {
    p: [start.p[0] + ctx.s * mid[0], start.p[1] + ctx.s * mid[1]],
    d: start.d !== null ? start.d + ctx.s * mid[2] : null,
    w: 0.3 * Math.min(start.w, end.w),
  };
}

/**
 * Observations completed for the initial pose: a missing hip or shoulder from its partner, a
 * missing ankle from the heel and a missing wrist from the knuckles (nudged toward the knee or the
 * elbow by their rest distance). Missing elbows and knees are added per limb (`middleCandidates`).
 */
function completeObservations(ctx: Ctx, root: Quat, chest: Quat): ObsMap {
  const obs: ObsMap = { ...ctx.obs };
  const { rest } = ctx;
  for (const [part, frame] of [
    ["Hip", root],
    ["Shoulder", chest],
  ] as const) {
    for (const side of SIDES) {
      const name = kp(side, part);
      const other = kp(side === "left" ? "right" : "left", part);
      const seen = obs[other];
      if (!obs[name] && seen && ctx.obs[other]) obs[name] = rigidPartner(ctx, seen, rest[other], rest[name], frame);
    }
  }
  const towards = (from: Obs, to: Obs, distance: number): Obs => {
    const dx = to.p[0] - from.p[0];
    const dy = to.p[1] - from.p[1];
    const l = Math.hypot(dx, dy);
    const k = l > 1e-9 ? Math.min(1, (ctx.s * distance) / l) : 0;
    return { p: [from.p[0] + k * dx, from.p[1] + k * dy], d: from.d, w: 0.3 * from.w };
  };
  for (const side of SIDES) {
    const knee = obs[kp(side, "Knee")];
    const foot = obs[kp(side, "Heel")] ? "Heel" : obs[kp(side, "Toe")] ? "Toe" : null;
    const footPoint = foot ? obs[kp(side, foot)] : undefined;
    if (!obs[kp(side, "Ankle")] && knee && foot && footPoint) {
      obs[kp(side, "Ankle")] = towards(footPoint, knee, vecLength(vecSub(rest[kp(side, "Ankle")], rest[kp(side, foot)])));
    }
    const elbow = obs[kp(side, "Elbow")];
    const ix = obs[kp(side, "Index")];
    const pk = obs[kp(side, "Pinky")];
    const knuckle = ix && pk ? midObs(ix, pk) : (ix ?? pk);
    if (!obs[kp(side, "Wrist")] && elbow && knuckle) {
      const restKnuckle = ix && pk ? midVec(rest[kp(side, "Index")], rest[kp(side, "Pinky")]) : rest[kp(side, ix ? "Index" : "Pinky")];
      obs[kp(side, "Wrist")] = towards(knuckle, elbow, vecLength(vecSub(restKnuckle, rest[kp(side, "Wrist")])));
    }
  }
  return obs;
}

/** Bend directions tried for a missing elbow (chest frame) or knee (hip frame); `s` = side sign. */
const ELBOW_POLES = (s: number): Vec3[] => [
  [0.4 * s, -0.3, -1],
  [0.4 * s, -0.5, 1],
  [s, -0.2, 0],
];
const KNEE_POLES = (s: number): Vec3[] => [
  [0.2 * s, 0, 1],
  [s, 0, 0.3],
];

/** The observed middle joint, or IK guesses (one per pole) when only its neighbours are seen. */
function middleCandidates(
  ctx: Ctx,
  side: Side,
  parts: readonly [string, string, string],
  frame: Quat,
  poles: (s: number) => Vec3[],
): Obs[] {
  const [startPart, midPart, endPart] = parts;
  const seen = ctx.obs[kp(side, midPart)];
  if (seen) return [seen];
  const a = ctx.obs[kp(side, startPart)];
  const b = ctx.obs[kp(side, endPart)];
  if (!a || !b) return [];
  const { rest } = ctx;
  const upper = vecLength(vecSub(rest[kp(side, midPart)], rest[kp(side, startPart)]));
  const lower = vecLength(vecSub(rest[kp(side, endPart)], rest[kp(side, midPart)]));
  return poles(sideSign(side)).map((pole) => middleJoint(ctx, a, b, upper, lower, quatRotateVec3(frame, pole)));
}

// ── Initial poses ───────────────────────────────────────────────────────────────────────────────

interface Aim {
  angles: SemanticAngles;
  /** Degrees outside the range of motion. */
  excess: number;
}

function aimLocal(b: PosableBoneName, local: Readonly<Quat>): Aim {
  const raw = quatToSemantic(b, local);
  const angles = clampAngles(b, raw);
  return {
    angles,
    excess: Math.abs(raw[0] - angles[0]) + Math.abs(raw[1] - angles[1]) + Math.abs(raw[2] - angles[2]),
  };
}

/** Shares a relative rotation between two chained bones (outer gets `share`, inner the rest). */
function splitPair(outer: PosableBoneName, inner: PosableBoneName, qRel: Readonly<Quat>, share: Readonly<Vec3>) {
  const a = quatToSemantic(outer, qRel);
  const first = clampAngles(outer, [share[0] * a[0], share[1] * a[1], share[2] * a[2]]);
  const second = aimLocal(inner, quatMultiply(quatConjugate(semanticToQuat(outer, first)), qRel));
  const twist = Math.abs(first[1] + second.angles[1]);
  return { outer: first, inner: second.angles, excess: second.excess, twist };
}

const worldOrientation = (parent: Readonly<Quat>, b: PosableBoneName, angles: Readonly<SemanticAngles>) =>
  quatMultiply(parent, semanticToQuat(b, angles));

/** Degrees by which a hinge direction leaves the hinge's plane (|x| of the local direction). */
const offPlane = (d: Readonly<Vec3>) => Math.asin(Math.min(1, Math.abs(d[0]) / Math.max(1e-9, vecLength(d)))) * RAD2DEG;

/** One way to pose a limb, with its cost; options come sorted by cost (best first). */
interface LimbOption {
  pose: Pose;
  cost: number;
}

const byCost = (a: LimbOption, b: LimbOption) => a.cost - b.cost;

function fitArm(ctx: Ctx, side: Side, parent: Quat): LimbOption[] {
  const sh = ctx.obs[kp(side, "Shoulder")];
  if (!sh) return [];
  return middleCandidates(ctx, side, ["Shoulder", "Elbow", "Wrist"], parent, ELBOW_POLES)
    .flatMap((el) => armOptions(ctx, side, parent, sh, el))
    .sort(byCost);
}

function armOptions(ctx: Ctx, side: Side, parent: Quat, sh: Obs, el: Obs): LimbOption[] {
  const { obs, rest } = ctx;
  const wr = obs[kp(side, "Wrist")];
  const upper = bone(side, "UpperArm");
  const lower = bone(side, "LowerArm");
  const restU = vecSub(rest[kp(side, "Elbow")], rest[kp(side, "Shoulder")]);
  const restF = vecSub(rest[kp(side, "Wrist")], rest[kp(side, "Elbow")]);
  const segU = segment(ctx, sh, el, vecLength(restU));
  const segF = wr ? segment(ctx, el, wr, vecLength(restF)) : null;
  const options: LimbOption[] = [];
  for (const su of signsOf(segU)) {
    for (const sf of segF ? signsOf(segF) : [1]) {
      const U = lift(segU, su);
      const F = segF ? lift(segF, sf) : null;
      const uDir = unit(U);
      if (!uDir) continue;
      const bend = F ? perpendicular(F, uDir) : null;
      // The elbow bends toward the upper arm's local +Z (forward at rest).
      const target =
        F && bend && vecLength(bend) > Math.sin(STRAIGHT_LIMB * DEG2RAD) * vecLength(F)
          ? alignPair(restU, [0, 0, 1], U, bend)
          : null;
      const world = target ?? quatMultiply(swingBetween(quatRotateVec3(parent, restU), U), parent);
      const u = aimLocal(upper, quatMultiply(quatConjugate(parent), world));
      const upperWorld = worldOrientation(parent, upper, u.angles);
      let excess = u.excess;
      let flex = 0;
      if (F) {
        const d = quatRotateVec3(quatConjugate(upperWorld), F);
        const raw = Math.atan2(d[2], -d[1]) * RAD2DEG;
        flex = clampAngles(lower, [raw, 0, 0])[0];
        excess += Math.abs(raw - flex) + offPlane(d);
      }
      const cost =
        ROM_COST * excess + hintCost(ctx, segU, su) + hintCost(ctx, segF, sf) + 0.2 * (u.angles[1] / 90) ** 2;
      const hand = fitHand(ctx, side, upperWorld, flex);
      options.push({
        pose: { ...posed([upper, u.angles], [lower, [flex, 0, 0]]), ...hand.pose },
        cost: cost + hand.cost,
      });
    }
  }
  return options.sort(byCost);
}

/** Hand orientation from the knuckles; the forearm's pronation takes its rotation about the forearm. */
function fitHand(ctx: Ctx, side: Side, upperWorld: Quat, flex: number): LimbOption {
  const { obs, rest } = ctx;
  const wr = obs[kp(side, "Wrist")];
  const ix = obs[kp(side, "Index")];
  const pk = obs[kp(side, "Pinky")];
  const none: LimbOption = { pose: {}, cost: 0 };
  if (!wr || (!ix && !pk)) return none;
  const lower = bone(side, "LowerArm");
  const hand = bone(side, "Hand");
  const restWrist = rest[kp(side, "Wrist")];
  const restIndex = rest[kp(side, "Index")];
  const restPinky = rest[kp(side, "Pinky")];
  const knuckle = ix && pk ? midObs(ix, pk) : (ix ?? pk);
  if (!knuckle) return none;
  const restK = vecSub(ix && pk ? midVec(restIndex, restPinky) : ix ? restIndex : restPinky, restWrist);
  const restLine = vecSub(restIndex, restPinky);
  const segK = segment(ctx, wr, knuckle, vecLength(restK));
  const segL = ix && pk ? segment(ctx, pk, ix, vecLength(restLine)) : null;
  const flexWorld = worldOrientation(upperWorld, lower, [flex, 0, 0]);
  const twistAxis = getBoneRom(lower).axes.twist;
  let best: LimbOption | null = null;
  for (const sk of signsOf(segK)) {
    for (const sl of segL ? signsOf(segL) : [1]) {
      const K = lift(segK, sk);
      const line = segL ? lift(segL, sl) : null;
      const target = line && vecLength(restLine) > 1e-4 ? alignPair(restK, restLine, K, line) : null;
      let twist = 0;
      let excess = 0;
      let world: Quat;
      if (target && twistAxis) {
        const [y] = eulerFromQuat(quatMultiply(quatConjugate(flexWorld), target), "YZX");
        const raw = twistAxis.sign * y * RAD2DEG;
        twist = clampAngles(lower, [flex, raw, 0])[1];
        excess += Math.abs(raw - twist);
        world = target;
      } else {
        world = quatMultiply(swingBetween(quatRotateVec3(flexWorld, restK), K), flexWorld);
      }
      const lowerWorld = worldOrientation(upperWorld, lower, [flex, twist, 0]);
      const h = aimLocal(hand, quatMultiply(quatConjugate(lowerWorld), world));
      excess += h.excess;
      const cost = ROM_COST * excess + hintCost(ctx, segK, sk) + hintCost(ctx, segL, sl) + 0.1 * (twist / 85) ** 2;
      if (!best || cost < best.cost) best = { pose: posed([lower, [flex, twist, 0]], [hand, h.angles]), cost };
    }
  }
  return best ?? none;
}

function fitLeg(ctx: Ctx, side: Side, root: Quat): LimbOption[] {
  const hip = ctx.obs[kp(side, "Hip")];
  if (!hip) return [];
  return middleCandidates(ctx, side, ["Hip", "Knee", "Ankle"], root, KNEE_POLES)
    .flatMap((knee) => legOptions(ctx, side, root, hip, knee))
    .sort(byCost);
}

function legOptions(ctx: Ctx, side: Side, root: Quat, hip: Obs, knee: Obs): LimbOption[] {
  const { obs, rest } = ctx;
  const ankle = obs[kp(side, "Ankle")];
  const heel = obs[kp(side, "Heel")];
  const toe = obs[kp(side, "Toe")];
  const upper = bone(side, "UpperLeg");
  const lower = bone(side, "LowerLeg");
  const restT = vecSub(rest[kp(side, "Knee")], rest[kp(side, "Hip")]);
  const restS = vecSub(rest[kp(side, "Ankle")], rest[kp(side, "Knee")]);
  const segT = segment(ctx, hip, knee, vecLength(restT));
  const segS = ankle ? segment(ctx, knee, ankle, vecLength(restS)) : null;
  // The foot's image direction orients a straight leg's knee, unless the foot is foreshortened
  // (pointing at the camera, its image direction is noise).
  const restFoot = vecLength(vecSub(rest[kp(side, "Toe")], rest[kp(side, "Heel")]));
  const footImage: Vec3 | null = heel && toe ? [toe.p[0] - heel.p[0], toe.p[1] - heel.p[1], 0] : null;
  const footDir = footImage && vecLength(footImage) > 0.4 * ctx.s * restFoot ? footImage : null;
  const options: LimbOption[] = [];
  for (const st of signsOf(segT)) {
    for (const ss of segS ? signsOf(segS) : [1]) {
      const T = lift(segT, st);
      const S = segS ? lift(segS, ss) : null;
      const tDir = unit(T);
      if (!tDir) continue;
      const bend = S ? perpendicular(S, tDir) : null;
      // Knee flexion moves the ankle toward the thigh's local −Z (backward at rest).
      let target =
        S && bend && vecLength(bend) > Math.sin(STRAIGHT_LIMB * DEG2RAD) * vecLength(S)
          ? alignPair(restT, [0, 0, -1], T, bend)
          : null;
      if (!target && footDir) target = alignPair(restT, [0, 0, 1], T, footDir);
      const world = target ?? quatMultiply(swingBetween(quatRotateVec3(root, restT), T), root);
      const u = aimLocal(upper, quatMultiply(quatConjugate(root), world));
      const upperWorld = worldOrientation(root, upper, u.angles);
      let excess = u.excess;
      let flex = 0;
      if (S) {
        const d = quatRotateVec3(quatConjugate(upperWorld), S);
        const raw = Math.atan2(-d[2], -d[1]) * RAD2DEG;
        flex = clampAngles(lower, [raw, 0, 0])[0];
        excess += Math.abs(raw - flex) + offPlane(d);
      }
      const cost =
        ROM_COST * excess + hintCost(ctx, segT, st) + hintCost(ctx, segS, ss) + 0.2 * (u.angles[1] / 45) ** 2;
      const foot = fitFoot(ctx, side, worldOrientation(upperWorld, lower, [flex, 0, 0]));
      options.push({ pose: { ...posed([upper, u.angles], [lower, [flex, 0, 0]]), ...foot.pose }, cost: cost + foot.cost });
    }
  }
  return options.sort(byCost);
}

function fitFoot(ctx: Ctx, side: Side, shinWorld: Quat): LimbOption {
  const { obs, rest } = ctx;
  const ankle = obs[kp(side, "Ankle")];
  const heel = obs[kp(side, "Heel")];
  const toe = obs[kp(side, "Toe")];
  const none: LimbOption = { pose: {}, cost: 0 };
  if (!ankle || (!heel && !toe)) return none;
  const foot = bone(side, "Foot");
  const restA = rest[kp(side, "Ankle")];
  const restH = vecSub(rest[kp(side, "Heel")], restA);
  const restT = vecSub(rest[kp(side, "Toe")], restA);
  const shinUp = quatRotateVec3(shinWorld, [0, 1, 0]);
  const shinSide = quatRotateVec3(shinWorld, [1, 0, 0]);
  const candidates: { world: Quat | null; cost: number }[] = [];
  if (heel && toe) {
    const segH = segment(ctx, ankle, heel, vecLength(restH));
    const segHT = segment(ctx, heel, toe, vecLength(vecSub(restT, restH)));
    for (const sh of signsOf(segH)) {
      for (const st of signsOf(segHT)) {
        const H = lift(segH, sh);
        const world = alignPair(vecSub(restT, restH), vecScale(restH, -1), lift(segHT, st), vecScale(H, -1));
        candidates.push({ world, cost: hintCost(ctx, segH, sh) + hintCost(ctx, segHT, st) });
      }
    }
  } else if (toe) {
    const segT = segment(ctx, ankle, toe, vecLength(restT));
    for (const st of signsOf(segT)) {
      candidates.push({ world: alignPair(restT, [0, 1, 0], lift(segT, st), shinUp), cost: hintCost(ctx, segT, st) });
    }
  } else if (heel) {
    const segH = segment(ctx, ankle, heel, vecLength(restH));
    for (const sh of signsOf(segH)) {
      candidates.push({ world: alignPair(restH, [1, 0, 0], lift(segH, sh), shinSide), cost: hintCost(ctx, segH, sh) });
    }
  }
  let best: LimbOption | null = null;
  for (const c of candidates) {
    if (!c.world) continue;
    const f = aimLocal(foot, quatMultiply(quatConjugate(shinWorld), c.world));
    const cost = ROM_COST * f.excess + c.cost;
    if (!best || cost < best.cost) best = { pose: posed([foot, f.angles]), cost };
  }
  return best ?? none;
}

interface HeadCandidate {
  world: Quat;
  cost: number;
}

/** Head orientations (camera frame) explaining the face points, one per depth-sign choice. */
function headCandidates(ctx: Ctx, chestLateral: Vec3): HeadCandidate[] {
  const { obs, rest } = ctx;
  const { nose, leftEar, rightEar, leftEye, rightEye } = obs;
  let lateral: { seg: Segment; rest: Vec3 } | null = null;
  if (leftEar && rightEar) {
    const r = vecSub(rest.leftEar, rest.rightEar);
    lateral = { seg: segment(ctx, rightEar, leftEar, vecLength(r)), rest: r };
  } else if (leftEye && rightEye) {
    const r = vecSub(rest.leftEye, rest.rightEye);
    lateral = { seg: segment(ctx, rightEye, leftEye, vecLength(r)), rest: r };
  }
  // A second, forward-pointing pair: nose relative to the ears (or eyes), else eyes relative to ears.
  const pairs: [Obs | undefined, Vec3, Obs | undefined, Vec3][] = [];
  const earMid = leftEar && rightEar ? midObs(leftEar, rightEar) : undefined;
  const eyeMid = leftEye && rightEye ? midObs(leftEye, rightEye) : undefined;
  pairs.push([earMid, midVec(rest.leftEar, rest.rightEar), nose, rest.nose]);
  pairs.push([eyeMid, midVec(rest.leftEye, rest.rightEye), nose, rest.nose]);
  pairs.push([leftEar, rest.leftEar, nose, rest.nose]);
  pairs.push([rightEar, rest.rightEar, nose, rest.nose]);
  pairs.push([earMid, midVec(rest.leftEar, rest.rightEar), eyeMid, midVec(rest.leftEye, rest.rightEye)]);
  let forward: { seg: Segment; rest: Vec3 } | null = null;
  for (const [a, restA, b, restB] of pairs) {
    if (!a || !b) continue;
    const r = vecSub(restB, restA);
    forward = { seg: segment(ctx, a, b, vecLength(r)), rest: r };
    break;
  }
  if (!forward) return [];
  const out: HeadCandidate[] = [];
  for (const sf of signsOf(forward.seg)) {
    const F = lift(forward.seg, sf);
    if (lateral) {
      for (const sl of signsOf(lateral.seg)) {
        const world = alignPair(lateral.rest, forward.rest, lift(lateral.seg, sl), F);
        if (world) out.push({ world, cost: hintCost(ctx, lateral.seg, sl) + hintCost(ctx, forward.seg, sf) });
      }
    } else {
      const world = alignPair(forward.rest, [1, 0, 0], F, chestLateral);
      if (world) out.push({ world, cost: hintCost(ctx, forward.seg, sf) });
    }
  }
  return out;
}

interface Init {
  root: Quat;
  pose: Pose;
  cost: number;
}

/** Yaw, pitch and roll (degrees) of a figure-to-scene rotation (yaw first, like the scene's orientation). */
function tiltOf(world: Readonly<Quat>): { yaw: number; pitch: number; roll: number } {
  const [y, x, z] = eulerFromQuat(world, "YXZ");
  return { yaw: y * RAD2DEG, pitch: x * RAD2DEG, roll: -z * RAD2DEG };
}

/** Horizontal unit vector perpendicular to the forward direction a view label implies (scene frame). */
function yawReference(viewAzimuth: number): Vec3 {
  const alpha = -viewAzimuth * DEG2RAD;
  return [Math.cos(alpha), 0, -Math.sin(alpha)];
}

function torsoPriorCost(ctx: Ctx, root: Quat): number {
  const world = quatMultiply(quatConjugate(camFromWorld(ctx.elevation)), root);
  const { pitch, roll } = tiltOf(world);
  // Upright or leaning forward is more likely than leaning back or sideways.
  let cost = 0.5 * ((pitch < 0 ? pitch / 40 : pitch / 80) ** 2 + (roll / 50) ** 2);
  const forward = quatRotateVec3(world, [0, 0, 1]);
  const horizontal = Math.hypot(forward[0], forward[2]);
  if (ctx.viewAzimuth !== null && horizontal > 0.3) {
    const alpha = -ctx.viewAzimuth * DEG2RAD;
    cost += 3 * (1 - (forward[0] * Math.sin(alpha) + forward[2] * Math.cos(alpha)) / horizontal);
  }
  if (ctx.cue) {
    const inPlane = quatRotateVec3(root, [0, 0, 1])[0];
    cost += 2 * ctx.cue.weight * (inPlane - ctx.cue.value) ** 2;
  }
  return cost;
}

interface TorsoChoice {
  root: Quat;
  /** Spine, chest, neck and head. */
  pose: Pose;
  cost: number;
  /** Options per limb (left arm, right arm, left leg, right leg), best first. */
  limbs: LimbOption[][];
  total: number;
}

function torsoChoices(ctx: Ctx): TorsoChoice[] {
  const { obs, rest } = ctx;
  const restLateral: Vec3 = [1, 0, 0];
  const restUp = vecSub(midVec(rest.leftShoulder, rest.rightShoulder), midVec(rest.leftHip, rest.rightHip));
  const upCam = quatRotateVec3(camFromWorld(ctx.elevation), [0, 1, 0]);
  const { leftHip, rightHip, leftShoulder, rightShoulder } = obs;
  const hipLine = leftHip && rightHip ? segment(ctx, rightHip, leftHip, vecLength(vecSub(rest.leftHip, rest.rightHip))) : null;
  const shoulderLine =
    leftShoulder && rightShoulder
      ? segment(ctx, rightShoulder, leftShoulder, vecLength(vecSub(rest.leftShoulder, rest.rightShoulder)))
      : null;
  const torso =
    leftHip && rightHip && leftShoulder && rightShoulder
      ? segment(ctx, midObs(leftHip, rightHip), midObs(leftShoulder, rightShoulder), vecLength(restUp))
      : null;
  // Without hips or shoulders the figure faces the way the view label says (or the camera).
  const alpha = -(ctx.viewAzimuth ?? 0) * DEG2RAD;
  const fallbackLateral = quatRotateVec3(camFromWorld(ctx.elevation), [Math.cos(alpha), 0, -Math.sin(alpha)]);

  const choices: TorsoChoice[] = [];
  for (const sh of signsOf(hipLine)) {
    for (const ss of signsOf(shoulderLine)) {
      for (const st of signsOf(torso)) {
        const hipX = hipLine ? lift(hipLine, sh) : null;
        const shoulderX = shoulderLine ? lift(shoulderLine, ss) : null;
        const up = torso ? lift(torso, st) : upCam;
        const lateral = hipX ?? shoulderX ?? fallbackLateral;
        const root =
          alignPair(restLateral, restUp, lateral, up) ??
          alignPair(restUp, restLateral, up, fallbackLateral) ??
          camFromWorld(ctx.elevation);
        const pose: Pose = {};
        let cost =
          hintCost(ctx, hipLine, sh) + hintCost(ctx, shoulderLine, ss) + hintCost(ctx, torso, st) + torsoPriorCost(ctx, root);
        // Spine and chest: from the hip frame to the shoulder frame.
        let chestWorld = root;
        if (hipX && shoulderX) {
          const chestTarget = alignPair(restLateral, restUp, shoulderX, up);
          if (chestTarget) {
            const split = splitPair("spine", "chest", quatMultiply(quatConjugate(root), chestTarget), [0.55, 0.35, 0.55]);
            pose.spine = split.outer;
            pose.chest = split.inner;
            cost += ROM_COST * split.excess + 0.3 * (split.twist / 45) ** 2;
            chestWorld = worldOrientation(worldOrientation(root, "spine", split.outer), "chest", split.inner);
          }
        }
        // Neck and head: from the chest to the face.
        const chestLateral = quatRotateVec3(chestWorld, [1, 0, 0]);
        let bestHead: { neck: SemanticAngles; head: SemanticAngles; cost: number } | null = null;
        for (const candidate of headCandidates(ctx, chestLateral)) {
          const split = splitPair("neck", "head", quatMultiply(quatConjugate(chestWorld), candidate.world), [0.6, 0.62, 0.65]);
          const c = candidate.cost + ROM_COST * split.excess + 0.2 * (split.twist / 60) ** 2;
          if (!bestHead || c < bestHead.cost) bestHead = { neck: split.outer, head: split.inner, cost: c };
        }
        if (bestHead) {
          pose.neck = bestHead.neck;
          pose.head = bestHead.head;
          cost += bestHead.cost;
        }
        // Limbs, with missing joints predicted from this torso.
        const limbCtx: Ctx = { ...ctx, obs: completeObservations(ctx, root, chestWorld) };
        const limbs = [
          fitArm(limbCtx, "left", chestWorld),
          fitArm(limbCtx, "right", chestWorld),
          fitLeg(limbCtx, "left", root),
          fitLeg(limbCtx, "right", root),
        ];
        const total = cost + limbs.reduce((sum, options) => sum + (options[0]?.cost ?? 0), 0);
        choices.push({ root, pose, cost, limbs, total });
      }
    }
  }
  return choices.sort((a, b) => a.total - b.total);
}

interface InitialPlan {
  /** Full starts: the best initial pose, then the runner-up torso. */
  starts: Init[];
  /** Other ways to pose one limb (bones of that limb only), tried on the refined best start. */
  alternatives: Pose[];
}

function initialPoses(ctx: Ctx): InitialPlan {
  const choices = torsoChoices(ctx);
  const best = choices[0];
  if (!best) return { starts: [], alternatives: [] };
  const assemble = (choice: TorsoChoice): Init => {
    const pose: Pose = { ...choice.pose };
    let cost = choice.cost;
    for (const options of choice.limbs) {
      const option = options[0];
      if (!option) continue;
      Object.assign(pose, option.pose);
      cost += option.cost;
    }
    return { root: choice.root, pose, cost };
  };
  const starts: Init[] = [assemble(best)];
  const second = choices[1];
  if (second && second.total - best.total < ALTERNATIVE_MARGIN) starts.push(assemble(second));
  const within = (options: LimbOption[]) =>
    options.slice(1).filter((o) => o.cost - options[0].cost < ALTERNATIVE_MARGIN).map((o) => o.pose);
  const alternatives = best.limbs.flatMap(within);
  // Both arms or both legs at once: the torso may have adapted to two wrong limbs.
  for (const [a, b] of [
    [0, 1],
    [2, 3],
  ] as const) {
    const first = within(best.limbs[a])[0];
    const second = within(best.limbs[b])[0];
    if (first && second) alternatives.push({ ...first, ...second });
  }
  return { starts, alternatives };
}

// ── Refinement ──────────────────────────────────────────────────────────────────────────────────

interface Point {
  landmark: Landmark;
  o: [number, number];
  d: number | null;
  w: number;
  /** The landmark's bone and its ancestors. */
  chain: ReadonlySet<HumanBoneName>;
}

interface FitDof {
  bone: PosableBoneName;
  k: 0 | 1 | 2;
  sigma: number;
  mean: number;
  /** Indices of the points this DOF moves. */
  affects: number[];
}

interface Problem {
  layout: Readonly<SkeletonLayout>;
  points: Point[];
  zRows: number[];
  dofs: FitDof[];
  /** Fixed normalisation: 1 / (initial scale × figure height), so residuals are fractions of the figure. */
  norm: number;
  logS0: number;
  depthWeight: number;
  elevation: number;
  /** Horizontal reference perpendicular to the view label's facing; null without a label. */
  yawReference: Vec3 | null;
}

interface State {
  root: Quat;
  logS: number;
  /** Inverse camera distance, 1/m (0 = weak perspective). */
  rho: number;
  /** Image-plane translation (image-width units) and the depth hints' offset. */
  t: [number, number, number];
  pose: Pose;
}

/** Parameters: root rotation (3), log scale, inverse distance, translation (3), then the DOFs. */
const PARAM_OFFSET = 8;

function buildProblem(ctx: Ctx, depthWeight: number): Problem {
  const points: Point[] = [];
  for (const name of KEYPOINT_NAMES) {
    const o = ctx.obs[name];
    if (!o) continue;
    const landmark = ctx.landmarks[name];
    points.push({ landmark, o: o.p, d: o.d, w: o.w, chain: new Set([landmark.bone, ...getBoneAncestors(landmark.bone)]) });
  }
  const dofs: FitDof[] = [];
  for (const b of BODY_BONES) {
    const rom = getBoneRom(b);
    const affects = points
      .map((pt, i) => ({ pt, i }))
      .filter(({ pt }) => pt.chain.has(b) && (pt.landmark.bone !== b || vecLength(pt.landmark.local) > 1e-6))
      .map(({ i }) => i);
    if (affects.length === 0) continue;
    const prior = PRIOR[rom.kind];
    for (const dof of rom.dofs) {
      const k = dofIndex(dof);
      dofs.push({ bone: b, k, sigma: prior.sigma[k], mean: prior.mean?.[k] ?? 0, affects });
    }
  }
  return {
    layout: ctx.layout,
    points,
    zRows: points.flatMap((p, i) => (p.d !== null ? [i] : [])),
    dofs,
    norm: 1 / (ctx.s * ctx.height),
    logS0: Math.log(ctx.s),
    depthWeight,
    elevation: ctx.elevation,
    yawReference: ctx.viewAzimuth !== null ? yawReference(ctx.viewAzimuth) : null,
  };
}

/** Translation (image plane and depth offset) that best explains the observations (closed form). */
function optimalTranslation(pb: Problem, st: State): [number, number, number] {
  const fk = forwardKinematics(pb.layout, st.pose, { position: [0, 0, 0], quaternion: st.root });
  const s = Math.exp(st.logS);
  let W = 0;
  let tx = 0;
  let ty = 0;
  let Wz = 0;
  let tz = 0;
  for (const pt of pb.points) {
    const X = landmarkPosition(fk, pt.landmark);
    const g = 1 / Math.max(0.2, 1 - st.rho * X[2]);
    W += pt.w;
    tx += pt.w * (pt.o[0] - s * X[0] * g);
    ty += pt.w * (pt.o[1] - s * X[1] * g);
    if (pt.d !== null) {
      Wz += pt.w;
      tz += pt.w * (pt.d - s * X[2]);
    }
  }
  return [W > 0 ? tx / W : 0, W > 0 ? ty / W : 0, Wz > 0 ? tz / Wz : 0];
}

const withTranslation = (pb: Problem, st: State): State => ({ ...st, t: optimalTranslation(pb, st) });

interface Evaluation {
  cost: number;
  r: Float64Array;
  /** Sparse Jacobian: column indices and values per residual row (only with `withJacobian`). */
  cols: number[][] | null;
  vals: number[][] | null;
  /** Camera-frame landmark positions (root at the origin) and the scale. */
  X: Vec3[];
  s: number;
  fk: FkResult;
  n: number;
  m: number;
}

/**
 * Residuals of the fitting problem at a state, and optionally its sparse Jacobian. Rows: 2D
 * reprojection (x, y per point), depth hints, DOF priors, scale, inverse distance and yaw priors.
 * The image is `t + s · X.xy / (1 − ρ·X.z)`; depth hints are `t_z + s · X.z`.
 */
function evaluate(pb: Problem, st: State, withJacobian: boolean): Evaluation {
  const fk = forwardKinematics(pb.layout, st.pose, { position: [0, 0, 0], quaternion: st.root });
  const s = Math.exp(st.logS);
  const rho = st.rho;
  const [tx, ty, tz] = st.t;
  const P = pb.points.length;
  const X = pb.points.map((pt) => landmarkPosition(fk, pt.landmark));
  const g = X.map((x) => 1 / Math.max(0.2, 1 - rho * x[2]));
  const zRowOf = new Int32Array(P).fill(-1);
  pb.zRows.forEach((i, j) => {
    zRowOf[i] = 2 * P + j;
  });
  const priorBase = 2 * P + pb.zRows.length;
  const scaleRow = priorBase + pb.dofs.length;
  const rhoRow = scaleRow + 1;
  const yawRow = rhoRow + 1;
  const m = yawRow + (pb.yawReference ? 1 : 0);
  const n = PARAM_OFFSET + pb.dofs.length;
  const r = new Float64Array(m);
  const sqrtW = pb.points.map((pt) => Math.sqrt(pt.w));
  const sqrtZ = pb.points.map((pt) => Math.sqrt(pb.depthWeight * pt.w));
  pb.points.forEach((pt, i) => {
    r[2 * i] = sqrtW[i] * (pt.o[0] - tx - s * X[i][0] * g[i]) * pb.norm;
    r[2 * i + 1] = sqrtW[i] * (pt.o[1] - ty - s * X[i][1] * g[i]) * pb.norm;
    if (zRowOf[i] >= 0) r[zRowOf[i]] = sqrtZ[i] * ((pt.d ?? 0) - tz - s * X[i][2]) * pb.norm;
  });
  pb.dofs.forEach((dof, j) => {
    r[priorBase + j] = (PRIOR_WEIGHT * (anglesOf(st.pose, dof.bone)[dof.k] - dof.mean)) / dof.sigma;
  });
  r[scaleRow] = (SCALE_PRIOR.weight * (st.logS - pb.logS0)) / SCALE_PRIOR.sigma;
  r[rhoRow] = (RHO_PRIOR.weight * (rho - RHO_PRIOR.mean)) / RHO_PRIOR.sigma;
  const toWorld = quatConjugate(camFromWorld(pb.elevation));
  const forwardCam = quatRotateVec3(st.root, [0, 0, 1]);
  if (pb.yawReference) r[yawRow] = YAW_PRIOR_WEIGHT * vecDot(quatRotateVec3(toWorld, forwardCam), pb.yawReference);
  let cost = 0;
  for (let i = 0; i < m; i++) cost += r[i] * r[i];
  if (!withJacobian) return { cost, r, cols: null, vals: null, X, s, fk, n, m };

  const cols: number[][] = Array.from({ length: m }, () => []);
  const vals: number[][] = Array.from({ length: m }, () => []);
  const push = (row: number, col: number, value: number) => {
    if (value === 0) return;
    cols[row].push(col);
    vals[row].push(value);
  };
  /** Rows of point i for a camera-frame displacement dX per unit of parameter `col`. */
  const addPoint = (i: number, col: number, dX: Readonly<Vec3>) => {
    const gg = g[i] * g[i] * rho;
    const k = -sqrtW[i] * s * pb.norm;
    push(2 * i, col, k * (g[i] * dX[0] + X[i][0] * gg * dX[2]));
    push(2 * i + 1, col, k * (g[i] * dX[1] + X[i][1] * gg * dX[2]));
    if (zRowOf[i] >= 0) push(zRowOf[i], col, -sqrtZ[i] * s * pb.norm * dX[2]);
  };
  // Root rotation (camera-frame rotation vector), including the view label's yaw prior.
  for (let a = 0; a < 3; a++) {
    const e: Vec3 = [0, 0, 0];
    e[a] = 1;
    for (let i = 0; i < P; i++) addPoint(i, a, vecCross(e, X[i]));
    if (pb.yawReference) {
      push(yawRow, a, YAW_PRIOR_WEIGHT * vecDot(quatRotateVec3(toWorld, vecCross(e, forwardCam)), pb.yawReference));
    }
  }
  for (let i = 0; i < P; i++) {
    const k = -sqrtW[i] * s * pb.norm;
    // Log scale: d(s·q)/d(log s) = s·q; depth: d(s·z)/d(log s) = s·z.
    push(2 * i, 3, k * X[i][0] * g[i]);
    push(2 * i + 1, 3, k * X[i][1] * g[i]);
    // Inverse distance: dq/dρ = X.xy · X.z · g².
    push(2 * i, 4, k * X[i][0] * X[i][2] * g[i] * g[i]);
    push(2 * i + 1, 4, k * X[i][1] * X[i][2] * g[i] * g[i]);
    // Translation.
    push(2 * i, 5, -sqrtW[i] * pb.norm);
    push(2 * i + 1, 6, -sqrtW[i] * pb.norm);
    if (zRowOf[i] >= 0) {
      push(zRowOf[i], 3, -sqrtZ[i] * s * pb.norm * X[i][2]);
      push(zRowOf[i], 7, -sqrtZ[i] * pb.norm);
    }
  }
  push(scaleRow, 3, SCALE_PRIOR.weight / SCALE_PRIOR.sigma);
  push(rhoRow, 4, RHO_PRIOR.weight / RHO_PRIOR.sigma);
  // DOFs: the bone turns its subtree about its joint.
  pb.dofs.forEach((dof, j) => {
    const col = PARAM_OFFSET + j;
    const motion = dofMotion(dof.bone, dof.k === 0 ? "flex" : dof.k === 1 ? "twist" : "side", anglesOf(st.pose, dof.bone));
    const parent = getBoneAncestors(dof.bone)[0];
    if (motion && parent) {
      const omega = vecScale(quatRotateVec3(fk.orientations[parent], motion.axis), motion.radPerDeg);
      const pivot = fk.positions[dof.bone];
      for (const i of dof.affects) addPoint(i, col, vecCross(omega, vecSub(X[i], pivot)));
    }
    push(priorBase + j, col, PRIOR_WEIGHT / dof.sigma);
  });
  return { cost, r, cols, vals, X, s, fk, n, m };
}

function applyStep(pb: Problem, st: State, delta: Float64Array): State {
  const root = quatNormalize(quatMultiply(quatFromRotationVector([delta[0], delta[1], delta[2]]), st.root));
  const pose: Pose = { ...st.pose };
  pb.dofs.forEach((dof, j) => {
    const a = anglesOf(pose, dof.bone);
    a[dof.k] += delta[PARAM_OFFSET + j];
    pose[dof.bone] = clampAngles(dof.bone, a);
  });
  const rho = Math.min(RHO_PRIOR.max, Math.max(0, st.rho + delta[4]));
  const t: [number, number, number] = [st.t[0] + delta[5], st.t[1] + delta[6], st.t[2] + delta[7]];
  return { root, logS: st.logS + delta[3], rho, t, pose };
}

/** Whether a parameter sits at a bound that the descent direction pushes against. */
function heldAtBound(pb: Problem, st: State, a: number, direction: number): boolean {
  if (a === 4) return (direction < 0 && st.rho <= 1e-9) || (direction > 0 && st.rho >= RHO_PRIOR.max - 1e-9);
  if (a < PARAM_OFFSET) return false;
  const dof = pb.dofs[a - PARAM_OFFSET];
  const range = getBoneRom(dof.bone).limits[dof.k];
  const value = anglesOf(st.pose, dof.bone)[dof.k];
  return (direction < 0 && value <= range[0] + 1e-6) || (direction > 0 && value >= range[1] - 1e-6);
}

function refine(pb: Problem, start: State, iterations: number): State {
  let st = withTranslation(pb, start);
  let current = evaluate(pb, st, true);
  let mu = 1e-3;
  for (let it = 0; it < iterations; it++) {
    const { cols, vals, r, n, m } = current;
    if (!cols || !vals) break;
    // Normal equations from the sparse rows.
    const A = new Float64Array(n * n);
    const g = new Float64Array(n);
    for (let row = 0; row < m; row++) {
      const c = cols[row];
      const v = vals[row];
      const rv = r[row];
      for (let a = 0; a < c.length; a++) {
        const ca = c[a] * n;
        const va = v[a];
        g[c[a]] += va * rv;
        for (let b = 0; b < c.length; b++) A[ca + c[b]] += va * v[b];
      }
    }
    // Active set: parameters held at a limit by the descent direction stay fixed this step.
    const free: number[] = [];
    for (let a = 0; a < n; a++) {
      if (heldAtBound(pb, st, a, -g[a])) continue;
      if (A[a * n + a] > 0) free.push(a);
    }
    let improved = false;
    for (let attempt = 0; attempt < 8 && !improved; attempt++) {
      const k = free.length;
      const Af = new Float64Array(k * k);
      const gf = new Float64Array(k);
      free.forEach((a, i) => {
        gf[i] = -g[a];
        free.forEach((b, j) => {
          Af[i * k + j] = A[a * n + b];
        });
        Af[i * k + i] += mu * A[a * n + a] + 1e-12;
      });
      const step = choleskySolve(Af, gf, k);
      if (!step || !step.every(Number.isFinite)) {
        mu *= 10;
        continue;
      }
      const delta = new Float64Array(n);
      free.forEach((a, i) => {
        delta[a] = step[i];
      });
      const next = applyStep(pb, st, delta);
      const trial = evaluate(pb, next, false);
      if (trial.cost < current.cost) {
        const gain = current.cost - trial.cost;
        st = next;
        current = evaluate(pb, st, true);
        mu = Math.max(1e-7, mu / 3);
        improved = true;
        if (gain < 1e-6 * Math.max(1e-12, trial.cost) || gain < 1e-14) return st;
      } else {
        mu *= 4;
      }
    }
    if (!improved) break;
  }
  return st;
}

// ── Result ──────────────────────────────────────────────────────────────────────────────────────

function handShape(id: HandShapeId | undefined): HandPreset {
  return HAND_PRESETS.find((preset) => preset.id === id) ?? DEFAULT_HAND_PRESET;
}

function fingerPose(detected: Readonly<DetectedPose>, swapped: boolean): Pose {
  const left = swapped ? detected.hands?.right : detected.hands?.left;
  const right = swapped ? detected.hands?.left : detected.hands?.right;
  return applyHandPresetToPose(applyHandPresetToPose({}, handShape(left), "left"), handShape(right), "right");
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  const out = Math.round(v * f) / f;
  return out === 0 ? 0 : out;
};

function category(pose: Pose, pitch: number, roll: number, grounded: boolean): PosePreset["category"] {
  if (!grounded) return "action";
  if (Math.abs(pitch) > 55 || Math.abs(roll) > 55) return "lying";
  const legs = SIDES.map((side) => ({
    hip: anglesOf(pose, bone(side, "UpperLeg"))[0] + pitch,
    knee: anglesOf(pose, bone(side, "LowerLeg"))[0],
  }));
  if (legs.some((l) => l.hip < 40 && l.knee > 75) || legs.every((l) => l.knee > 120)) return "kneeling";
  if (legs.every((l) => l.hip > 45)) return "sitting";
  return "standing";
}

function neutralResult(missing: KeypointName[], warnings: string[], options: PoseFitOptions): PoseFitResult {
  return {
    preset: {
      id: options.id ?? "photo-pose",
      name: options.name ?? "Pose from photo",
      category: "standing",
      pose: {},
      hips: { orientation: [0, 0, 0] },
      grounded: true,
      tags: ["photo"],
    },
    viewDirection: [0, 0, 1],
    confidence: 0,
    missing,
    warnings,
    unfitted: [...BODY_BONES],
    clamped: [],
    reprojectionError: 0,
    camera: { rootQuaternion: [0, 0, 0, 1], elevation: 0, scale: 0, distance: null, labelsSwapped: false },
    projected: {},
  };
}

/** Relative importance of keypoints for the coverage part of the confidence. */
const COVERAGE_WEIGHT: Readonly<Record<KeypointName, number>> = Object.fromEntries(
  KEYPOINT_NAMES.map((name) => [
    name,
    /Shoulder|Elbow|Wrist|Hip|Knee|Ankle/.test(name) ? 1 : name === "nose" ? 0.6 : 0.3,
  ]),
) as Record<KeypointName, number>;

/** Refines every initial pose of one scale start, then the single-limb alternatives; the best state. */
function solveFrom(problem: Problem, ctx: Ctx, fingers: Pose, iterations: number): State | null {
  const plan = initialPoses(ctx);
  let best: State | null = null;
  let bestCost = Number.POSITIVE_INFINITY;
  const consider = (candidate: State): boolean => {
    const cost = evaluate(problem, candidate, false).cost;
    if (!(cost < bestCost)) return false;
    best = candidate;
    bestCost = cost;
    return true;
  };
  for (const init of plan.starts) {
    const start: State = {
      root: init.root,
      logS: Math.log(ctx.s),
      rho: RHO_PRIOR.mean,
      t: [0, 0, 0],
      pose: { ...fingers, ...init.pose },
    };
    consider(iterations > 0 ? refine(problem, start, iterations) : withTranslation(problem, start));
  }
  // Depth flips of single limbs (and of both arms or both legs), tried on the best refined pose.
  if (iterations > 0) {
    let changed = false;
    for (const alternative of plan.alternatives) {
      const current = best as State | null;
      if (!current) break;
      const trial: State = { ...current, pose: { ...current.pose, ...alternative } };
      if (consider(refine(problem, trial, Math.min(iterations, ALTERNATIVE_ITERATIONS)))) changed = true;
    }
    const current = best as State | null;
    if (changed && current) consider(refine(problem, current, iterations));
  }
  return best as State | null;
}

/**
 * Fits a pose to detected keypoints for the figure with this skeleton layout (e.g.
 * `resolveFigureModel(m).layout`). Deterministic; never throws for a parsed `DetectedPose`.
 */
export function fitPoseFromKeypoints(
  detected: Readonly<DetectedPose>,
  layout: Readonly<SkeletonLayout>,
  options: PoseFitOptions = {},
): PoseFitResult {
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  const iterations = Math.max(0, Math.floor(options.iterations ?? DEFAULT_ITERATIONS));
  const depthWeight = Math.max(0, options.depthWeight ?? DEFAULT_DEPTH_WEIGHT);
  const warnings: string[] = [];
  let obs = observe(detected, minConfidence);
  const swapped = labelsLookSwapped(obs, detected.view);
  if (swapped) {
    obs = swapObservations(obs);
    warnings.push("Left and right looked swapped (left must be the subject's own left); the fit swapped them back.");
  }
  // Reported with the corrected labels, like the fitted figure.
  const missing = KEYPOINT_NAMES.filter((name) => !obs[name]);
  const visible = KEYPOINT_NAMES.filter((name) => obs[name]);
  const landmarks = keypointLandmarks(layout);
  const fingers = fingerPose(detected, swapped);
  const rest = keypointPositions(layout, forwardKinematics(layout, fingers));
  const estimate = estimateScale(obs, rest);
  if (visible.length < 4 || !(estimate > 0) || !Number.isFinite(estimate)) {
    warnings.push("Too few keypoints to fit a pose; the figure keeps a neutral pose.");
    return neutralResult(missing, warnings, options);
  }
  const elevation = viewElevation(detected.view);
  const viewAzimuth = detected.view ? (VIEW_AZIMUTH[detected.view] ?? null) : null;
  const base = { layout, landmarks, rest, height: layout.dims.height, obs, elevation, viewAzimuth };
  // One problem (same normalisation and scale prior) for every start, so their costs compare.
  const problem = buildProblem({ ...base, s: estimate, cue: null }, depthWeight);
  let solved: State | null = null;
  let solvedCost = Number.POSITIVE_INFINITY;
  for (const factor of SCALE_STARTS) {
    const s = estimate * factor;
    const candidate = solveFrom(problem, { ...base, s, cue: facingCue(obs, rest, s) }, fingers, iterations);
    const cost = candidate ? evaluate(problem, candidate, false).cost : Number.POSITIVE_INFINITY;
    if (candidate && cost < solvedCost) {
      solved = candidate;
      solvedCost = cost;
    }
  }
  if (!solved) {
    warnings.push("Too few keypoints to fit a pose; the figure keeps a neutral pose.");
    return neutralResult(missing, warnings, options);
  }
  const best: State = solved;
  const final = evaluate(problem, best, false);

  // Pose: fitted body bones (neutral when unobservable) + the hand shapes.
  const fitted = new Set(problem.dofs.map((d) => d.bone));
  const pose: Pose = {};
  const clamped: PosableBoneName[] = [];
  for (const b of BODY_BONES) {
    if (!fitted.has(b)) continue;
    const a = clampAngles(b, anglesOf(best.pose, b));
    const angles: SemanticAngles = [round(a[0], 1), round(a[1], 1), round(a[2], 1)];
    if (angles.some((v) => !Number.isFinite(v))) continue;
    if (angles[0] !== 0 || angles[1] !== 0 || angles[2] !== 0) pose[b] = angles;
    const rom = getBoneRom(b);
    const atLimit = rom.dofs.some((dof) => {
      const k = dofIndex(dof);
      return Math.abs(a[k] - rom.limits[k][0]) < 0.05 || Math.abs(a[k] - rom.limits[k][1]) < 0.05;
    });
    if (atLimit) clamped.push(b);
  }
  const includesHands = !!(detected.hands?.left || detected.hands?.right);
  if (includesHands) Object.assign(pose, fingers);
  const unfitted = BODY_BONES.filter((b) => !fitted.has(b));

  // Orientation: the camera's yaw is removed (the figure keeps its heading), kept as the view direction.
  const world = quatMultiply(quatConjugate(camFromWorld(elevation)), best.root);
  const { yaw, pitch, roll } = tiltOf(world);
  const e = elevation * DEG2RAD;
  const toCamera = quatRotateVec3(axisRotation(1, -yaw), [0, Math.sin(e), Math.cos(e)]);
  const viewDirection = unit([round(toCamera[0], 4), round(toCamera[1], 4), round(toCamera[2], 4)]) ?? [0, 0, 1];
  const orientation: [number, number, number] = [round(pitch, 1), 0, round(roll, 1)];
  const grounded = detected.grounded !== false;
  const hips: PosePreset["hips"] = { orientation };
  if (!grounded) {
    const tilt = quatMultiply(axisRotation(0, pitch), axisRotation(2, -roll));
    const posedPoints = keypointPositions(layout, forwardKinematics(layout, pose, { position: [0, 0, 0], quaternion: tilt }));
    const lowest = Math.min(...Object.values(posedPoints).map((p) => p[1]));
    const restLowest = Math.min(...Object.values(rest).map((p) => p[1]));
    const sole = layout.rootHeight + restLowest;
    hips.height = round(Math.max(0, -lowest + sole + AIRBORNE_CLEARANCE * base.height) / layout.rootHeight, 3);
  }

  // Projected keypoints and residual error (fractions of the figure's height in the image).
  const aspect = detected.image.height / detected.image.width;
  const sFinal = final.s;
  const project = (X: Readonly<Vec3>): [number, number] => {
    const k = sFinal / Math.max(0.2, 1 - best.rho * X[2]);
    return [k * X[0], k * X[1]];
  };
  let W = 0;
  let ox = 0;
  let oy = 0;
  let qx = 0;
  let qy = 0;
  problem.points.forEach((pt, i) => {
    const p = project(final.X[i]);
    W += pt.w;
    ox += pt.w * pt.o[0];
    oy += pt.w * pt.o[1];
    qx += pt.w * p[0];
    qy += pt.w * p[1];
  });
  const tx = (ox - qx) / W;
  const ty = (oy - qy) / W;
  const projected: PoseFitResult["projected"] = {};
  const all = keypointPositions(layout, final.fk);
  for (const name of KEYPOINT_NAMES) {
    const p = project(all[name]);
    projected[name] = { x: round(tx + p[0], 5), y: round(-(ty + p[1]) / aspect, 5) };
  }
  let sq = 0;
  problem.points.forEach((pt, i) => {
    const p = project(final.X[i]);
    const ex = pt.o[0] - (tx + p[0]);
    const ey = pt.o[1] - (ty + p[1]);
    sq += pt.w * (ex * ex + ey * ey);
  });
  const reprojectionError = Math.sqrt(sq / W) / (sFinal * base.height);

  // Warnings and confidence.
  const groups: [string, readonly PosableBoneName[]][] = [
    ["the legs", ["leftUpperLeg", "rightUpperLeg"]],
    ["the arms", ["leftUpperArm", "rightUpperArm"]],
    ["the head", ["head"]],
  ];
  for (const [label, bones] of groups) {
    if (bones.every((b) => unfitted.includes(b))) warnings.push(`No keypoints for ${label}: they keep a neutral pose.`);
  }
  const hasDepth = visible.some((name) => obs[name]?.d !== null);
  if (!hasDepth) warnings.push("No depth hints: whether limbs point toward or away from the camera was guessed.");
  if (elevation !== 0) warnings.push("High- or low-angle photo: the floor angle is an estimate.");
  const coverageTotal = KEYPOINT_NAMES.reduce((sum, name) => sum + COVERAGE_WEIGHT[name], 0);
  const coverage = visible.reduce((sum, name) => sum + COVERAGE_WEIGHT[name], 0) / coverageTotal;
  const meanConfidence = visible.reduce((sum, name) => sum + (obs[name]?.w ?? 0), 0) / visible.length;
  const quality = Math.exp(-((reprojectionError / 0.05) ** 2));
  const confidence = round(
    Math.max(0, Math.min(1, Math.sqrt(coverage) * Math.sqrt(meanConfidence) * quality * (hasDepth ? 1 : 0.75) * (swapped ? 0.9 : 1))),
    3,
  );

  return {
    preset: {
      id: options.id ?? "photo-pose",
      name: options.name ?? "Pose from photo",
      category: category(pose, pitch, roll, grounded),
      pose,
      hips,
      grounded,
      ...(includesHands ? { includesHands: true } : {}),
      tags: ["photo"],
    },
    viewDirection,
    confidence,
    missing,
    warnings,
    unfitted,
    clamped,
    reprojectionError: round(reprojectionError, 5),
    camera: {
      rootQuaternion: best.root.map((v) => round(v, 6)) as Quat,
      elevation,
      scale: round(sFinal, 6),
      distance: best.rho > 1e-6 ? round(1 / best.rho, 3) : null,
      labelsSwapped: swapped,
    },
    projected,
  };
}
