/**
 * Detected body keypoints, version 1: the contract between a pose detector (a vision LLM today,
 * an on-device detector later) and the pose fitter (ARCHITECTURE §9.12). Client- and server-safe;
 * depends on zod only.
 *
 * Conventions:
 * - "left" and "right" are the SUBJECT's anatomical sides, never the image's.
 * - `x` is a fraction of the image width (0 = left edge), `y` a fraction of the image height
 *   (0 = top edge). Both may slightly exceed [0, 1] for points just outside the frame.
 * - `z` (optional) is the depth relative to the hip centre in image-width units, negative = closer
 *   to the camera, roughly within [−1, 1]. Detector depth is coarse; the fitter mostly trusts its
 *   ordering (which end of a bone is closer).
 * - `confidence` (optional) is 0..1. A missing keypoint means "not visible or unknown".
 * - `view` is where the camera is relative to the subject: "left" = on the subject's left side.
 * - `hands` names a hand shape (`HAND_PRESETS` id) per hand of the subject.
 * - `grounded: false` marks an airborne subject (jumping, falling); omitted = unknown.
 */

import { z } from "zod";

export const DETECTED_POSE_VERSION = 1;

/** Keypoint names, in this fixed order (normalized documents list keypoints in this order). */
export const KEYPOINT_NAMES = [
  "nose",
  "leftEye",
  "rightEye",
  "leftEar",
  "rightEar",
  "leftShoulder",
  "rightShoulder",
  "leftElbow",
  "rightElbow",
  "leftWrist",
  "rightWrist",
  "leftIndex",
  "rightIndex",
  "leftPinky",
  "rightPinky",
  "leftThumb",
  "rightThumb",
  "leftHip",
  "rightHip",
  "leftKnee",
  "rightKnee",
  "leftAnkle",
  "rightAnkle",
  "leftHeel",
  "rightHeel",
  "leftToe",
  "rightToe",
] as const;

export type KeypointName = (typeof KEYPOINT_NAMES)[number];

/** What each keypoint marks (English), e.g. for a detector prompt. */
export const KEYPOINT_DESCRIPTIONS: Readonly<Record<KeypointName, string>> = {
  nose: "Tip of the nose.",
  leftEye: "Centre of the subject's left eye.",
  rightEye: "Centre of the subject's right eye.",
  leftEar: "Subject's left ear (ear canal).",
  rightEar: "Subject's right ear (ear canal).",
  leftShoulder: "Subject's left shoulder joint.",
  rightShoulder: "Subject's right shoulder joint.",
  leftElbow: "Subject's left elbow joint.",
  rightElbow: "Subject's right elbow joint.",
  leftWrist: "Subject's left wrist joint.",
  rightWrist: "Subject's right wrist joint.",
  leftIndex: "Knuckle at the base of the subject's left index finger.",
  rightIndex: "Knuckle at the base of the subject's right index finger.",
  leftPinky: "Knuckle at the base of the subject's left little finger.",
  rightPinky: "Knuckle at the base of the subject's right little finger.",
  leftThumb: "Tip of the subject's left thumb.",
  rightThumb: "Tip of the subject's right thumb.",
  leftHip: "Subject's left hip joint (head of the thigh bone).",
  rightHip: "Subject's right hip joint (head of the thigh bone).",
  leftKnee: "Subject's left knee joint.",
  rightKnee: "Subject's right knee joint.",
  leftAnkle: "Subject's left ankle joint.",
  rightAnkle: "Subject's right ankle joint.",
  leftHeel: "Back of the subject's left heel.",
  rightHeel: "Back of the subject's right heel.",
  leftToe: "Tip of the subject's left big toe.",
  rightToe: "Tip of the subject's right big toe.",
};

export const DETECTED_POSE_SOURCES = ["llm", "mediapipe", "test"] as const;
export type DetectedPoseSource = (typeof DETECTED_POSE_SOURCES)[number];

/** Where the camera is relative to the subject ("left" = on the subject's left side). */
export const DETECTED_POSE_VIEWS = [
  "front",
  "back",
  "left",
  "right",
  "front-left",
  "front-right",
  "back-left",
  "back-right",
  "above",
  "below",
] as const;
export type DetectedPoseView = (typeof DETECTED_POSE_VIEWS)[number];

/** `HAND_PRESETS` ids (kept in sync by a unit test). */
export const HAND_SHAPE_IDS = [
  "relaxed",
  "fist",
  "open",
  "flat",
  "point",
  "peace",
  "thumbs-up",
  "grip",
  "pinch",
  "claw",
] as const;
export type HandShapeId = (typeof HAND_SHAPE_IDS)[number];

export const DETECTED_POSE_LIMITS = {
  /** Accepted `x`/`y` window; points further outside the frame are dropped. */
  coordinate: { min: -0.25, max: 1.25 },
  /** `z` is clamped to ±this, in image-width units. */
  depth: 2,
  /** Longest accepted image side, in pixels. */
  imageSide: 65_536,
  descriptionLength: 300,
} as const;

export interface DetectedKeypoint {
  x: number;
  y: number;
  z?: number;
  confidence?: number;
}

export type DetectedKeypoints = Partial<Record<KeypointName, DetectedKeypoint>>;

export interface DetectedPose {
  version: typeof DETECTED_POSE_VERSION;
  source: DetectedPoseSource;
  /** Size in pixels of the image the detector saw. */
  image: { width: number; height: number };
  keypoints: DetectedKeypoints;
  view?: DetectedPoseView;
  hands?: { left?: HandShapeId; right?: HandShapeId };
  grounded?: boolean;
  description?: string;
}

export interface DetectedPoseIssue {
  /** Dot path inside the document, e.g. `keypoints.leftWrist.x`; `""` for the document itself. */
  path: string;
  message: string;
}

export type DetectedPoseParseResult =
  | { ok: true; pose: DetectedPose; warnings: DetectedPoseIssue[] }
  | { ok: false; error: { code: "INVALID"; message: string; issues: DetectedPoseIssue[] } };

const { coordinate: COORDINATE, depth: DEPTH } = DETECTED_POSE_LIMITS;

const ImageSideSchema = z.number().int().positive().max(DETECTED_POSE_LIMITS.imageSide);

export const DetectedKeypointSchema = z.object({
  x: z.number().min(COORDINATE.min).max(COORDINATE.max),
  y: z.number().min(COORDINATE.min).max(COORDINATE.max),
  z: z.number().min(-DEPTH).max(DEPTH).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

const keypointsShape = Object.fromEntries(
  KEYPOINT_NAMES.map((name) => [name, DetectedKeypointSchema.optional()]),
) as Record<KeypointName, z.ZodOptional<typeof DetectedKeypointSchema>>;

const HandShapeSchema = z.enum(HAND_SHAPE_IDS);
const ViewSchema = z.enum(DETECTED_POSE_VIEWS);

/**
 * The canonical (strict) shape of a normalized document, e.g. for a JSON Schema of the detector
 * output (`z.toJSONSchema`). Untrusted input goes through {@link parseDetectedPose} instead.
 */
export const DetectedPoseSchema = z.object({
  version: z.literal(DETECTED_POSE_VERSION),
  source: z.enum(DETECTED_POSE_SOURCES),
  image: z.object({ width: ImageSideSchema, height: ImageSideSchema }),
  keypoints: z.object(keypointsShape),
  view: ViewSchema.optional(),
  hands: z.object({ left: HandShapeSchema.optional(), right: HandShapeSchema.optional() }).optional(),
  grounded: z.boolean().optional(),
  description: z.string().max(DETECTED_POSE_LIMITS.descriptionLength).optional(),
}) satisfies z.ZodType<DetectedPose>;

// Structural envelope; the optional parts are normalized field by field so that one bad keypoint
// or label never rejects a whole detection.
const EnvelopeSchema = z.object({
  version: z.literal(DETECTED_POSE_VERSION),
  source: z.enum(DETECTED_POSE_SOURCES),
  image: z.object({ width: ImageSideSchema, height: ImageSideSchema }),
  keypoints: z.record(z.string(), z.unknown()),
  view: z.unknown().optional(),
  hands: z.unknown().optional(),
  grounded: z.unknown().optional(),
  description: z.unknown().optional(),
});

// `null` stands for "absent": strict structured-output modes emit nulls for optional fields.
const LooseKeypointSchema = z.object({
  x: z.number(),
  y: z.number(),
  z: z.number().nullish(),
  confidence: z.number().nullish(),
});

const KEYPOINT_NAME_SET: ReadonlySet<string> = new Set(KEYPOINT_NAMES);

export function isKeypointName(name: string): name is KeypointName {
  return KEYPOINT_NAME_SET.has(name);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const inWindow = (value: number) => value >= COORDINATE.min && value <= COORDINATE.max;

function normalizeKeypoint(
  name: KeypointName,
  raw: unknown,
  warnings: DetectedPoseIssue[],
): DetectedKeypoint | undefined {
  if (raw === null || raw === undefined) return undefined;
  const path = `keypoints.${name}`;
  const parsed = LooseKeypointSchema.safeParse(raw);
  if (!parsed.success) {
    warnings.push({ path, message: "Dropped: x and y must be finite numbers." });
    return undefined;
  }
  const { x, y, z: depth, confidence } = parsed.data;
  if (!inWindow(x) || !inWindow(y)) {
    warnings.push({ path, message: "Dropped: the point lies too far outside the image." });
    return undefined;
  }
  const point: DetectedKeypoint = { x, y };
  if (depth !== null && depth !== undefined) {
    point.z = clamp(depth, -DEPTH, DEPTH);
    if (point.z !== depth) warnings.push({ path: `${path}.z`, message: `Clamped to ±${DEPTH}.` });
  }
  if (confidence !== null && confidence !== undefined) {
    point.confidence = clamp(confidence, 0, 1);
    if (point.confidence !== confidence) {
      warnings.push({ path: `${path}.confidence`, message: "Clamped to [0, 1]." });
    }
  }
  return point;
}

function normalizeHands(raw: unknown, warnings: DetectedPoseIssue[]): DetectedPose["hands"] {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    warnings.push({ path: "hands", message: "Dropped: expected an object." });
    return undefined;
  }
  const hands: { left?: HandShapeId; right?: HandShapeId } = {};
  for (const side of ["left", "right"] as const) {
    const value = (raw as Record<string, unknown>)[side];
    if (value === null || value === undefined) continue;
    const parsed = HandShapeSchema.safeParse(value);
    if (parsed.success) hands[side] = parsed.data;
    else warnings.push({ path: `hands.${side}`, message: "Dropped: unknown hand shape." });
  }
  return hands.left || hands.right ? hands : undefined;
}

/**
 * Validates and normalizes an untrusted detection. The envelope (`version`, `source`, `image`,
 * a `keypoints` object) must be valid, otherwise the result is `INVALID`. Everything else is
 * repaired with a warning: unknown or malformed keypoints and points far outside the image are
 * dropped, `z` and `confidence` clamped, unknown views and hand shapes dropped, a long description
 * truncated. `null` counts as absent. Never throws.
 */
export function parseDetectedPose(input: unknown): DetectedPoseParseResult {
  const envelope = EnvelopeSchema.safeParse(input);
  if (!envelope.success) {
    const issues = envelope.error.issues.map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    const first = issues[0];
    return {
      ok: false,
      error: {
        code: "INVALID",
        message: first ? `${first.path || "detection"}: ${first.message}` : "Invalid detection.",
        issues,
      },
    };
  }
  const raw = envelope.data;
  const warnings: DetectedPoseIssue[] = [];

  for (const name of Object.keys(raw.keypoints)) {
    if (!isKeypointName(name)) {
      warnings.push({ path: `keypoints.${name}`, message: "Dropped: unknown keypoint." });
    }
  }
  const keypoints: DetectedKeypoints = {};
  for (const name of KEYPOINT_NAMES) {
    const point = normalizeKeypoint(name, raw.keypoints[name], warnings);
    if (point) keypoints[name] = point;
  }

  const pose: DetectedPose = {
    version: DETECTED_POSE_VERSION,
    source: raw.source,
    image: { width: raw.image.width, height: raw.image.height },
    keypoints,
  };

  if (raw.view !== null && raw.view !== undefined) {
    const view = ViewSchema.safeParse(raw.view);
    if (view.success) pose.view = view.data;
    else warnings.push({ path: "view", message: "Dropped: unknown view." });
  }
  const hands = normalizeHands(raw.hands, warnings);
  if (hands) pose.hands = hands;
  if (raw.grounded !== null && raw.grounded !== undefined) {
    if (typeof raw.grounded === "boolean") pose.grounded = raw.grounded;
    else warnings.push({ path: "grounded", message: "Dropped: expected a boolean." });
  }
  if (raw.description !== null && raw.description !== undefined) {
    if (typeof raw.description !== "string") {
      warnings.push({ path: "description", message: "Dropped: expected a string." });
    } else {
      const text = raw.description.trim();
      const max = DETECTED_POSE_LIMITS.descriptionLength;
      if (text.length > max) {
        warnings.push({ path: "description", message: `Truncated to ${max} characters.` });
      }
      if (text) pose.description = text.slice(0, max);
    }
  }
  return { ok: true, pose, warnings };
}
