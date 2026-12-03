/**
 * Size scale (ARCHITECTURE §9.14). The metre constants of the engine and the editor (IK handle
 * offsets, camera limits, floor and grid, bulbs, shadow ranges, framing pads) were tuned for figures
 * of the mannequin's own height range. An object `k` times larger (or smaller) than that range is
 * treated like such a figure enlarged by `k`, so those constants are multiplied by `k`. Within the
 * range `k` is exactly 1: every person-sized figure behaves as it always did.
 */

import { PROPORTION_PARAM_BY_KEY, type SkeletonLayout } from "./proportions";

/** Heights (m) the constants were tuned for: the mannequin's own height range. */
export const PERSON_HEIGHT_RANGE: Readonly<{ min: number; max: number }> = {
  min: PROPORTION_PARAM_BY_KEY.height.min,
  max: PROPORTION_PARAM_BY_KEY.height.max,
};

/** How many times larger (> 1) or smaller (< 1) than a person-sized figure an object `meters` tall is. */
export function sizeScale(meters: number): number {
  if (!(meters > 0) || !Number.isFinite(meters)) return 1;
  if (meters > PERSON_HEIGHT_RANGE.max) return meters / PERSON_HEIGHT_RANGE.max;
  if (meters < PERSON_HEIGHT_RANGE.min) return meters / PERSON_HEIGHT_RANGE.min;
  return 1;
}

/** The size scale of a skeleton (from its standing height). */
export function layoutScale(layout: Pick<SkeletonLayout, "proportions">): number {
  return sizeScale(layout.proportions.height);
}
