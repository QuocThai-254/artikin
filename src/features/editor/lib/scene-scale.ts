/**
 * Scene scale (ARCHITECTURE §9.14). The editor's metre constants (camera clipping and orbit limits,
 * floor and grid, bulb size, shadow range) follow the size of what the scene shows: a scene of 60 m
 * figures looks and handles like a person-sized scene enlarged 27×, a scene of 0.3 m figures like one
 * reduced. Person-sized objects have a size scale of exactly 1 (`sizeScale`), so a scene made only of
 * them gets exactly the constants it always had.
 */

import { type SceneMannequin, type SceneProp, SCENE_BOUNDS } from "@/lib/scene";
import { sizeScale } from "@/lib/mannequin/size-scale";
import { figureHeight } from "@/lib/model-import/figure-model";
import { propSceneSize } from "@/lib/model-import/static-model";

export interface SceneScale {
  /** ≥ 1: how many times larger than a person-sized figure the largest visible object is. */
  up: number;
  /** ≤ 1: how many times smaller than a person-sized figure the smallest visible object is. */
  down: number;
  /** The largest visible object's size scale (1 when nothing is visible). */
  overall: number;
}

export const UNIT_SCENE_SCALE: Readonly<SceneScale> = { up: 1, down: 1, overall: 1 };

/** Sizes (m) of the visible objects: figures' standing heights (with their model height, ADR-075) and static models' largest sides. */
export function sceneObjectSizes(scene: {
  mannequins: readonly SceneMannequin[];
  props: readonly SceneProp[];
}): number[] {
  const sizes: number[] = [];
  for (const m of scene.mannequins) if (m.visible) sizes.push(figureHeight(m));
  for (const p of scene.props) if (p.visible) sizes.push(Math.max(...propSceneSize(p.size, p.transform.scale)));
  return sizes;
}

export function sceneScaleFromSizes(sizes: Iterable<number>): SceneScale {
  let up = 1;
  let down = 1;
  let overall = 0;
  for (const size of sizes) {
    const k = sizeScale(size);
    up = Math.max(up, k);
    down = Math.min(down, k);
    overall = Math.max(overall, k);
  }
  return { up, down, overall: overall > 0 ? overall : 1 };
}

export function sceneScale(scene: { mannequins: readonly SceneMannequin[]; props: readonly SceneProp[] }): SceneScale {
  return sceneScaleFromSizes(sceneObjectSizes(scene));
}

/** A compact, comparable form (React selectors must return stable values). */
export function sceneScaleKey(scale: Readonly<SceneScale>): string {
  return `${scale.up}|${scale.down}|${scale.overall}`;
}

export function parseSceneScaleKey(key: string): SceneScale {
  const [up = 1, down = 1, overall = 1] = key.split("|").map(Number);
  return { up, down, overall };
}

// ── Camera ───────────────────────────────────────────────────────────────────────────────────────

/** Person-sized values (m): near/far clip planes, orbit distance limits, closest framing distance. */
export const CAMERA_NEAR = 0.03;
export const CAMERA_FAR = 300;
export const ORBIT_MIN_DISTANCE = 0.3;
export const ORBIT_MAX_DISTANCE = 30;
export const FRAME_MIN_DISTANCE = 0.35;
/** The near plane follows the orbit distance (1 %) within its scaled bounds: depth precision at any size. */
const NEAR_PER_DISTANCE = 0.01;
/** The farthest orbit distance: the camera stays within the scene bounds wherever its target is. */
export const CAMERA_REACH = SCENE_BOUNDS.maxCameraMeters - SCENE_BOUNDS.maxPositionMeters;

export interface CameraLimits {
  minDistance: number;
  maxDistance: number;
  /** Framing never brings the camera closer than this to its target. */
  frameMinDistance: number;
  far: number;
}

export function cameraLimits(scale: Readonly<SceneScale>): CameraLimits {
  return {
    minDistance: ORBIT_MIN_DISTANCE * scale.down,
    maxDistance: Math.min(ORBIT_MAX_DISTANCE * scale.up, CAMERA_REACH),
    frameMinDistance: FRAME_MIN_DISTANCE * scale.down,
    far: CAMERA_FAR * scale.up,
  };
}

/** The near clip plane for a camera `distance` metres from its orbit target. */
export function cameraNear(scale: Readonly<SceneScale>, distance: number): number {
  const wanted = Number.isFinite(distance) && distance > 0 ? distance * NEAR_PER_DISTANCE : CAMERA_NEAR;
  return Math.min(CAMERA_NEAR * scale.up, Math.max(CAMERA_NEAR * scale.down, wanted));
}

// ── Floor and grid ───────────────────────────────────────────────────────────────────────────────

export interface FloorLayout {
  /** Edge length of the floor plane (m). */
  size: number;
  /** Radial fade into the background (m from the world origin): no horizon line. */
  fadeStart: number;
  fadeEnd: number;
  /** Edge length of the grid plane (m); it is cut in `gridSegments` strips per side. */
  gridSize: number;
  gridSegments: number;
  /** Grid line spacing (m): thin cell lines and thicker section lines. */
  cellSize: number;
  sectionSize: number;
  /** Distance from the origin over which the grid fades out (m). */
  gridFadeDistance: number;
}

/**
 * Round grid spacing for a scale: sections of 1, 2 or 5 × 10ⁿ m (the one nearest to the scale) cut
 * in quarters (fifths for 5): 1 m / 0.25 m for person-sized scenes, 20 m / 5 m around 60 m figures.
 */
export function gridSteps(scale: number): { section: number; cell: number } {
  if (!(scale > 0) || !Number.isFinite(scale)) return { section: 1, cell: 0.25 };
  const decade = 10 ** Math.floor(Math.log10(scale));
  let mantissa = 1;
  let best = Number.POSITIVE_INFINITY;
  for (const candidate of [1, 2, 5, 10]) {
    const distance = Math.abs(Math.log(scale / (candidate * decade)));
    if (distance < best) {
      best = distance;
      mantissa = candidate;
    }
  }
  const section = Number((mantissa * decade).toPrecision(6));
  return { section, cell: Number((section / (mantissa === 5 ? 5 : 4)).toPrecision(6)) };
}

export function floorLayout(scale: Readonly<SceneScale>): FloorLayout {
  const s = scale.overall;
  const { section, cell } = gridSteps(s);
  return {
    size: 60 * s,
    fadeStart: 7 * s,
    fadeEnd: 22 * s,
    gridSize: 40 * s,
    gridSegments: 40,
    cellSize: cell,
    sectionSize: section,
    gridFadeDistance: GRID_FADE * s,
  };
}

/** Person-sized height of the grid above the floor (m): enough to never flicker against it. */
export const GRID_LIFT = 0.002;
const GRID_LIFT_PER_DISTANCE = 3e-4;
/** Person-sized grid fade distance (m, from the world origin). */
export const GRID_FADE = 18;
const GRID_FADE_PER_DISTANCE = 4;

/**
 * Where the grid fades out. Person-sized scenes keep their fade, `GRID_FADE` from the world origin. In
 * a scaled scene the grid fades around the camera instead, over a distance that follows the orbit
 * distance: next to a person in that scene it stays near the camera instead of crowding the horizon;
 * from afar it reaches `GRID_FADE` × the scale past the orbit target, so the grid under a 60 m figure
 * shows.
 */
export function gridFade(scale: Readonly<SceneScale>, distance: number): { fromCamera: boolean; distance: number } {
  const s = scale.overall;
  if (s === 1) return { fromCamera: false, distance: GRID_FADE };
  const near = GRID_FADE * Math.min(1, s);
  const reach = GRID_FADE * Math.max(1, s);
  if (!(Number.isFinite(distance) && distance > 0)) return { fromCamera: true, distance: reach };
  return { fromCamera: true, distance: Math.max(near, Math.min(distance * GRID_FADE_PER_DISTANCE, distance + reach)) };
}

/**
 * Height of the grid above the floor for a camera `distance` meters from its orbit target. Depth
 * precision follows the near plane, which follows that distance (`cameraNear`), so the lift grows
 * with it — it never flickers seen from far above a 60 m figure, and never cuts visibly through the
 * feet of a person seen up close in the same scene. Always `GRID_LIFT` in person-sized scenes.
 */
export function gridLift(scale: Readonly<SceneScale>, distance: number): number {
  const wanted = Number.isFinite(distance) && distance > 0 ? distance * GRID_LIFT_PER_DISTANCE : GRID_LIFT;
  return Math.min(GRID_LIFT * scale.up, Math.max(GRID_LIFT * scale.down, wanted));
}

// ── Bulbs and shadows ────────────────────────────────────────────────────────────────────────────

/** A bulb keeps its person-scene size when seen from this distance or closer (m). */
export const BULB_VIEW_DISTANCE = 5;

/**
 * Size factor of a bulb seen from `cameraDistance` metres. Bulbs are lights, not scene content: they
 * grow with the viewing distance, between the scene's smallest and largest scale, so they stay
 * visible and easy to grab around 60 m figures without dwarfing a person-sized figure seen up close.
 */
export function bulbScale(scale: Readonly<SceneScale>, cameraDistance: number): number {
  const wanted = Number.isFinite(cameraDistance) && cameraDistance > 0 ? cameraDistance / BULB_VIEW_DISTANCE : 1;
  return Math.min(scale.up, Math.max(scale.down, wanted));
}

/** Person-sized point-light shadow camera range (m). */
export const SHADOW_NEAR = 0.05;
export const SHADOW_FAR = 40;

/**
 * Shadow camera range of a bulb: the far plane reaches the largest objects. The near plane stays: the
 * shadow depth bias is tuned for it (`shadow-sampling.ts` makes the bias scale with the distance).
 */
export function shadowCameraRange(scale: Readonly<SceneScale>): { near: number; far: number } {
  return { near: SHADOW_NEAR, far: SHADOW_FAR * scale.up };
}

/** A bulb lights as tuned (inverse square, no extra power) up to this distance from the nearest object (m). */
export const BULB_REACH = 3;

/**
 * Power factor of a bulb `distance` meters from the nearest visible object (`nearestObjectDistance`).
 * Point lights fade with the square of the distance, so a bulb lighting a 60 m figure from 30 m away
 * would hardly show. In a scene with larger-than-life objects, a bulb beyond `BULB_REACH` therefore
 * gets the power it needs to light its nearest object as a bulb at `BULB_REACH` lights a person, up
 * to the scene's scale. Always 1 in person-sized scenes and for bulbs close to something.
 */
export function bulbPowerScale(scale: Readonly<SceneScale>, distance: number): number {
  const k = Math.min(scale.up, Math.max(1, Number.isFinite(distance) ? distance / BULB_REACH : scale.up));
  return k * k;
}

/**
 * Distance (m) from `point` to the nearest visible object, each taken as a sphere: a figure around its
 * hips with half its height as the radius (any pose), a static model around its box centre with half
 * its largest side. Only objects whose size scale is at most `maxSizeScale` count (1: person-sized or
 * smaller). 0 inside one; infinite when none counts.
 */
export function nearestObjectDistance(
  scene: { mannequins: readonly SceneMannequin[]; props: readonly SceneProp[] },
  point: Readonly<[number, number, number]>,
  maxSizeScale = Number.POSITIVE_INFINITY,
): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const m of scene.mannequins) {
    if (!m.visible) continue;
    const height = figureHeight(m);
    if (sizeScale(height) > maxSizeScale) continue;
    const [x, y, z] = m.transform.position;
    nearest = Math.min(nearest, Math.hypot(point[0] - x, point[1] - y, point[2] - z) - 0.5 * height);
  }
  for (const p of scene.props) {
    if (!p.visible) continue;
    const [w, h, d] = propSceneSize(p.size, p.transform.scale);
    const side = Math.max(w, h, d);
    if (sizeScale(side) > maxSizeScale) continue;
    const [x, y, z] = p.transform.position;
    nearest = Math.min(nearest, Math.hypot(point[0] - x, point[1] - (y + h / 2), point[2] - z) - 0.5 * side);
  }
  return Math.max(0, nearest);
}

/**
 * A bulb farther than this (m) from the nearest person-sized or smaller object, in a scene with
 * larger-than-life objects, gets the next shadow-map tier (`bulbShadowTier`): beyond it a 1024 px
 * cube map gives that object texels of more than 4 cm, and the shadow at its feet fades.
 */
export const SHADOW_DETAIL_DISTANCE = 20;

/**
 * Shadow-map edge (px) of a bulb whose scene tier is `tier`. In a scene with larger-than-life objects,
 * a bulb farther than `SHADOW_DETAIL_DISTANCE` from every person-sized or smaller visible object gets
 * the next tier, at most `top`: people next to a giant, lit from far away, keep a dark shadow at their
 * feet. Scenes without giants, giants alone and bulbs near people keep their tier.
 */
export function bulbShadowTier(
  tier: number,
  top: number,
  scale: Readonly<SceneScale>,
  scene: { mannequins: readonly SceneMannequin[]; props: readonly SceneProp[] },
  position: Readonly<[number, number, number]>,
): number {
  if (!(scale.up > 1) || tier >= top) return tier;
  const distance = nearestObjectDistance(scene, position, 1);
  return Number.isFinite(distance) && distance > SHADOW_DETAIL_DISTANCE ? Math.min(top, tier * 2) : tier;
}
