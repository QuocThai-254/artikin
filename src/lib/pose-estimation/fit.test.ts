import { describe, expect, it } from "vitest";

import { getFigureModel, groundedHipsHeight } from "@/lib/mannequin/figure-model";
import { forwardKinematics } from "@/lib/mannequin/kinematics";
import { applyPosePresetToPose, clampPose, isFingerBone, isPoseWithinLimits } from "@/lib/mannequin/pose-math";
import { BODY_PRESETS } from "@/lib/mannequin/presets/body";
import { HAND_FIST, HAND_POINT } from "@/lib/mannequin/presets/hand";
import { POSE_JUMP, POSE_PRESETS, POSE_SIT_ON_CHAIR } from "@/lib/mannequin/presets/pose";
import type { PosePreset } from "@/lib/mannequin/presets/types";
import type { SkeletonLayout } from "@/lib/mannequin/proportions";
import { type Vec3, vecLength, vecSub } from "@/lib/mannequin/quat";
import { analyzeRig } from "@/lib/model-import/analysis";
import { createHumanoidFixture, fixtureRigSource } from "@/lib/model-import/testing/humanoid-fixture";

import { fitPoseFromKeypoints } from "./fit";
import { type DetectedKeypoints, type DetectedPose, KEYPOINT_NAMES, type KeypointName } from "./keypoints";
import { rotationAngleDeg } from "./math";
import { type SyntheticCamera, type SyntheticOptions, seededRandom, synthesizeDetection } from "./synthetic";

/** Joints compared after aligning the roots (MPJPE), scaled to a 1.75 m figure. */
const JOINTS = [
  "spine",
  "chest",
  "neck",
  "head",
  "leftUpperArm",
  "rightUpperArm",
  "leftLowerArm",
  "rightLowerArm",
  "leftHand",
  "rightHand",
  "leftUpperLeg",
  "rightUpperLeg",
  "leftLowerLeg",
  "rightLowerLeg",
  "leftFoot",
  "rightFoot",
] as const;

const DEFAULT_LAYOUT = getFigureModel("classic-wooden").layout;
/** Detector-like noise: 2D σ 1 % and depth σ 4 % of the figure's image height. */
const TYPICAL: SyntheticOptions = { noise: 0.01, depthNoise: 0.04 };

const VIEWS: Record<string, SyntheticCamera> = {
  front: { azimuth: 0, elevation: 0 },
  back: { azimuth: 180, elevation: 0 },
  left: { azimuth: 90, elevation: 0 },
  frontLeft: { azimuth: 45, elevation: 10 },
  backRight: { azimuth: -135, elevation: 10 },
};

function presetPose(preset: Readonly<PosePreset>) {
  const [pitch, , roll] = preset.hips?.orientation ?? [0, 0, 0];
  return { pose: applyPosePresetToPose({}, preset), orientation: [pitch, 0, roll] as Vec3 };
}

function roundTrip(
  layout: Readonly<SkeletonLayout>,
  preset: Readonly<PosePreset>,
  camera: SyntheticCamera,
  options: SyntheticOptions,
) {
  const { pose, orientation } = presetPose(preset);
  const syn = synthesizeDetection(layout, pose, orientation, camera, options);
  const fit = fitPoseFromKeypoints(syn.detection, layout);
  const fk = forwardKinematics(layout, fit.preset.pose, { position: [0, 0, 0], quaternion: fit.camera.rootQuaternion });
  const k = 1.75 / layout.dims.height;
  const errors = JOINTS.map((j) => vecLength(vecSub(vecSub(fk.positions[j], fk.positions.hips), syn.joints[j])) * k);
  return {
    fit,
    syn,
    mean: errors.reduce((a, b) => a + b, 0) / errors.length,
    max: Math.max(...errors),
    rootError: rotationAngleDeg(fit.camera.rootQuaternion, syn.rootQuaternion),
  };
}

const average = (values: readonly number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const quantile = (values: readonly number[], q: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
};

function expectSane(fit: ReturnType<typeof fitPoseFromKeypoints>) {
  const numbers = [
    ...Object.values(fit.preset.pose).flat(),
    ...(fit.preset.hips?.orientation ?? []),
    fit.preset.hips?.height ?? 0,
    ...fit.viewDirection,
    ...fit.camera.rootQuaternion,
    fit.confidence,
    fit.reprojectionError,
  ];
  expect(numbers.every(Number.isFinite)).toBe(true);
  expect(isPoseWithinLimits(fit.preset.pose)).toBe(true);
  expect(clampPose(fit.preset.pose)).toEqual(fit.preset.pose);
  expect(vecLength(fit.viewDirection)).toBeCloseTo(1, 3);
  expect(fit.confidence).toBeGreaterThanOrEqual(0);
  expect(fit.confidence).toBeLessThanOrEqual(1);
  expect(fit.preset.hips?.orientation?.[1]).toBe(0);
}

describe("pose fitter", () => {
  it("POSEFIT-02 recovers all 19 pose presets from five camera angles with detector noise", () => {
    const means: number[] = [];
    const maxes: number[] = [];
    const roots: number[] = [];
    POSE_PRESETS.forEach((preset, pi) => {
      Object.values(VIEWS).forEach((camera, vi) => {
        const result = roundTrip(DEFAULT_LAYOUT, preset, camera, { ...TYPICAL, seed: 100 + 7 * pi + vi });
        expectSane(result.fit);
        means.push(result.mean);
        maxes.push(result.max);
        roots.push(result.rootError);
      });
    });
    expect(means).toHaveLength(95);
    // Measured: mean 2.9 cm, p90 4 cm, worst joint 25 cm (a jump seen from behind); root 6.7° mean.
    expect(average(means)).toBeLessThan(0.035);
    expect(quantile(means, 0.9)).toBeLessThan(0.05);
    expect(Math.max(...maxes)).toBeLessThan(0.3);
    expect(average(roots)).toBeLessThan(9);
    expect(Math.max(...roots)).toBeLessThan(25);
  }, 120_000);

  it("POSEFIT-03 stays close with dropped keypoints and coarse depth", () => {
    const means: number[] = [];
    const maxes: number[] = [];
    POSE_PRESETS.forEach((preset, pi) => {
      for (const camera of [VIEWS.frontLeft, VIEWS.back]) {
        const result = roundTrip(DEFAULT_LAYOUT, preset, camera, {
          noise: 0.015,
          depthNoise: 0.06,
          dropRate: 0.1,
          seed: 500 + 3 * pi + camera.azimuth,
        });
        expectSane(result.fit);
        means.push(result.mean);
        maxes.push(result.max);
      }
    });
    // Measured over 19 poses × 7 views: mean 4.2 cm, p90 of the worst joint 18 cm; a few limbs
    // with a missing joint and contradicting depth hints still flip (up to ~60 cm at the foot).
    expect(average(means)).toBeLessThan(0.055);
    expect(quantile(maxes, 0.9)).toBeLessThan(0.25);
    expect(maxes.filter((m) => m > 0.4).length).toBeLessThanOrEqual(2);
  }, 120_000);

  it("POSEFIT-04 fits every body preset (proportions from the layout)", () => {
    const means: number[] = [];
    BODY_PRESETS.forEach((body, bi) => {
      const layout = getFigureModel(body.id).layout;
      for (const preset of [POSE_PRESETS[3], POSE_SIT_ON_CHAIR]) {
        const result = roundTrip(layout, preset, VIEWS.frontLeft, { ...TYPICAL, seed: 900 + bi });
        expectSane(result.fit);
        expect(result.mean, `${body.id} ${preset.id}`).toBeLessThan(0.09);
        means.push(result.mean);
      }
    });
    expect(average(means)).toBeLessThan(0.045);
  });

  it("POSEFIT-05 fits an imported model's layout", () => {
    const layout = analyzeRig(fixtureRigSource(createHumanoidFixture({ flavor: "vrm1" })), { key: "test" }).figureModel.layout;
    const means: number[] = [];
    for (const preset of [POSE_PRESETS[0], POSE_PRESETS[4], POSE_SIT_ON_CHAIR, POSE_PRESETS[12]]) {
      for (const camera of [VIEWS.front, VIEWS.left]) {
        const result = roundTrip(layout, preset, camera, { ...TYPICAL, seed: 1300 + camera.azimuth });
        expectSane(result.fit);
        means.push(result.mean);
      }
    }
    expect(average(means)).toBeLessThan(0.05);
  });

  it("POSEFIT-06 is deterministic and never leaves the range of motion or returns NaN", () => {
    const { pose, orientation } = presetPose(POSE_PRESETS[12]);
    const detection = synthesizeDetection(DEFAULT_LAYOUT, pose, orientation, VIEWS.frontLeft, { ...TYPICAL, seed: 7 }).detection;
    expect(fitPoseFromKeypoints(detection, DEFAULT_LAYOUT)).toEqual(fitPoseFromKeypoints(detection, DEFAULT_LAYOUT));

    const random = seededRandom(99);
    const base: Omit<DetectedPose, "keypoints"> = { version: 1, source: "test", image: { width: 640, height: 960 } };
    const garbage: DetectedKeypoints[] = [];
    for (let trial = 0; trial < 12; trial++) {
      const keypoints: DetectedKeypoints = {};
      for (const name of KEYPOINT_NAMES) {
        if (random() < 0.85) keypoints[name] = { x: random() * 1.5 - 0.25, y: random() * 1.5 - 0.25, z: random() * 2 - 1, confidence: random() };
      }
      garbage.push(keypoints);
    }
    const all = (point: { x: number; y: number }) =>
      Object.fromEntries(KEYPOINT_NAMES.map((name) => [name, { ...point }])) as DetectedKeypoints;
    garbage.push(all({ x: 0.5, y: 0.5 }), all({ x: 1.25, y: -0.25 }));
    garbage.push(Object.fromEntries(KEYPOINT_NAMES.map((name, i) => [name, { x: 0.5, y: i / 30 }])) as DetectedKeypoints);
    for (const keypoints of garbage) expectSane(fitPoseFromKeypoints({ ...base, keypoints, view: "front" }, DEFAULT_LAYOUT));
  });

  it("POSEFIT-07 leaves bones without keypoints neutral and reports them", () => {
    const { pose, orientation } = presetPose(POSE_PRESETS[18]);
    const legs: KeypointName[] = KEYPOINT_NAMES.filter((name) => /Hip|Knee|Ankle|Heel|Toe/.test(name));
    const syn = synthesizeDetection(DEFAULT_LAYOUT, pose, orientation, VIEWS.front, { ...TYPICAL, drop: legs, seed: 3 });
    const fit = fitPoseFromKeypoints(syn.detection, DEFAULT_LAYOUT);
    expectSane(fit);
    expect(fit.missing).toEqual(legs);
    for (const bone of ["leftUpperLeg", "rightLowerLeg", "leftFoot", "rightToes"] as const) {
      expect(fit.unfitted).toContain(bone);
      expect(fit.preset.pose[bone]).toBeUndefined();
    }
    expect(fit.unfitted).not.toContain("leftUpperArm");
    expect(fit.warnings.some((w) => w.includes("legs"))).toBe(true);

    const few = fitPoseFromKeypoints(
      { ...syn.detection, keypoints: { nose: { x: 0.5, y: 0.1 }, leftEye: { x: 0.52, y: 0.09 }, rightEye: { x: 0.48, y: 0.09 } } },
      DEFAULT_LAYOUT,
    );
    expectSane(few);
    expect(few.confidence).toBe(0);
    expect(few.preset.pose).toEqual({});
    expect(few.warnings[0]).toMatch(/Too few keypoints/);
  });

  it("POSEFIT-08 swaps mirrored left/right labels back and recovers the camera direction", () => {
    const { pose, orientation } = presetPose(POSE_PRESETS[3]);
    const syn = synthesizeDetection(DEFAULT_LAYOUT, pose, orientation, VIEWS.front, { ...TYPICAL, seed: 11 });
    const mirrored: DetectedKeypoints = {};
    for (const [name, point] of Object.entries(syn.detection.keypoints) as [KeypointName, NonNullable<DetectedKeypoints[KeypointName]>][]) {
      const other = name.startsWith("left") ? `right${name.slice(4)}` : name.startsWith("right") ? `left${name.slice(5)}` : name;
      mirrored[other as KeypointName] = point;
    }
    const fit = fitPoseFromKeypoints({ ...syn.detection, keypoints: mirrored }, DEFAULT_LAYOUT);
    expect(fit.camera.labelsSwapped).toBe(true);
    expect(fit.warnings.some((w) => w.includes("swapped"))).toBe(true);
    expect(rotationAngleDeg(fit.camera.rootQuaternion, syn.rootQuaternion)).toBeLessThan(20);

    // Level cameras: the direction toward the photo's camera, in the figure's heading frame.
    for (const azimuth of [0, 60, 90, 135, -100]) {
      for (const preset of [POSE_PRESETS[0], POSE_PRESETS[5], POSE_SIT_ON_CHAIR]) {
        const { fit: f, syn: s } = roundTrip(DEFAULT_LAYOUT, preset, { azimuth, elevation: 0 }, { ...TYPICAL, seed: 40 + azimuth });
        const dot = f.viewDirection[0] * s.viewDirection[0] + f.viewDirection[1] * s.viewDirection[1] + f.viewDirection[2] * s.viewDirection[2];
        expect((Math.acos(Math.min(1, dot)) * 180) / Math.PI, `${preset.id} at ${azimuth}°`).toBeLessThan(12);
      }
    }
  });

  it("POSEFIT-09 builds a PosePreset: hand shapes, airborne height, ids", () => {
    const { pose, orientation } = presetPose(POSE_SIT_ON_CHAIR);
    const syn = synthesizeDetection(DEFAULT_LAYOUT, pose, orientation, VIEWS.frontLeft, {
      ...TYPICAL,
      seed: 5,
      hands: { left: "fist", right: "point" },
    });
    const fit = fitPoseFromKeypoints(syn.detection, DEFAULT_LAYOUT, { id: "my-photo", name: "My photo" });
    expect(fit.preset).toMatchObject({ id: "my-photo", name: "My photo", grounded: true, includesHands: true, category: "sitting" });
    expect(fit.preset.pose.leftIndexIntermediate).toEqual(HAND_FIST.fingers.IndexIntermediate);
    expect(fit.preset.pose.rightIndexIntermediate ?? [0, 0, 0]).toEqual(HAND_POINT.fingers.IndexIntermediate ?? [0, 0, 0]);
    const plain = fitPoseFromKeypoints({ ...syn.detection, hands: undefined }, DEFAULT_LAYOUT);
    expect(plain.preset.includesHands).toBeUndefined();
    expect(Object.keys(plain.preset.pose).some((bone) => isFingerBone(bone as keyof typeof plain.preset.pose))).toBe(false);

    const jump = presetPose(POSE_JUMP);
    const airborne = synthesizeDetection(DEFAULT_LAYOUT, jump.pose, jump.orientation, VIEWS.left, { ...TYPICAL, seed: 6, grounded: false });
    const jumped = fitPoseFromKeypoints(airborne.detection, DEFAULT_LAYOUT);
    expect(jumped.preset.grounded).toBe(false);
    expect(jumped.preset.category).toBe("action");
    // Applied like the store does (× the standing hips height), the feet clear the floor.
    const model = getFigureModel("classic-wooden");
    const [pitch, , roll] = jumped.preset.hips?.orientation ?? [0, 0, 0];
    const hipsY = (jumped.preset.hips?.height ?? 0) * groundedHipsHeight(model, {}, [0, 0, 0]);
    expect(hipsY - groundedHipsHeight(model, jumped.preset.pose, [pitch, 0, roll])).toBeGreaterThan(0.1);
  });
});
