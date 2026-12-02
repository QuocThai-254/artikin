import { describe, expect, it } from "vitest";

import { MAX_PROPS_PER_SCENE } from "@/lib/config";
import { parseScene } from "@/lib/scene";

import { createEditorStore } from "./editor-store";
import { canEditProp } from "./guards";

const REF = { source: "local", id: "ab".repeat(32), name: "statue.glb", format: "glb" } as const;
const SIZE: [number, number, number] = [0.6, 1.8, 0.5];

function setup() {
  const store = createEditorStore();
  const s = () => store.getState();
  const add = () => {
    const id = s().addProp({ model: REF, size: SIZE, scale: 1 });
    if (!id) throw new Error("addProp refused");
    return id;
  };
  const prop = (id: string) => {
    const found = s().scene.props.find((p) => p.id === id);
    if (!found) throw new Error(`no prop ${id}`);
    return found;
  };
  const steps = () => store.temporal.getState().pastStates.length;
  return { store, s, add, prop, steps };
}

describe("static models in the editor store (ADR-074)", () => {
  it("adds them on the floor at free spots, selected, one undo step each, up to the limit", () => {
    const { s, add, prop, steps } = setup();
    const figureX = s().scene.mannequins[0]?.transform.position[0];
    const before = steps();
    const id = add();
    expect(id).toMatch(/^prop_[0-9a-z]{8}$/);
    expect(prop(id)).toMatchObject({
      name: "statue",
      model: REF,
      size: SIZE,
      transform: { rotation: [0, 0, 0], scale: 1 },
      visible: true,
      locked: false,
    });
    const [x, y, z] = prop(id).transform.position;
    expect([y, z]).toEqual([0, 0]);
    expect(Math.abs(x - (figureX ?? 0))).toBeGreaterThan(0.5);
    expect(s().selection).toEqual({ kind: "prop", propId: id });
    expect(steps()).toBe(before + 1);
    expect(prop(add()).name).toBe("statue 2");

    s().undo();
    expect(s().scene.props).toHaveLength(1);
    s().redo();
    expect(s().scene.props).toHaveLength(2);

    while (s().scene.props.length < MAX_PROPS_PER_SCENE) add();
    expect(s().addProp({ model: REF, size: SIZE, scale: 1 })).toBeNull();
    expect(s().notice?.message).toBe(`A scene can hold up to ${MAX_PROPS_PER_SCENE} static models`);
    expect(s().addProp({ model: { ...REF, id: "nope" }, size: SIZE, scale: 1 })).toBeNull();
    // The document stays valid for the scene schema.
    expect(parseScene(s().getDocument()).ok).toBe(true);
  });

  it("refuses files with nothing to show", () => {
    const { s } = setup();
    expect(s().addProp({ model: REF, size: [0, 0, 0], scale: 1 })).toBeNull();
    expect(s().addProp({ model: REF, size: SIZE, scale: 0 })).toBeNull();
    expect(s().scene.props).toEqual([]);
  });

  it("moves, turns, scales and drops them; one drag gesture is one undo step", () => {
    const { s, add, prop, steps } = setup();
    const id = add();
    s().setPropTransform(id, { position: [1.234567, 0.5, -2], rotation: [0, 370, 0], scale: 2 });
    expect(prop(id).transform).toEqual({
      position: [1.2346, 0.5, -2],
      rotation: [0, 10, 0],
      scale: 2,
    });
    s().setPropTransform(id, { scale: 100 });
    expect(prop(id).transform.scale).toBeCloseTo(50 / 1.8, 4);
    s().setPropTransform(id, { scale: -1 });
    expect(prop(id).transform.scale).toBeCloseTo(50 / 1.8, 4);
    s().setPropTransform(id, { scale: 2 });

    s().dropPropToFloor(id);
    expect(prop(id).transform.position[1]).toBe(0);
    s().setPropTransform(id, { rotation: [90, 0, 0] });
    s().dropPropToFloor(id);
    // Tipped over by 90°: half its 1 m depth (0.5 m × 2) is now below the pivot.
    expect(prop(id).transform.position[1]).toBeCloseTo(0.5, 4);
    s().dropPropToFloor(id, -0.3);
    expect(prop(id).transform.position[1]).toBeCloseTo(0.3, 4);

    const before = steps();
    s().beginGesture();
    for (const x of [0.1, 0.2, 0.3]) s().setPropTransform(id, { position: [x, 0, 0] });
    s().endGesture();
    expect(steps()).toBe(before + 1);
    expect(prop(id).transform.position).toEqual([0.3, 0, 0]);
  });

  it("duplicates, renames, hides and removes them", () => {
    const { s, add, prop } = setup();
    const id = add();
    const copy = s().duplicateProp(id);
    expect(copy).not.toBeNull();
    if (!copy) return;
    expect(prop(copy)).toMatchObject({ name: "statue copy", model: REF, locked: false });
    expect(prop(copy).transform.position[0]).not.toBe(prop(id).transform.position[0]);
    expect(s().selection).toEqual({ kind: "prop", propId: copy });

    s().renameProp(id, "  Hero statue \u0007 ");
    expect(prop(id).name).toBe("Hero statue");
    s().renameProp(id, "   ");
    expect(prop(id).name).toBe("Hero statue");
    s().setPropVisible(id, false);
    expect(prop(id).visible).toBe(false);

    s().removeProp(copy);
    expect(s().scene.props.map((p) => p.id)).toEqual([id]);
    expect(s().selection).toEqual({ kind: "none" });
  });

  it("are held by the pose lock (and so by L) and by their own lock", () => {
    const { s, add, prop } = setup();
    const id = add();
    s().setPropTransform(id, { position: [1, 0, 1] });

    s().setPropLocked(id, true);
    expect(canEditProp(s().scene, id)).toBe(false);
    expect(s().selection).toEqual({ kind: "none" });
    s().setPropTransform(id, { position: [2, 0, 2] });
    expect(s().notice?.message).toBe("This model is locked — unlock it to edit");
    s().removeProp(id);
    expect(prop(id).transform.position).toEqual([1, 0, 1]);
    // Locking isn't an undo step, and undo can't move a locked model.
    s().undo();
    expect(s().notice?.message).toBe("Unlock to undo changes to locked items");
    expect(prop(id)).toMatchObject({ locked: true, transform: { position: [1, 0, 1] } });
    s().setPropLocked(id, false);

    s().toggleMasterLock();
    expect(s().scene.lock).toEqual({ pose: true, lights: true, view: true });
    expect(canEditProp(s().scene, id)).toBe(false);
    s().setPropTransform(id, { rotation: [0, 45, 0] });
    expect(s().notice?.message).toBe("Pose locked — unlock to edit");
    expect(s().addProp({ model: REF, size: SIZE, scale: 1 })).toBeNull();
    expect(s().duplicateProp(id)).toBeNull();
    s().removeProp(id);
    expect(s().scene.props).toHaveLength(1);
    expect(prop(id).transform.rotation).toEqual([0, 0, 0]);

    s().toggleMasterLock();
    s().setPropTransform(id, { rotation: [0, 45, 0] });
    expect(prop(id).transform.rotation).toEqual([0, 45, 0]);
  });

  it("swap their file for another, keeping the height they are shown at", () => {
    const { store, s, add, prop, steps } = setup();
    const id = add();
    s().setPropTransform(id, { scale: 0.5 }); // shown 0.9 m tall
    const other = { ...REF, id: "cd".repeat(32), name: "statue-cm.glb" };
    const before = steps();
    expect(s().setPropModel(id, other, [60, 180, 50])).toBe(true); // the same shape, in centimetres
    expect(prop(id)).toMatchObject({
      model: other,
      size: [60, 180, 50],
      transform: { scale: 0.005 },
    });
    expect(steps()).toBe(before + 1);
    store.temporal.getState().undo();
    expect(prop(id)).toMatchObject({ model: REF, size: SIZE, transform: { scale: 0.5 } });

    expect(s().setPropModel(id, { ...other, id: "not-a-digest" }, SIZE)).toBe(false);
    expect(s().setPropModel(id, other, [0, 0, 0])).toBe(false);
    s().setPropLocked(id, true);
    expect(s().setPropModel(id, other, SIZE)).toBe(false);
    expect(prop(id).model).toEqual(REF);
  });

  it("travel with the document", () => {
    const { store, s, add } = setup();
    const id = add();
    const doc = s().getDocument();
    expect(doc.props.map((p) => p.id)).toEqual([id]);
    const other = createEditorStore({ document: JSON.parse(JSON.stringify(doc)) });
    expect(other.getState().scene.props).toEqual(doc.props);
    expect(store.getState().loadDocument({ ...doc, props: [] })).toBe(true);
    expect(s().scene.props).toEqual([]);
  });
});
