/**
 * Static models ("props", ADR-074): user-imported files shown as they are, which can't be posed.
 * Pure sizing rules shared by the importer, the editor store and the properties panel. A prop's
 * `size` is its file's bounding-box size in the file's own units; `scale` turns those units into
 * meters (`SceneProp.transform.scale`).
 */

import { SCENE_BOUNDS, type Vec3, clampPropScale } from "@/lib/scene";

/** Largest sides (meters) accepted as the file's own size: glTF's unit is the meter (spec). */
export const PLAUSIBLE_PROP_SIDE = { min: 0.05, max: 20 } as const;

/** Height (meters) a model is fitted to when no unit gives it a plausible size. */
export const FALLBACK_PROP_HEIGHT = 1.7;

/** Unit factors tried after meters: centimeters and millimeters (common exporter settings). */
const OTHER_UNIT_FACTORS = [0.01, 0.001] as const;

const plausible = (side: number) =>
  side >= PLAUSIBLE_PROP_SIDE.min && side <= PLAUSIBLE_PROP_SIDE.max;

/**
 * Which side the panel edits: the height, unless the model is flat (its height under 5 % of its
 * largest side, e.g. a rug), then its largest side.
 */
export function propReferenceAxis(size: Readonly<Vec3>): 0 | 1 | 2 {
  const largest = Math.max(size[0], size[1], size[2]);
  if (size[1] >= largest * 0.05) return 1;
  return size[0] >= size[2] ? 0 : 2;
}

/**
 * The scale of a newly imported static model. Its own size when that is plausible in meters (glTF's
 * unit). Otherwise the plausible reading in centimeters or millimeters (many files are exported in
 * those units) whose height is closest to `FALLBACK_PROP_HEIGHT`, so a 1700-unit statue reads as
 * 1.7 m rather than 17 m. Otherwise it is fitted to `FALLBACK_PROP_HEIGHT` (the largest side for
 * flat models).
 */
export function initialPropScale(size: Readonly<Vec3>): number {
  const largest = Math.max(size[0], size[1], size[2]);
  if (!(largest > 0)) return 1;
  if (plausible(largest)) return 1;
  const reference = size[propReferenceAxis(size)];
  let best: number | null = null;
  let bestDistance = Infinity;
  for (const factor of OTHER_UNIT_FACTORS) {
    if (!plausible(largest * factor)) continue;
    const distance = Math.abs(Math.log((reference * factor) / FALLBACK_PROP_HEIGHT));
    if (distance < bestDistance) {
      best = factor;
      bestDistance = distance;
    }
  }
  return best ?? clampPropScale(size, FALLBACK_PROP_HEIGHT / reference);
}

/** The model's reference side (height, or the largest side when flat) in the scene, in meters. */
export function propReferenceSize(size: Readonly<Vec3>, scale: number): number {
  return size[propReferenceAxis(size)] * scale;
}

/** The scale that gives the reference side `meters`, clamped like stored scales. */
export function scaleForReferenceSize(size: Readonly<Vec3>, meters: number): number {
  const reference = size[propReferenceAxis(size)];
  if (!(reference > 0) || !(meters > 0)) return clampPropScale(size, 1);
  return clampPropScale(size, meters / reference);
}

/** Range of the reference side (meters) the panel offers for this model. */
export function referenceSizeRange(size: Readonly<Vec3>): { min: number; max: number } {
  const largest = Math.max(size[0], size[1], size[2]);
  const reference = size[propReferenceAxis(size)];
  const ratio = largest > 0 ? reference / largest : 1;
  return { min: SCENE_BOUNDS.propSize.min * ratio, max: SCENE_BOUNDS.propSize.max * ratio };
}

/** The model's size in the scene, in meters (`size × scale`). */
export function propSceneSize(size: Readonly<Vec3>, scale: number): Vec3 {
  return [size[0] * scale, size[1] * scale, size[2] * scale];
}

/**
 * Height of the lowest corner of the model's bounding box, relative to its pivot (the box's bottom
 * centre), once turned by `rotation` (`[x, y, z]` degrees, order YXZ: `PropTransform.rotation`).
 * Lifting the model by minus this value puts that corner on the floor. 0 when only turned about Y.
 */
export function propLowestPoint(
  size: Readonly<Vec3>,
  scale: number,
  rotation: Readonly<Vec3>,
): number {
  const [w, h, d] = propSceneSize(size, scale);
  const x = (rotation[0] * Math.PI) / 180;
  const z = (rotation[2] * Math.PI) / 180;
  // Height row of Ry · Rx · Rz: y' = cos x · sin z · X + cos x · cos z · Y − sin x · Z (yaw drops out).
  const rx = Math.cos(x) * Math.sin(z);
  const ry = Math.cos(x) * Math.cos(z);
  const rz = -Math.sin(x);
  return -Math.abs(rx) * (w / 2) + Math.min(0, ry * h) - Math.abs(rz) * (d / 2);
}

/**
 * Height of the highest corner of the model's bounding box above its pivot (the box's bottom
 * centre), once turned by `rotation` like `propLowestPoint`: where its scale handle sits (ADR-075).
 */
export function propHighestPoint(
  size: Readonly<Vec3>,
  scale: number,
  rotation: Readonly<Vec3>,
): number {
  const [w, h, d] = propSceneSize(size, scale);
  const x = (rotation[0] * Math.PI) / 180;
  const z = (rotation[2] * Math.PI) / 180;
  const rx = Math.cos(x) * Math.sin(z);
  const ry = Math.cos(x) * Math.cos(z);
  const rz = -Math.sin(x);
  return Math.abs(rx) * (w / 2) + Math.max(0, ry * h) + Math.abs(rz) * (d / 2);
}

/** A prop name from the file name: without its extension, at most `maxLength` characters. */
export function propNameFromFileName(fileName: string, maxLength: number): string {
  const base = fileName.replace(/\.(glb|vrm)$/i, "").trim();
  return (base || "Model").slice(0, maxLength).trim() || "Model";
}
