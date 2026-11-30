/**
 * Pose estimation (ARCHITECTURE §9.12): the detected-keypoint contract, the fitter that turns
 * keypoints into an Artikin pose for a figure, and helpers for camera matching and tests.
 */

export * from "./keypoints";
export { type PoseFitOptions, type PoseFitResult, fitPoseFromKeypoints } from "./fit";
export { VIEW_AZIMUTH, directionFromAngles, headingFrameToWorld, viewElevation, viewLabelFor } from "./camera";
export { type KeypointLandmarks, type Landmark, keypointLandmarks, keypointPositions } from "./landmarks";
export {
  type SyntheticCamera,
  type SyntheticDetection,
  type SyntheticOptions,
  seededRandom,
  synthesizeDetection,
} from "./synthetic";
