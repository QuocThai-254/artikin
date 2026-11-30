import { describe, expect, it } from "vitest";

import { HAND_PRESETS } from "@/lib/mannequin/presets/hand";

import {
  DETECTED_POSE_LIMITS,
  DetectedPoseSchema,
  HAND_SHAPE_IDS,
  KEYPOINT_DESCRIPTIONS,
  KEYPOINT_NAMES,
  parseDetectedPose,
} from "./keypoints";

const envelope = { version: 1, source: "test", image: { width: 800, height: 1200 } } as const;

function parseOk(input: unknown) {
  const result = parseDetectedPose(input);
  if (!result.ok) throw new Error(result.error.message);
  return result;
}

describe("detected pose contract (POSEFIT-01)", () => {
  it("lists 27 keypoints in the documented order, each with a description", () => {
    expect(KEYPOINT_NAMES).toHaveLength(27);
    expect(KEYPOINT_NAMES.slice(0, 5)).toEqual(["nose", "leftEye", "rightEye", "leftEar", "rightEar"]);
    expect(KEYPOINT_NAMES.at(-1)).toBe("rightToe");
    expect(Object.keys(KEYPOINT_DESCRIPTIONS).sort()).toEqual([...KEYPOINT_NAMES].sort());
  });

  it("names exactly the hand presets", () => {
    expect([...HAND_SHAPE_IDS]).toEqual(HAND_PRESETS.map((preset) => preset.id));
  });

  it("normalizes a valid detection into the canonical shape and order", () => {
    const { pose, warnings } = parseOk({
      ...envelope,
      keypoints: {
        rightHip: { x: 0.45, y: 0.55, z: 0.01, confidence: 0.9 },
        nose: { x: 0.5, y: 0.1 },
        leftToe: { x: 1.1, y: 0.98, confidence: 0.4 },
      },
      view: "front-left",
      hands: { left: "fist" },
      grounded: true,
      description: "  Standing, weight on the left leg.  ",
    });
    expect(warnings).toEqual([]);
    expect(Object.keys(pose.keypoints)).toEqual(["nose", "rightHip", "leftToe"]);
    expect(pose.keypoints.leftToe).toEqual({ x: 1.1, y: 0.98, confidence: 0.4 });
    expect(pose).toMatchObject({ view: "front-left", hands: { left: "fist" }, grounded: true });
    expect(pose.description).toBe("Standing, weight on the left leg.");
    expect(DetectedPoseSchema.safeParse(pose).success).toBe(true);
  });

  it.each([
    ["no version", { ...envelope, version: undefined, keypoints: {} }, "version"],
    ["a future version", { ...envelope, version: 2, keypoints: {} }, "version"],
    ["an unknown source", { ...envelope, source: "camera", keypoints: {} }, "source"],
    ["a fractional image size", { ...envelope, image: { width: 800.5, height: 1200 }, keypoints: {} }, "image.width"],
    ["a zero image size", { ...envelope, image: { width: 800, height: 0 }, keypoints: {} }, "image.height"],
    ["no keypoints object", { ...envelope, keypoints: [] }, "keypoints"],
  ])("rejects %s", (_label, input, path) => {
    const result = parseDetectedPose(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("INVALID");
      expect(result.error.issues.map((issue) => issue.path)).toContain(path);
    }
  });

  it("never throws on garbage", () => {
    for (const input of [null, undefined, 0, "pose", [], { keypoints: null }, { ...envelope }]) {
      expect(parseDetectedPose(input).ok).toBe(false);
    }
  });

  it("repairs bad optional parts with a warning instead of rejecting the detection", () => {
    const { pose, warnings } = parseOk({
      ...envelope,
      keypoints: {
        nose: { x: 0.5, y: 0.1, z: null, confidence: null },
        neck: { x: 0.5, y: 0.2 },
        leftWrist: { x: 1.6, y: 0.5 },
        rightWrist: { x: "0.3", y: 0.5 },
        leftKnee: { x: 0.4, y: 0.7, z: -3, confidence: 1.5 },
        rightKnee: null,
      },
      view: "sideways",
      hands: { left: "wave", right: null },
      grounded: "yes",
      description: "x".repeat(DETECTED_POSE_LIMITS.descriptionLength + 20),
    });
    expect(pose.keypoints).toEqual({
      nose: { x: 0.5, y: 0.1 },
      leftKnee: { x: 0.4, y: 0.7, z: -DETECTED_POSE_LIMITS.depth, confidence: 1 },
    });
    expect(pose.view).toBeUndefined();
    expect(pose.hands).toBeUndefined();
    expect(pose.grounded).toBeUndefined();
    expect(pose.description).toHaveLength(DETECTED_POSE_LIMITS.descriptionLength);
    expect(warnings.map((warning) => warning.path).sort()).toEqual(
      [
        "description",
        "grounded",
        "hands.left",
        "keypoints.leftKnee.confidence",
        "keypoints.leftKnee.z",
        "keypoints.leftWrist",
        "keypoints.neck",
        "keypoints.rightWrist",
        "view",
      ].sort(),
    );
    expect(DetectedPoseSchema.safeParse(pose).success).toBe(true);
  });
});
