/**
 * Uniform scaling of a figure model (ADR-075). A figure can show its imported model at a height of
 * its own: every length of the model — joint offsets, rest positions, segment lengths, body
 * dimensions, grounding samples — is multiplied by one factor, so proportions, pose angles and the
 * range of motion stay the same. Pure TypeScript (no three.js); the renderer applies the same factor
 * to the figure's root object instead.
 */

import type { FigureModel } from "@/lib/mannequin/figure-model";
import type { BodyDims, SkeletonLayout } from "@/lib/mannequin/proportions";
import type { Vec3 } from "@/lib/mannequin/quat";

/** Dimensionless entries of `BodyDims` (everything else is a length in meters). */
const UNITLESS_DIMS = new Set(["muscularity"]);

const scaleVec = (v: Readonly<Vec3>, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s];

function scaleEach<K extends string, V>(
  record: Readonly<Record<K, V>>,
  scale: (value: V) => V,
): Record<K, V> {
  const out = {} as Record<K, V>;
  for (const key of Object.keys(record) as K[]) out[key] = scale(record[key]);
  return out;
}

function scaleLengths(value: unknown, s: number, key?: string): unknown {
  if (typeof value === "number")
    return key !== undefined && UNITLESS_DIMS.has(key) ? value : value * s;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scaleLengths(v, s, k);
    return out;
  }
  return value;
}

/** A body's dimensions × `s` (lengths only; `muscularity` is a ratio). */
export function scaleBodyDims(dims: Readonly<BodyDims>, s: number): BodyDims {
  return scaleLengths(dims, s) as BodyDims;
}

/** A skeleton layout × `s`: positions, offsets, lengths and dimensions; rotations unchanged. */
export function scaleSkeletonLayout(layout: Readonly<SkeletonLayout>, s: number): SkeletonLayout {
  return {
    ...layout,
    proportions: { ...layout.proportions, height: layout.proportions.height * s },
    rootHeight: layout.rootHeight * s,
    offsets: scaleEach(layout.offsets, (v) => scaleVec(v, s)),
    restPositions: scaleEach(layout.restPositions, (v) => scaleVec(v, s)),
    lengths: scaleEach(layout.lengths, (v) => v * s),
    dims: scaleBodyDims(layout.dims, s),
  };
}

/**
 * The model scaled uniformly by `factor` (> 0), with its own cache key; `factor` 1 returns `model`
 * itself. The geometry shares every attribute but the positions.
 */
export function scaleFigureModel(model: FigureModel, factor: number): FigureModel {
  if (factor === 1 || !(factor > 0)) return model;
  const source = model.geometry.positions;
  const positions = new Float32Array(source.length);
  for (let i = 0; i < source.length; i++) positions[i] = source[i] * factor;
  return {
    key: `${model.key}|x${factor}`,
    proportions: { ...model.proportions, height: model.proportions.height * factor },
    layout: scaleSkeletonLayout(model.layout, factor),
    geometry: { ...model.geometry, positions },
  };
}
