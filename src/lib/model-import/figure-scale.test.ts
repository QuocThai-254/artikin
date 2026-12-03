import { describe, expect, it } from "vitest";

import { HUMAN_BONE_NAMES } from "@/lib/mannequin/bones";
import { getFigureModel, groundedHipsHeight } from "@/lib/mannequin/figure-model";
import { forwardKinematics, rootTransformOf } from "@/lib/mannequin/kinematics";
import { lowestPointY } from "@/lib/mannequin/mesh/skin";
import type { Pose } from "@/lib/mannequin/pose-math";
import { createDefaultScene } from "@/lib/scene";

import {
  figureBaseHeight,
  figureHeight,
  figureScaleFactor,
  registerImportedFigureModel,
  resolveFigureModel,
  unregisterImportedFigureModel,
} from "./figure-model";
import { scaleFigureModel } from "./figure-scale";

const POSE: Pose = {
  leftUpperArm: [20, -10, 60],
  leftLowerArm: [80, 0, 0],
  rightUpperLeg: [-40, 5, 10],
  spine: [10, 15, 0],
};
const ROTATION: [number, number, number] = [0, 35, 0];

describe("scaleFigureModel (ADR-075)", () => {
  const base = getFigureModel("classic-wooden", { height: 1.6 });

  it("scales every joint of a posed figure, and its grounding, by one factor", () => {
    const scaled = scaleFigureModel(base, 12.5);
    const root = rootTransformOf({ position: [1, 2, 3], rotation: ROTATION });
    const at = (p: readonly number[], f: number) => [
      1 + (p[0] - 1) * f,
      2 + (p[1] - 2) * f,
      3 + (p[2] - 3) * f,
    ];
    const before = forwardKinematics(base.layout, POSE, root);
    const after = forwardKinematics(scaled.layout, POSE, root);
    for (const bone of HUMAN_BONE_NAMES) {
      const expected = at(before.positions[bone], 12.5);
      after.positions[bone].forEach((v, i) => expect(v).toBeCloseTo(expected[i] ?? Number.NaN, 6));
      expect(after.orientations[bone]).toEqual(before.orientations[bone]);
    }
    expect(scaled.proportions.height).toBeCloseTo(20, 9);
    expect(scaled.layout.proportions.height).toBeCloseTo(20, 9);
    expect(groundedHipsHeight(scaled, POSE, ROTATION)).toBeCloseTo(
      12.5 * groundedHipsHeight(base, POSE, ROTATION),
      6,
    );
    const fk = forwardKinematics(scaled.layout, POSE);
    expect(lowestPointY(scaled.geometry, scaled.layout, fk)).toBeCloseTo(
      12.5 * lowestPointY(base.geometry, base.layout, forwardKinematics(base.layout, POSE)),
      6,
    );
  });

  it("scales lengths and body dimensions but not ratios, and shares the rest of the geometry", () => {
    const scaled = scaleFigureModel(base, 0.25);
    expect(scaled.key).not.toBe(base.key);
    expect(scaled.layout.dims.muscularity).toBe(base.layout.dims.muscularity);
    expect(scaled.layout.dims.chest.halfWidth).toBeCloseTo(
      base.layout.dims.chest.halfWidth * 0.25,
      12,
    );
    expect(scaled.layout.dims.fingerRadius.Thumb).toBeCloseTo(
      base.layout.dims.fingerRadius.Thumb * 0.25,
      12,
    );
    expect(scaled.layout.lengths.leftLowerArm).toBeCloseTo(
      base.layout.lengths.leftLowerArm * 0.25,
      12,
    );
    expect(scaled.layout.proportions.headSize).toBe(base.layout.proportions.headSize);
    expect(scaled.layout.restOrientations).toBe(base.layout.restOrientations);
    expect(scaled.geometry.normals).toBe(base.geometry.normals);
    expect(scaled.geometry.indices).toBe(base.geometry.indices);
    expect(scaled.geometry.positions[4]).toBeCloseTo(
      (base.geometry.positions[4] ?? Number.NaN) * 0.25,
      6,
    );
    expect(scaleFigureModel(base, 1)).toBe(base);
  });
});

describe("resolveFigureModel with a model height (ADR-075)", () => {
  const MODEL = { source: "local", id: "9".repeat(64), name: "figure.vrm", format: "vrm" } as const;
  const figure = () => {
    const m = createDefaultScene().mannequins[0];
    if (!m) throw new Error("the default scene has no figure");
    return m;
  };

  it("scales the mannequin drawn while the file isn't on this device, and the loaded model", () => {
    const m = { ...figure(), model: MODEL, proportions: { height: 1.5 }, modelHeight: 30 };
    expect(figureBaseHeight(m)).toBeCloseTo(1.5, 9);
    expect(figureScaleFactor(m)).toBeCloseTo(20, 9);
    expect(resolveFigureModel(m).proportions.height).toBeCloseTo(30, 9);
    expect(resolveFigureModel(m)).toBe(resolveFigureModel({ ...m }));
    expect(figureHeight(m)).toBe(30);

    const imported = getFigureModel("classic-wooden", { height: 2 });
    registerImportedFigureModel(MODEL.id, imported);
    try {
      expect(figureBaseHeight(m)).toBeCloseTo(2, 9);
      expect(figureScaleFactor(m)).toBeCloseTo(15, 9);
      expect(resolveFigureModel(m).proportions.height).toBeCloseTo(30, 9);
      const atFileHeight = { ...m, modelHeight: undefined };
      expect(resolveFigureModel(atFileHeight)).toBe(imported);
      expect(figureHeight(atFileHeight)).toBeCloseTo(2, 9);
    } finally {
      unregisterImportedFigureModel(MODEL.id);
    }
  });

  it("ignores a model height without a model", () => {
    const m = { ...figure(), modelHeight: 30 };
    expect(figureScaleFactor(m)).toBe(1);
    expect(resolveFigureModel(m)).toBe(getFigureModel(m.presetId, m.proportions));
  });
});
