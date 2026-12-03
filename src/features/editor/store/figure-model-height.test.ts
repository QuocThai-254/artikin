import { describe, expect, it } from "vitest";

import { groundedHipsHeight } from "@/lib/mannequin/figure-model";
import { figureBaseHeight, resolveFigureModel } from "@/lib/model-import/figure-model";

import { createEditorStore } from "./editor-store";

const MODEL = { source: "local", id: "ab".repeat(32), name: "figure.vrm", format: "vrm" } as const;
const OTHER_MODEL = { ...MODEL, id: "cd".repeat(32), name: "other.vrm" };

function setup() {
  const store = createEditorStore();
  const s = () => store.getState();
  const id = s().scene.mannequins[0]?.id ?? "";
  const figure = () => {
    const found = s().scene.mannequins.find((m) => m.id === id);
    if (!found) throw new Error(`no figure ${id}`);
    return found;
  };
  const steps = () => store.temporal.getState().pastStates.length;
  /** Clearance of the figure's lowest point above the floor. */
  const clearance = () => {
    const m = figure();
    return (
      m.transform.position[1] -
      groundedHipsHeight(resolveFigureModel(m), m.pose, m.transform.rotation)
    );
  };
  return { store, s, id, figure, steps, clearance };
}

describe("setFigureModelHeight (ADR-075)", () => {
  it("resizes a figure's imported model uniformly, on the floor, one undo step per change", () => {
    const { s, id, figure, steps, clearance } = setup();
    s().setMannequinModel(id, MODEL);
    const base = figureBaseHeight(figure());
    const hipsY = figure().transform.position[1];
    const before = steps();

    s().setFigureModelHeight(id, 24.56789);
    expect(figure().modelHeight).toBe(24.568);
    expect(resolveFigureModel(figure()).proportions.height).toBeCloseTo(24.568, 9);
    expect(figure().transform.position[1]).toBeCloseTo((hipsY * 24.568) / base, 3);
    expect(clearance()).toBeCloseTo(0, 3);
    expect(steps()).toBe(before + 1);

    s().setFigureModelHeight(id, 24.568);
    expect(steps()).toBe(before + 1);
    s().setFigureModelHeight(id, 500);
    expect(figure().modelHeight).toBe(60);
    s().setFigureModelHeight(id, 0.01);
    expect(figure().modelHeight).toBe(0.3);
    s().setFigureModelHeight(id, Number.NaN);
    expect(figure().modelHeight).toBe(0.3);

    s().setFigureModelHeight(id, null);
    expect(figure()).not.toHaveProperty("modelHeight");
    expect(figure().transform.position[1]).toBeCloseTo(hipsY, 4);
    s().undo();
    expect(figure().modelHeight).toBe(0.3);
    s().undo();
    s().undo();
    expect(figure().modelHeight).toBe(24.568);
  });

  it("keeps a lifted figure's gap above the floor", () => {
    const { s, id, figure, clearance } = setup();
    s().setMannequinModel(id, MODEL);
    const [x, y, z] = figure().transform.position;
    s().setMannequinTransform(id, { position: [x, y + 0.5, z] });
    s().setFigureModelHeight(id, 12);
    expect(clearance()).toBeCloseTo(0.5, 3);
  });

  it("does nothing for the wooden mannequin", () => {
    const { s, id, figure, steps } = setup();
    const before = steps();
    s().setFigureModelHeight(id, 10);
    expect(figure()).not.toHaveProperty("modelHeight");
    expect(steps()).toBe(before);
  });

  it("is held by the pose lock and the figure's own lock", () => {
    const { s, id, figure } = setup();
    s().setMannequinModel(id, MODEL);
    s().setLock({ pose: true });
    s().setFigureModelHeight(id, 10);
    expect(figure()).not.toHaveProperty("modelHeight");
    expect(s().notice?.message).toBe("Pose locked — unlock to edit");
    s().setLock({ pose: false });
    s().setMannequinLocked(id, true);
    s().setFigureModelHeight(id, 10);
    expect(figure()).not.toHaveProperty("modelHeight");
    s().setMannequinLocked(id, false);
    s().setFigureModelHeight(id, 10);
    expect(figure().modelHeight).toBe(10);
  });

  it("makes a drag one undo step, and a cancelled drag changes nothing", () => {
    const { s, id, figure, steps } = setup();
    s().setMannequinModel(id, MODEL);
    const hipsY = figure().transform.position[1];
    const before = steps();
    s().beginGesture();
    for (const height of [3, 6, 9, 12]) s().setFigureModelHeight(id, height);
    expect(figure().modelHeight).toBe(12);
    s().endGesture();
    expect(steps()).toBe(before + 1);

    s().beginGesture();
    s().setFigureModelHeight(id, 40);
    s().cancelGesture();
    expect(figure().modelHeight).toBe(12);
    expect(steps()).toBe(before + 1);

    s().undo();
    expect(figure()).not.toHaveProperty("modelHeight");
    expect(figure().transform.position[1]).toBeCloseTo(hipsY, 4);
  });

  it("is kept when the model is replaced, cleared by Use mannequin, and copied by Duplicate", () => {
    const { s, id, figure } = setup();
    s().setMannequinModel(id, MODEL);
    s().setFigureModelHeight(id, 8);
    s().setMannequinModel(id, OTHER_MODEL);
    expect(figure()).toMatchObject({ model: OTHER_MODEL, modelHeight: 8 });

    const copy = s().duplicateMannequin(id);
    expect(s().scene.mannequins.find((m) => m.id === copy)?.modelHeight).toBe(8);

    s().setMannequinModel(id, null);
    expect(figure()).not.toHaveProperty("model");
    expect(figure()).not.toHaveProperty("modelHeight");
  });
});
