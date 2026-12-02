import { describe, expect, it, vi } from "vitest";

import { getImportedFigureModel, resolveFigureModel } from "@/lib/model-import/figure-model";
import { MAX_MODEL_BYTES, formatModelSize } from "@/lib/model-import/format";
import { createMemoryModelLibrary } from "@/lib/model-import/storage";
import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";
import { createEditorStore } from "../store/editor-store";
import { addFigureWithModel, applyModelToFigure } from "./apply-model";
import { getModelAsset, unregisterModelAsset } from "./assets";
import { getModelStatus } from "./model-status";
import {
  STATIC_IMPORT_STAGE_LABELS,
  ensureModelLoaded,
  ensureStaticModelLoaded,
  importModelFile,
  importStaticModelFile,
  removeModelFromDevice,
  setModelLibrary,
} from "./pipeline";
import { addStaticModel } from "./static/static-actions";
import { getStaticModelAsset, staticStatusKey, unregisterStaticModelAsset } from "./static/static-assets";

function fileOf(options: Parameters<typeof generateHumanoidFile>[0]): File {
  const { bytes, fileName } = generateHumanoidFile(options);
  return new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: "model/gltf-binary" });
}

describe("import pipeline (node: real loader, in-memory library)", () => {
  it("imports, stores locally, registers and assigns a model to a figure in one undo step", async () => {
    const library = createMemoryModelLibrary();
    setModelLibrary(library);
    const stages: string[] = [];
    const { ref, asset } = await importModelFile(fileOf({ flavor: "vrm1" }), (s) => stages.push(s));
    expect(stages).toEqual(["read", "check", "hash", "load", "store"]);
    expect(ref).toMatchObject({
      source: "local",
      format: "vrm",
      name: "artikin-test-humanoid-vrm1-t.vrm",
    });
    expect(ref.id).toMatch(/^[0-9a-f]{64}$/);
    expect((await library.list()).map((m) => m.id)).toEqual([ref.id]);
    expect(getModelAsset(ref.id)).toBe(asset);
    expect(getImportedFigureModel(ref.id)).toBe(asset.figureModel);
    expect(getModelStatus(ref.id)?.state).toBe("ready");

    const store = createEditorStore();
    const figure = store.getState().scene.mannequins[0];
    const before = store.temporal.getState().pastStates.length;
    expect(applyModelToFigure(store, figure.id, ref, asset.proportions)).toBe(true);
    const after = store.getState().scene.mannequins[0];
    expect(after.model).toEqual(ref);
    expect(after.proportions.height).toBeCloseTo(1.6, 1);
    expect(resolveFigureModel(after)).toBe(asset.figureModel);
    // Grounded on the model's own soles (hips joint 0.53 × 1.6 m above the floor, relaxed knees).
    expect(after.transform.position[1]).toBeGreaterThan(0.8);
    expect(after.transform.position[1]).toBeLessThan(0.86);
    expect(store.temporal.getState().pastStates.length).toBe(before + 1);

    // The scene document carries only the reference.
    const json = JSON.stringify(store.getState().getDocument());
    expect(json).toContain(ref.id);
    expect(json.length).toBeLessThan(8000);

    // Locked figures refuse the change.
    store.getState().setLock({ pose: true });
    expect(applyModelToFigure(store, figure.id, null)).toBe(false);
    store.getState().setLock({ pose: false });

    // Add a figure with the model (one step), then back to the mannequin.
    const id = addFigureWithModel(store, ref, asset.proportions);
    expect(id).not.toBeNull();
    expect(store.getState().scene.mannequins.find((m) => m.id === id)?.model?.id).toBe(ref.id);
    expect(applyModelToFigure(store, figure.id, null)).toBe(true);
    expect(store.getState().scene.mannequins[0].model).toBeUndefined();
    store.getState().undo();
    expect(store.getState().scene.mannequins[0].model?.id).toBe(ref.id);
  });

  it("the store action validates the reference, clamps proportions and respects the lock", () => {
    const store = createEditorStore();
    const id = store.getState().scene.mannequins[0].id;
    const ref = { source: "local" as const, id: "d".repeat(64), name: "figure.vrm", format: "vrm" as const };
    store.getState().setMannequinModel(id, { ...ref, id: "not-a-digest" });
    expect(store.getState().scene.mannequins[0].model).toBeUndefined();

    store.getState().setMannequinModel(id, ref, { proportions: { height: 99, legLength: 1.1 } });
    const figure = store.getState().scene.mannequins[0];
    expect(figure.model).toEqual(ref);
    expect(figure.proportions).toEqual({ height: 2.2, legLength: 1.1 });

    store.getState().setLock({ pose: true });
    store.getState().setMannequinModel(id, null);
    expect(store.getState().scene.mannequins[0].model).toEqual(ref);
    store.getState().setLock({ pose: false });
    store.getState().setMannequinModel(id, null);
    expect(store.getState().scene.mannequins[0].model).toBeUndefined();
    expect(store.getState().scene.mannequins[0].proportions).toEqual({ height: 2.2, legLength: 1.1 });
  });

  it("never touches the network while importing, storing and reloading a model", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      setModelLibrary(createMemoryModelLibrary());
      const { ref } = await importModelFile(fileOf({ flavor: "vrm0", pose: "A" }));
      // Drop the in-memory asset so the next load really reads the stored file back.
      unregisterModelAsset(ref.id);
      expect(getModelAsset(ref.id)).toBeUndefined();
      await ensureModelLoaded(ref.id);
      expect(getModelStatus(ref.id)?.state).toBe("ready");
      expect(getModelAsset(ref.id)?.id).toBe(ref.id);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("reports a model missing on this device and loads one that is stored", async () => {
    const library = createMemoryModelLibrary();
    setModelLibrary(library);
    await ensureModelLoaded("c".repeat(64));
    expect(getModelStatus("c".repeat(64))?.state).toBe("missing");

    const { ref } = await importModelFile(fileOf({ flavor: "mixamo", pose: "A" }));
    await removeModelFromDevice(ref.id);
    expect(getModelStatus(ref.id)?.state).toBe("missing");
    expect(getModelAsset(ref.id)).toBeUndefined();
    expect(await library.has(ref.id)).toBe(false);
  });

  it("accepts a file at the 200 MB limit and refuses one just over it, by size alone", async () => {
    setModelLibrary(createMemoryModelLibrary());
    // Only the reported sizes are stubbed: nothing near 200 MB is allocated.
    const atLimit = withSize(fileOf({ flavor: "vrm1", height: 1.7 }), MAX_MODEL_BYTES);
    await expect(importModelFile(atLimit)).resolves.toMatchObject({ ref: { format: "vrm" } });

    const over = withSize(fileOf({ flavor: "vrm1", height: 1.7 }), MAX_MODEL_BYTES + 1);
    const read = vi.spyOn(over, "arrayBuffer");
    await expect(importModelFile(over)).rejects.toMatchObject({
      code: "TOO_LARGE",
      message: "The file is 200.1 MB; the limit is 200 MB.",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a model the browser has no room for before loading it, naming both sizes", async () => {
    const library = createMemoryModelLibrary();
    setModelLibrary(library);
    const file = fileOf({ flavor: "mixamo", height: 1.8 });
    const stages: string[] = [];
    vi.stubGlobal("navigator", { storage: { estimate: async () => ({ quota: 1_000_000, usage: 950_000 }) } });
    try {
      await expect(importModelFile(file, (s) => stages.push(s))).rejects.toMatchObject({
        code: "QUOTA_EXCEEDED",
        message: `Not enough browser storage: this model needs ${formatModelSize(file.size)}, and only 49 KB is free for Artikin in this browser. Remove models you no longer use (Saved models) or free up disk space, then try again.`,
      });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(stages).not.toContain("load");
    expect(await library.list()).toEqual([]);
  });

  it("asks the browser to keep stored models, and still imports when it says no", async () => {
    setModelLibrary(createMemoryModelLibrary());
    const persist = vi.fn(async () => {
      throw new Error("denied");
    });
    vi.stubGlobal("navigator", {
      storage: { estimate: async () => ({ quota: 10 ** 10, usage: 0 }), persisted: async () => false, persist },
    });
    try {
      const { ref } = await importModelFile(fileOf({ flavor: "vrm0", height: 1.5 }));
      expect(getModelStatus(ref.id)?.state).toBe("ready");
      await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("explains running out of memory instead of failing with a raw error", async () => {
    setModelLibrary(createMemoryModelLibrary());
    const file = fileOf({ flavor: "vrm1" });
    vi.spyOn(file, "arrayBuffer").mockRejectedValue(new RangeError("Array buffer allocation failed"));
    await expect(importModelFile(file)).rejects.toMatchObject({
      code: "OUT_OF_MEMORY",
      message: expect.stringContaining("This device ran out of memory while loading the model"),
    });
  });
});

describe("static models through the pipeline (ADR-074)", () => {
  function statueFile(): File {
    const { bytes, fileName } = generateHumanoidFile({ flavor: "mixamo" }, { skeleton: false });
    return new File([bytes as Uint8Array<ArrayBuffer>], fileName, { type: "model/gltf-binary" });
  }

  it("imports a file without a skeleton, keeps it on this device marked static, and reloads it", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const library = createMemoryModelLibrary();
      setModelLibrary(library);
      const stages: string[] = [];
      const { ref, asset } = await importStaticModelFile(statueFile(), (s) => stages.push(s));
      expect(stages).toEqual(["read", "check", "hash", "load", "store"]);
      expect(STATIC_IMPORT_STAGE_LABELS.load).toBe("Loading the model");
      expect(ref).toMatchObject({ source: "local", format: "glb", name: "artikin-test-humanoid-statue-t.glb" });
      expect(asset.size[1]).toBeGreaterThan(1.5);
      expect(getStaticModelAsset(ref.id)).toBe(asset);
      expect(getModelStatus(staticStatusKey(ref.id))?.state).toBe("ready");
      // The same file as a figure model has no status of its own: the two kinds are apart.
      expect(getModelStatus(ref.id)).toBeUndefined();
      expect(await library.list()).toEqual([expect.objectContaining({ id: ref.id, usage: "static" })]);

      const store = createEditorStore();
      const propId = addStaticModel(store, ref, asset.size);
      expect(store.getState().scene.props).toEqual([expect.objectContaining({ id: propId, model: ref, size: asset.size })]);

      unregisterStaticModelAsset(ref.id);
      await ensureStaticModelLoaded(ref.id);
      expect(getModelStatus(staticStatusKey(ref.id))?.state).toBe("ready");
      expect(getStaticModelAsset(ref.id)?.size).toEqual(asset.size);
      expect(fetchSpy).not.toHaveBeenCalled();

      await removeModelFromDevice(ref.id);
      expect(getStaticModelAsset(ref.id)).toBeUndefined();
      expect(getModelStatus(staticStatusKey(ref.id))?.state).toBe("missing");
      await ensureStaticModelLoaded("e".repeat(64));
      expect(getModelStatus(staticStatusKey("e".repeat(64)))?.state).toBe("missing");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("keeps a file stored as a figure model usable as one when it is also added as a static model", async () => {
    const library = createMemoryModelLibrary();
    setModelLibrary(library);
    const file = fileOf({ flavor: "vrm1" });
    const figure = await importModelFile(file);
    const statics = await importStaticModelFile(file);
    expect(statics.ref.id).toBe(figure.ref.id);
    expect(statics.asset.format).toBe("vrm");
    expect((await library.list())[0]?.usage).toBeUndefined();
  });
});
/** The same file reporting another size (`File.size` is what the limit checks before reading). */
function withSize(file: File, size: number): File {
  Object.defineProperty(file, "size", { value: size });
  return file;
}
