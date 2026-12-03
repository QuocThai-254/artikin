import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { Vec3 } from "@/lib/scene";

import {
  FALLBACK_PROP_HEIGHT,
  initialPropScale,
  propHighestPoint,
  propLowestPoint,
  propNameFromFileName,
  propReferenceAxis,
  propReferenceSize,
  propSceneSize,
  referenceSizeRange,
  scaleForReferenceSize,
} from "./static-model";

describe("static model sizing (ADR-074)", () => {
  it.each<[string, Vec3, number]>([
    ["a 1.8 m statue in meters", [0.6, 1.8, 0.5], 1],
    ["a 30 cm vase in meters", [0.3, 0.3, 0.3], 1],
    ["a 12 m building in meters", [12, 8, 10], 1],
    ["a statue in centimeters", [60, 180, 50], 0.01],
    ["a statue in millimeters (not a 17 m giant)", [600, 1700, 500], 0.001],
    ["a car in millimeters", [4500, 1400, 1800], 0.001],
  ])("keeps the file's units when plausible: %s", (_label, size, scale) => {
    expect(initialPropScale(size)).toBe(scale);
  });

  it("fits sizes that no unit makes plausible to 1.7 m", () => {
    for (const size of [
      [0.001, 0.002, 0.001],
      [1e6, 2e5, 1e6],
    ] as Vec3[]) {
      expect(propReferenceSize(size, initialPropScale(size))).toBeCloseTo(FALLBACK_PROP_HEIGHT, 9);
    }
  });

  it("edits the height, or the largest side of a flat model", () => {
    expect(propReferenceAxis([0.6, 1.8, 0.5])).toBe(1);
    expect(propReferenceAxis([2, 0.01, 3])).toBe(2);
    expect(propReferenceAxis([3, 0.01, 2])).toBe(0);
    expect(scaleForReferenceSize([0.6, 1.8, 0.5], 0.9)).toBeCloseTo(0.5, 12);
    expect(propReferenceSize([0.6, 1.8, 0.5], 0.5)).toBeCloseTo(0.9, 12);
    // Clamped like stored scales: the largest side stays at most 60 m.
    expect(
      propReferenceSize([0.6, 1.8, 0.5], scaleForReferenceSize([0.6, 1.8, 0.5], 1000)),
    ).toBeCloseTo(60, 9);
    const range = referenceSizeRange([2, 1, 4]);
    expect(range.min).toBeCloseTo(0.0025, 12);
    expect(range.max).toBeCloseTo(15, 12);
    expect(propSceneSize([1, 2, 3], 0.5)).toEqual([0.5, 1, 1.5]);
  });

  it("finds the lowest and highest corners of the turned bounding box, like three's YXZ rotation", () => {
    const size: Vec3 = [0.6, 1.8, 0.4];
    for (const rotation of [
      [0, 0, 0],
      [0, 135, 0],
      [90, 0, 0],
      [-30, 40, 20],
      [10, -170, -75],
      [180, 0, 0],
    ] as Vec3[]) {
      const deg = THREE.MathUtils.degToRad;
      const euler = new THREE.Euler(deg(rotation[0]), deg(rotation[1]), deg(rotation[2]), "YXZ");
      let lowest = Infinity;
      let highest = -Infinity;
      for (const x of [-0.3, 0.3])
        for (const y of [0, 1.8])
          for (const z of [-0.2, 0.2]) {
            const turned = new THREE.Vector3(x, y, z).applyEuler(euler).y;
            lowest = Math.min(lowest, turned);
            highest = Math.max(highest, turned);
          }
      expect(propLowestPoint(size, 1, rotation)).toBeCloseTo(lowest, 9);
      expect(propHighestPoint(size, 1, rotation)).toBeCloseTo(highest, 9);
    }
    expect(propLowestPoint(size, 1, [0, 90, 0])).toBe(0);
    expect(propLowestPoint(size, 2, [90, 0, 0])).toBeCloseTo(-0.4, 9);
    expect(propHighestPoint(size, 2, [0, 90, 0])).toBeCloseTo(3.6, 9);
  });

  it("names a static model after its file", () => {
    expect(propNameFromFileName("LookUp.glb", 40)).toBe("LookUp");
    expect(propNameFromFileName("statue.VRM", 40)).toBe("statue");
    expect(propNameFromFileName(".glb", 40)).toBe("Model");
    expect(propNameFromFileName(`${"x".repeat(50)}.glb`, 40)).toBe("x".repeat(40));
  });
});
