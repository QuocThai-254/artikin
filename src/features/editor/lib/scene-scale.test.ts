import { describe, expect, it } from "vitest";
import { PERSON_HEIGHT_RANGE, sizeScale } from "@/lib/mannequin/size-scale";
import { type SceneMannequin, createDefaultScene } from "@/lib/scene";
import {
  BULB_REACH,
  CAMERA_REACH,
  GRID_LIFT,
  UNIT_SCENE_SCALE,
  bulbPowerScale,
  bulbScale,
  bulbShadowTier,
  cameraLimits,
  cameraNear,
  floorLayout,
  gridFade,
  gridLift,
  gridSteps,
  nearestObjectDistance,
  sceneObjectSizes,
  sceneScale,
  sceneScaleFromSizes,
  shadowCameraRange,
} from "./scene-scale";

const GIANT = 60 / PERSON_HEIGHT_RANGE.max;
const TINY = 0.3 / PERSON_HEIGHT_RANGE.min;

/** The default figure, and a copy showing an imported model at `modelHeight` (ADR-075), at `x`. */
function figures(modelHeight: number, x = 20): SceneMannequin[] {
  const person = createDefaultScene().mannequins[0];
  if (!person) throw new Error("no default figure");
  const model = { source: "local" as const, id: "ab".repeat(32), name: "titan.vrm", format: "vrm" as const };
  return [person, { ...person, id: "fig_model", model, modelHeight, transform: { position: [x, modelHeight / 2, 0], rotation: [0, 0, 0] } }];
}

describe("size and scene scale (SCALE-01)", () => {
  it("is 1 for person-sized objects and proportional outside the mannequin's height range", () => {
    for (const h of [0.8, 1.4, 1.75, 2.2]) expect(sizeScale(h)).toBe(1);
    expect(sizeScale(60)).toBeCloseTo(GIANT, 12);
    expect(sizeScale(0.3)).toBeCloseTo(TINY, 12);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(sizeScale(bad)).toBe(1);
  });

  it("takes the largest and the smallest visible object", () => {
    expect(sceneScaleFromSizes([])).toEqual(UNIT_SCENE_SCALE);
    expect(sceneScaleFromSizes([1.4, 1.75, 1.9])).toEqual(UNIT_SCENE_SCALE);
    expect(sceneScaleFromSizes([1.75, 60, 15])).toEqual({ up: GIANT, down: 1, overall: GIANT });
    expect(sceneScaleFromSizes([0.3, 1.75])).toEqual({ up: 1, down: TINY, overall: 1 });
    expect(sceneScaleFromSizes([0.3])).toEqual({ up: 1, down: TINY, overall: TINY });
    expect(sceneScaleFromSizes([0.3, 60])).toEqual({ up: GIANT, down: TINY, overall: GIANT });
  });

  it("measures figures at their model height (ADR-075) and skips hidden objects", () => {
    const [person, titan] = figures(60);
    expect(sceneObjectSizes({ mannequins: [person, titan], props: [] })).toEqual([1.75, 60]);
    expect(sceneScale({ mannequins: [person, titan], props: [] })).toEqual({ up: GIANT, down: 1, overall: GIANT });
    expect(sceneScale({ mannequins: [person, { ...titan, visible: false }], props: [] })).toEqual(UNIT_SCENE_SCALE);
    expect(sceneObjectSizes({ mannequins: figures(0.3).slice(1), props: [] })).toEqual([0.3]);
  });
});

describe("constants derived from the scene scale (SCALE-02)", () => {
  it("keeps every person-sized value of a person-sized scene", () => {
    expect(cameraLimits(UNIT_SCENE_SCALE)).toEqual({ minDistance: 0.3, maxDistance: 30, frameMinDistance: 0.35, far: 300 });
    for (const d of [0.1, 0.3, 3, 30, 300]) expect(cameraNear(UNIT_SCENE_SCALE, d)).toBe(0.03);
    expect(floorLayout(UNIT_SCENE_SCALE)).toEqual({
      size: 60,
      fadeStart: 7,
      fadeEnd: 22,
      gridSize: 40,
      gridSegments: 40,
      cellSize: 0.25,
      sectionSize: 1,
      gridFadeDistance: 18,
    });
    for (const d of [0.3, 6, 30]) expect(gridLift(UNIT_SCENE_SCALE, d)).toBe(GRID_LIFT);
    for (const d of [0.3, 6, 300]) expect(gridFade(UNIT_SCENE_SCALE, d)).toEqual({ fromCamera: false, distance: 18 });
    for (const d of [0.5, 5, 50]) expect(bulbScale(UNIT_SCENE_SCALE, d)).toBe(1);
    for (const d of [0, 3, 40]) expect(bulbPowerScale(UNIT_SCENE_SCALE, d)).toBe(1);
    expect(shadowCameraRange(UNIT_SCENE_SCALE)).toEqual({ near: 0.05, far: 40 });
  });

  it("reaches 60 m figures and gets close to 0.3 m ones", () => {
    const mixed = sceneScaleFromSizes([0.3, 1.75, 60]);
    const limits = cameraLimits(mixed);
    expect(limits.minDistance).toBeCloseTo(0.3 * TINY, 12);
    expect(limits.frameMinDistance).toBeCloseTo(0.35 * TINY, 12);
    expect(limits.maxDistance).toBe(Math.min(30 * GIANT, CAMERA_REACH));
    expect(limits.far).toBeCloseTo(300 * GIANT, 9);
    // The near plane follows the orbit distance (depth precision) within its scaled bounds.
    expect(cameraNear(mixed, 0.2)).toBeCloseTo(0.03 * TINY, 12);
    expect(cameraNear(mixed, 10)).toBeCloseTo(0.1, 12);
    expect(cameraNear(mixed, 500)).toBeCloseTo(0.03 * GIANT, 12);
    expect(limits.far / cameraNear(mixed, 500)).toBeCloseTo(300 / 0.03, 6);

    const floor = floorLayout(mixed);
    expect(floor.size).toBeCloseTo(60 * GIANT, 9);
    expect(floor.fadeEnd).toBeCloseTo(22 * GIANT, 9);
    expect(floor.size / 2).toBeGreaterThan(floor.fadeEnd);
    expect(shadowCameraRange(mixed)).toEqual({ near: 0.05, far: 40 * GIANT });
    // The grid's lift follows the orbit distance: no flicker from far away, no cut through the feet
    // of a person seen up close.
    expect(gridLift(mixed, 3)).toBeCloseTo(9e-4, 9);
    expect(gridLift(mixed, 150)).toBeCloseTo(0.045, 9);
    expect(gridLift(mixed, 5000)).toBeCloseTo(GRID_LIFT * GIANT, 9);
    expect(gridLift(mixed, 0.1)).toBeCloseTo(GRID_LIFT * TINY, 9);
    // In scaled scenes the grid fades around the camera: only near the camera next to a person (no
    // crowded horizon), and from afar up to 18 m × the scale past the orbit target.
    expect(gridFade(mixed, 0.35)).toEqual({ fromCamera: true, distance: 18 });
    expect(gridFade(mixed, 50)).toEqual({ fromCamera: true, distance: 200 });
    expect(gridFade(mixed, 700).distance).toBeCloseTo(700 + 18 * GIANT, 9);
    expect(gridFade(sceneScaleFromSizes([0.3]), 0.75).distance).toBeCloseTo(18 * TINY, 9);
  });

  it("uses round metre grid steps", () => {
    expect(gridSteps(1)).toEqual({ section: 1, cell: 0.25 });
    expect(gridSteps(GIANT)).toEqual({ section: 20, cell: 5 });
    expect(gridSteps(4)).toEqual({ section: 5, cell: 1 });
    expect(gridSteps(TINY)).toEqual({ section: 0.5, cell: 0.1 });
    expect(gridSteps(0.15)).toEqual({ section: 0.2, cell: 0.05 });
    expect(gridSteps(Number.NaN)).toEqual({ section: 1, cell: 0.25 });
  });

  it("sizes bulbs by the viewing distance within the scene's scale range", () => {
    const giant = sceneScaleFromSizes([1.75, 60]);
    expect(bulbScale(giant, 3)).toBe(1);
    expect(bulbScale(giant, 20)).toBe(4);
    expect(bulbScale(giant, 1000)).toBeCloseTo(GIANT, 12);
    const tiny = sceneScaleFromSizes([0.3]);
    expect(bulbScale(tiny, 0.5)).toBeCloseTo(TINY, 12);
    expect(bulbScale(tiny, 50)).toBe(1);
  });

  it("gives a bulb far from everything in a scene of giants the power to light its nearest object", () => {
    const [person, titan] = figures(60, 30);
    const scene = { mannequins: [person, titan], props: [] };
    const scale = sceneScale(scene);
    // Next to the person (hips at about 0.98 m, radius 0.875 m): physical falloff only.
    expect(nearestObjectDistance(scene, [1.1, 2.4, 0.9])).toBeLessThan(BULB_REACH);
    expect(bulbPowerScale(scale, nearestObjectDistance(scene, [1.1, 2.4, 0.9]))).toBe(1);
    // 45 m from the titan's centre, 15 m from its sphere (radius 30 m): (15 / 3)² = 25 × the power.
    const above: [number, number, number] = [30, 75, 0];
    expect(nearestObjectDistance(scene, above)).toBeCloseTo(15, 6);
    expect(bulbPowerScale(scale, nearestObjectDistance(scene, above))).toBeCloseTo(25, 6);
    // Never more than the scene's own scale squared; nothing visible → nothing to light.
    expect(bulbPowerScale(scale, 1e6)).toBeCloseTo(GIANT * GIANT, 6);
    expect(nearestObjectDistance({ mannequins: [], props: [] }, above)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("shadow detail for people in a scene of giants (SCALE-09)", () => {
  const [person, titan] = figures(60, 30);
  const mixed = { mannequins: [person, titan], props: [] };
  const far: [number, number, number] = [52.9, 77.6, 52.9];
  const near: [number, number, number] = [1.1, 2.4, 0.9];

  it("measures the distance to the nearest person-sized or smaller object only", () => {
    expect(nearestObjectDistance(mixed, far, 1)).toBeCloseTo(Math.hypot(52.9, 77.6 - person.transform.position[1], 52.9) - 0.875, 6);
    expect(nearestObjectDistance(mixed, far)).toBeLessThan(nearestObjectDistance(mixed, far, 1));
    expect(nearestObjectDistance({ mannequins: [titan], props: [] }, far, 1)).toBe(Number.POSITIVE_INFINITY);
  });

  it("gives a bulb far from the people the next tier, at most the top one", () => {
    const scale = sceneScale(mixed);
    expect(bulbShadowTier(1024, 2048, scale, mixed, far)).toBe(2048);
    expect(bulbShadowTier(512, 2048, scale, mixed, far)).toBe(1024);
    expect(bulbShadowTier(2048, 2048, scale, mixed, far)).toBe(2048);
    // A bulb near the people, a giant alone and person-sized scenes keep their tier.
    expect(bulbShadowTier(1024, 2048, scale, mixed, near)).toBe(1024);
    const alone = { mannequins: [titan], props: [] };
    expect(bulbShadowTier(1024, 2048, sceneScale(alone), alone, far)).toBe(1024);
    const people = { mannequins: [person], props: [] };
    expect(bulbShadowTier(1024, 2048, sceneScale(people), people, [0, 30, 0])).toBe(1024);
  });
});
