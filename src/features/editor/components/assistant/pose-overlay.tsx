import type { AssistantImageInput } from "@/features/assistant/contract";
import type { DetectedPose, KeypointName } from "@/lib/pose-estimation/keypoints";

/** The user's photo with the keypoints the assistant read, drawn as a skeleton: the subject's left
 * side in amber, the right side in blue, so a left/right mix-up is visible before applying; rings
 * mark where the fitted figure's joints land.
 */

type Side = "left" | "right" | "center";

const BONES: readonly (readonly [KeypointName, KeypointName, Side])[] = [
  ["leftShoulder", "rightShoulder", "center"],
  ["leftHip", "rightHip", "center"],
  ["leftShoulder", "leftHip", "left"],
  ["rightShoulder", "rightHip", "right"],
  ["leftShoulder", "leftElbow", "left"],
  ["leftElbow", "leftWrist", "left"],
  ["rightShoulder", "rightElbow", "right"],
  ["rightElbow", "rightWrist", "right"],
  ["leftWrist", "leftIndex", "left"],
  ["leftWrist", "leftPinky", "left"],
  ["leftWrist", "leftThumb", "left"],
  ["rightWrist", "rightIndex", "right"],
  ["rightWrist", "rightPinky", "right"],
  ["rightWrist", "rightThumb", "right"],
  ["leftHip", "leftKnee", "left"],
  ["leftKnee", "leftAnkle", "left"],
  ["rightHip", "rightKnee", "right"],
  ["rightKnee", "rightAnkle", "right"],
  ["leftAnkle", "leftHeel", "left"],
  ["leftAnkle", "leftToe", "left"],
  ["leftHeel", "leftToe", "left"],
  ["rightAnkle", "rightHeel", "right"],
  ["rightAnkle", "rightToe", "right"],
  ["rightHeel", "rightToe", "right"],
  ["nose", "leftEye", "left"],
  ["nose", "rightEye", "right"],
  ["leftEye", "leftEar", "left"],
  ["rightEye", "rightEar", "right"],
];

const STROKE: Record<Side, string> = {
  left: "stroke-primary",
  right: "stroke-sky-300",
  center: "stroke-foreground/80",
};

const FILL: Record<Side, string> = {
  left: "fill-primary",
  right: "fill-sky-300",
  center: "fill-foreground",
};

const sideOf = (name: KeypointName): Side => (name.startsWith("left") ? "left" : name.startsWith("right") ? "right" : "center");

/** The main joints whose absence the panel mentions (fingers, eyes and ears are optional). */
export const MAIN_KEYPOINTS: readonly KeypointName[] = [
  "leftShoulder",
  "rightShoulder",
  "leftElbow",
  "rightElbow",
  "leftWrist",
  "rightWrist",
  "leftHip",
  "rightHip",
  "leftKnee",
  "rightKnee",
  "leftAnkle",
  "rightAnkle",
];

/** "leftWrist" → "left wrist". */
export function keypointLabel(name: KeypointName): string {
  return name.replace(/([A-Z])/g, " $1").toLowerCase();
}

export function PoseOverlay({
  photo,
  pose,
  fitted,
}: {
  photo: AssistantImageInput;
  pose: DetectedPose;
  /** The fitted figure's joints in image fractions (drawn as rings over the detected points). */
  fitted?: Partial<Record<KeypointName, { x: number; y: number }>>;
}) {
  const { width, height } = photo;
  const point = (name: KeypointName) => {
    const keypoint = pose.keypoints[name];
    return keypoint ? { x: keypoint.x * width, y: keypoint.y * height } : null;
  };
  const radius = Math.max(width, height) * 0.009;
  return (
    <figure className="flex flex-col gap-1.5">
      <div className="relative overflow-hidden rounded-md border border-border bg-muted" data-testid="assistant-pose-overlay">
        {/* A data URL of the user's own photo: next/image adds nothing here. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.dataUrl} width={width} height={height} alt="Your photo" className="block h-auto max-h-72 w-full object-contain" />
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          className="pointer-events-none absolute inset-0 size-full"
          aria-hidden="true"
        >
          {BONES.map(([from, to, side]) => {
            const a = point(from);
            const b = point(to);
            if (!a || !b) return null;
            return (
              <line
                key={`${from}-${to}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                className={STROKE[side]}
                strokeWidth={3}
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {Object.entries(pose.keypoints).map(([name, keypoint]) =>
            keypoint ? (
              <circle
                key={name}
                cx={keypoint.x * width}
                cy={keypoint.y * height}
                r={radius}
                className={`${FILL[sideOf(name as KeypointName)]} stroke-background`}
                strokeWidth={1.5}
                vectorEffect="non-scaling-stroke"
              />
            ) : null,
          )}
          {fitted &&
            MAIN_KEYPOINTS.map((name) => {
              const point = fitted[name];
              return point ? (
                <circle
                  key={`fit-${name}`}
                  data-fitted=""
                  cx={point.x * width}
                  cy={point.y * height}
                  r={radius * 1.9}
                  className="fill-none stroke-foreground/85"
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null;
            })}
        </svg>
      </div>
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-primary" aria-hidden="true" /> Left side
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-sky-300" aria-hidden="true" /> Right side
        </span>
        {fitted && (
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full border border-foreground/85" aria-hidden="true" /> Fitted figure
          </span>
        )}
        <span className="ml-auto tabular-nums">{Object.keys(pose.keypoints).length} points</span>
      </figcaption>
    </figure>
  );
}
