import { createHash } from "node:crypto";

import type { Page } from "@playwright/test";

import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";
import { propReferenceSize } from "@/lib/model-import/static-model";
import type { SceneDocument } from "@/lib/scene";

import { FEATURES, type FeatureName, requireFeatures } from "../fixtures/features";
import { expect, test } from "../fixtures/test";
import type { EditorPage, Point } from "../helpers/editor";

/**
 * Resize an imported model with the viewport's scale handle (Move tool, ADR-075 — S2). The handle
 * edits the figure's `modelHeight`, one uniform factor over the model. The model is a humanoid
 * generated in code (original geometry): no third-party model enters the browser.
 */

const FIGURE = "fig_1";

/** Same gate as the Body model section's height field (RSZ cases): modelImport, then modelResize. */
function requireModelResize(): void {
  requireFeatures("editor");
  const forced = (process.env.E2E_FEATURES ?? "").split(",").map((name) => name.trim());
  for (const flag of ["modelImport", "modelResize"]) {
    if (flag in FEATURES) {
      requireFeatures(flag as unknown as FeatureName);
      continue;
    }
    test.fixme(
      !forced.includes("all") && !forced.includes(flag),
      `Awaiting resizing imported models (ADR-075) and the ${flag} flag`,
    );
  }
}

const VRM = (() => {
  const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1" });
  const buffer = Buffer.from(bytes);
  return {
    file: { name: fileName, mimeType: "model/gltf-binary", buffer },
    id: createHash("sha256").update(buffer).digest("hex"),
  };
})();

interface ModelImportHook {
  status(id: string): string | null;
  cloud(): { availability: string };
  figure(id: string): FigureSize | null;
}

/** A figure's size as the editor uses it (`window.__artikinModelImport.figure`, ADR-075). */
interface FigureSize {
  modelHeight: number | null;
  height: number;
  joints: Record<string, [number, number, number]>;
}

function modelStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (window as unknown as { __artikinModelImport?: ModelImportHook }).__artikinModelImport;
    return hook ? hook.status(modelId) : null;
  }, id);
}

/** Whether this page offers an account copy: `unknown` until it has decided (guests: never offered). */
function cloudAvailability(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __artikinModelImport?: ModelImportHook }).__artikinModelImport;
    return hook ? hook.cloud().availability : null;
  });
}

async function figureSize(page: Page): Promise<FigureSize> {
  const size = await page.evaluate((figureId) => {
    const hook = (window as unknown as { __artikinModelImport?: ModelImportHook }).__artikinModelImport;
    return hook ? hook.figure(figureId) : null;
  }, FIGURE);
  expect(size, `size of ${FIGURE}`).not.toBeNull();
  return size as FigureSize;
}

async function figure(editor: EditorPage): Promise<SceneDocument["mannequins"][number]> {
  const found = (await editor.getDocument()).mannequins.find((entry) => entry.id === FIGURE);
  expect(found, FIGURE).toBeDefined();
  return found as SceneDocument["mannequins"][number];
}

/** Imports the generated VRM on the figure through the Body model section (device only). */
async function importModel(editor: EditorPage): Promise<void> {
  const { page } = editor;
  await editor.selectInOutliner(FIGURE);
  await page.getByTestId("figure-model-import").click();
  const dialog = page.getByTestId("model-import-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-import-file-input").setInputFiles(VRM.file);
  await dialog.getByTestId("model-import-rights").check();
  await expect.poll(() => cloudAvailability(page)).not.toBe("unknown");
  const copy = dialog.getByTestId("model-import-cloud-copy");
  if ((await copy.count()) > 0) await copy.setChecked(false);
  await dialog.getByTestId("model-import-submit").click();
  await expect(dialog).toBeHidden({ timeout: 45_000 });
  await expect.poll(async () => (await figure(editor)).model?.id).toBe(VRM.id);
  await expect.poll(() => modelStatus(page, VRM.id)).toBe("ready");
  await editor.waitForIdle();
}

const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Upper arm length ÷ thigh length: a proportion of the model, the same at any size. */
function armToThigh(size: FigureSize): number {
  const j = size.joints;
  return distance(j.leftUpperArm, j.leftLowerArm) / distance(j.leftUpperLeg, j.leftLowerLeg);
}

/** Every joint of `after` is the joint of `before` scaled about the floor point under the hips. */
function expectScaledAboutFloor(before: FigureSize, after: FigureSize, [x, z]: [number, number]): void {
  const factor = after.height / before.height;
  for (const [bone, [bx, by, bz]] of Object.entries(before.joints)) {
    const expected = [x + factor * (bx - x), factor * by, z + factor * (bz - z)];
    after.joints[bone]?.forEach((value, axis) => expect(value, `${bone}[${axis}]`).toBeCloseTo(expected[axis] ?? Number.NaN, 2));
  }
}

/** The Move tool with the figure selected, its scale handle on screen (F frames the figure first). */
async function scaleHandle(editor: EditorPage): Promise<Point> {
  await editor.shortcut("m");
  await editor.selectInOutliner(FIGURE);
  await editor.shortcut("f");
  await editor.waitForIdle();
  return editor.project({ kind: "scaleHandle" });
}

test.describe("Scale handle for imported models (ADR-075)", () => {
  test.beforeEach(() => requireModelResize());

  test("SCL-01 dragging the handle enlarges and shrinks the model evenly, one undo step per drag @p0", async ({
    page,
    editor,
  }) => {
    test.setTimeout(120_000);
    await editor.openGuest();
    await importModel(editor);
    const start = await figureSize(page);
    expect(start.modelHeight).toBeNull();
    const [x, , z] = (await figure(editor)).transform.position;
    const steps = (await editor.getHistory()).past;

    let handle = await scaleHandle(editor);
    await editor.drag(handle, { x: handle.x, y: handle.y - 120 });
    await expect.poll(async () => (await figureSize(page)).height).toBeGreaterThan(start.height * 1.3);
    const bigger = await figureSize(page);
    expect(bigger.modelHeight).toBe(bigger.height);
    expect((await editor.getHistory()).past, "one undo step per drag").toBe(steps + 1);
    expect(armToThigh(bigger), "proportions kept").toBeCloseTo(armToThigh(start), 6);
    expectScaledAboutFloor(start, bigger, [x, z]);

    handle = await scaleHandle(editor);
    await editor.drag(handle, { x: handle.x, y: handle.y + 160 });
    await expect.poll(async () => (await figureSize(page)).height).toBeLessThan(bigger.height / 1.3);
    const smaller = await figureSize(page);
    expect(armToThigh(smaller)).toBeCloseTo(armToThigh(start), 6);
    expectScaledAboutFloor(start, smaller, [x, z]);
    expect((await editor.getHistory()).past).toBe(steps + 2);

    await editor.shortcut("ControlOrMeta+z");
    await expect.poll(async () => (await figure(editor)).modelHeight).toBe(bigger.modelHeight);
    await editor.shortcut("ControlOrMeta+z");
    await expect.poll(async () => (await figure(editor)).modelHeight).toBeUndefined();
    expectScaledAboutFloor(start, await figureSize(page), [x, z]);
  });

  test("SCL-02 Escape cancels a drag, and the pose lock and the figure lock hold the handle @p0", async ({
    page,
    editor,
  }) => {
    test.setTimeout(120_000);
    await editor.openGuest();
    await importModel(editor);
    const before = await figure(editor);
    const steps = (await editor.getHistory()).past;

    // Escape during a drag: the live preview is undone and nothing is recorded.
    const handle = await scaleHandle(editor);
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handle.x, handle.y - 100, { steps: 10 });
    await expect(page.getByTestId("scale-handle-readout")).toHaveText(/^\d+(\.\d+)? m$/);
    await expect.poll(async () => (await figure(editor)).modelHeight).toBeGreaterThan(0);
    await editor.shortcut("Escape");
    await expect.poll(async () => (await figure(editor)).modelHeight).toBeUndefined();
    await expect(page.getByTestId("scale-handle-readout")).toBeHidden();
    await page.mouse.move(handle.x, handle.y - 160, { steps: 4 });
    await page.mouse.up();
    expect(await figure(editor)).toEqual(before);
    expect((await editor.getHistory()).past).toBe(steps);

    // Locked: the handle stays on screen, explains the lock as soon as it is pressed and changes nothing.
    await editor.setLock("pose", true);
    const locked = await scaleHandle(editor);
    await page.mouse.move(locked.x, locked.y);
    await page.mouse.down();
    await expect(editor.toast("Pose locked — unlock to edit")).toBeVisible();
    await page.mouse.move(locked.x, locked.y - 120, { steps: 6 });
    await page.mouse.up();
    expect(await figure(editor)).toEqual(before);
    await editor.setLock("pose", false);

    await editor.outlinerItem(FIGURE).getByTestId("outliner-item-lock").click();
    await expect(editor.outlinerItem(FIGURE).getByTestId("outliner-item-lock")).toHaveAttribute("aria-pressed", "true");
    const figureLocked = await scaleHandle(editor);
    await editor.drag(figureLocked, { x: figureLocked.x, y: figureLocked.y - 120 });
    expect((await figure(editor)).modelHeight).toBeUndefined();
    expect((await editor.getHistory()).past).toBe(steps);
  });
});


// ── Static models (S8) ─────────────────────────────────────────────────────────────────────────────

/** SCL-03 also needs static models and S6's `scaleHandle` flag (forced through E2E_FEATURES until then). */
function requireStaticModelHandle(): void {
  requireFeatures("staticModels");
  const flag = "scaleHandle";
  if (flag in FEATURES) {
    requireFeatures(flag as unknown as FeatureName);
    return;
  }
  const forced = (process.env.E2E_FEATURES ?? "").split(",").map((name) => name.trim());
  test.fixme(
    !forced.includes("all") && !forced.includes(flag),
    "Awaiting the scale handle for static models (ADR-075) and the scaleHandle flag",
  );
}

/** A generated humanoid without a skeleton (original geometry): it imports as a static model. */
const STATUE = (() => {
  const { bytes, fileName } = generateHumanoidFile({ flavor: "mixamo" }, { skeleton: false });
  const buffer = Buffer.from(bytes);
  return {
    file: { name: fileName, mimeType: "model/gltf-binary", buffer },
    id: createHash("sha256").update(buffer).digest("hex"),
  };
})();

type Prop = SceneDocument["props"][number];

function staticStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (window as unknown as { __artikinModelImport?: { staticStatus(id: string): string | null } })
      .__artikinModelImport;
    return hook ? hook.staticStatus(modelId) : null;
  }, id);
}

async function prop(editor: EditorPage, id: string): Promise<Prop> {
  const found = (await editor.getDocument()).props.find((entry) => entry.id === id);
  expect(found, id).toBeDefined();
  return found as Prop;
}

/** The side the panel's Size field and the handle edit: the statue's height. */
const side = (p: Prop) => propReferenceSize(p.size, p.transform.scale);

/** Imports the generated statue from Add figure → Import a static model… (device only). */
async function importStatue(editor: EditorPage): Promise<Prop> {
  const { page } = editor;
  await page.getByTestId("toolbar-add-figure").click();
  await page.getByTestId("add-figure-import-static").click();
  const dialog = page.getByTestId("model-import-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-import-file-input").setInputFiles(STATUE.file);
  await dialog.getByTestId("model-import-rights").check();
  await expect.poll(() => cloudAvailability(page)).not.toBe("unknown");
  const copy = dialog.getByTestId("model-import-cloud-copy");
  if ((await copy.count()) > 0) await copy.setChecked(false);
  await dialog.getByTestId("model-import-submit").click();
  await expect(dialog).toBeHidden({ timeout: 45_000 });
  await expect.poll(async () => (await editor.getDocument()).props.length).toBe(1);
  await expect.poll(() => staticStatus(page, STATUE.id)).toBe("ready");
  await editor.waitForIdle();
  const [added] = (await editor.getDocument()).props;
  if (!added) throw new Error("no static model was added");
  return added;
}

/**
 * The Move tool with the static model selected and its handle on screen, zoomed out until the handle
 * sits at least a third of the way down the view, so a drag up has room (F doesn't frame static models).
 */
async function propScaleHandle(editor: EditorPage, id: string): Promise<Point> {
  await editor.shortcut("m");
  await editor.selectInOutliner(id);
  await editor.waitForIdle();
  const box = await editor.canvasBox();
  let handle = await editor.zoomOutUntilVisible({ kind: "scaleHandle" });
  for (let step = 0; step < 10 && handle.y < box.y + box.height / 3; step += 1) {
    await editor.wheel(100, 3);
    await editor.waitForIdle();
    handle = await editor.project({ kind: "scaleHandle" });
  }
  return handle;
}

test.describe("Scale handle for static models (ADR-075)", () => {
  test.beforeEach(() => {
    requireModelResize();
    requireStaticModelHandle();
  });

  test("SCL-03 a static model's handle resizes it about its base up to 60 m, one undo step per drag; Escape and the locks hold it @p0", async ({
    page,
    editor,
  }) => {
    test.setTimeout(180_000);
    await editor.openGuest();
    const start = await importStatue(editor);
    expect(start.transform.position[1], "on the floor").toBe(0);
    const steps = (await editor.getHistory()).past;

    // Up enlarges it, down shrinks it, about its base like the Size field: place and turn are kept.
    let handle = await propScaleHandle(editor, start.id);
    await editor.drag(handle, { x: handle.x, y: handle.y - 120 });
    await expect.poll(async () => side(await prop(editor, start.id))).toBeGreaterThan(side(start) * 1.3);
    const bigger = await prop(editor, start.id);
    expect(bigger.transform.position).toEqual(start.transform.position);
    expect(bigger.transform.rotation).toEqual(start.transform.rotation);
    expect((await editor.getHistory()).past, "one undo step per drag").toBe(steps + 1);

    handle = await propScaleHandle(editor, start.id);
    await editor.drag(handle, { x: handle.x, y: handle.y + 160 });
    await expect.poll(async () => side(await prop(editor, start.id))).toBeLessThan(side(bigger) / 1.3);
    const smaller = await prop(editor, start.id);
    expect(smaller.transform.position).toEqual(start.transform.position);
    expect((await editor.getHistory()).past).toBe(steps + 2);

    await editor.shortcut("ControlOrMeta+z");
    await expect.poll(async () => (await prop(editor, start.id)).transform.scale).toBe(bigger.transform.scale);
    await editor.shortcut("ControlOrMeta+z");
    await expect.poll(async () => (await prop(editor, start.id)).transform.scale).toBe(start.transform.scale);

    // Big drags up stop at the limit: the largest side (the arm span of this T-posed statue, a little
    // more than its height) stays within 60 m.
    const largestSide = (p: Prop) => Math.max(...p.size) * p.transform.scale;
    for (let attempt = 0; attempt < 6 && largestSide(await prop(editor, start.id)) < 59.9; attempt += 1) {
      handle = await propScaleHandle(editor, start.id);
      const box = await editor.canvasBox();
      await editor.drag(handle, { x: handle.x, y: box.y + 8 });
    }
    const largest = await prop(editor, start.id);
    expect(largestSide(largest)).toBeGreaterThan(59.9);
    expect(largestSide(largest)).toBeLessThanOrEqual(60 + 1e-3);
    expect(side(largest)).toBeLessThanOrEqual(largestSide(largest));
    expect(largest.transform.position).toEqual(start.transform.position);

    // Escape during a drag puts the size back, and nothing is recorded.
    const stepsBefore = (await editor.getHistory()).past;
    handle = await propScaleHandle(editor, start.id);
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(handle.x, handle.y + 80, { steps: 8 });
    await expect(page.getByTestId("scale-handle-readout")).toHaveText(/^\d+(\.\d+)? m$/);
    await expect.poll(async () => side(await prop(editor, start.id))).toBeLessThan(side(largest));
    await editor.shortcut("Escape");
    await expect.poll(async () => (await prop(editor, start.id)).transform.scale).toBe(largest.transform.scale);
    await expect(page.getByTestId("scale-handle-readout")).toBeHidden();
    await page.mouse.move(handle.x, handle.y + 120, { steps: 4 });
    await page.mouse.up();
    expect(await prop(editor, start.id)).toEqual(largest);
    expect((await editor.getHistory()).past).toBe(stepsBefore);

    // The pose lock, then the model's own lock: the handle stays, explains the lock, changes nothing.
    await editor.setLock("pose", true);
    let locked = await propScaleHandle(editor, start.id);
    await editor.drag(locked, { x: locked.x, y: locked.y + 100 });
    await expect(editor.toast("Pose locked — unlock to edit")).toBeVisible();
    expect(await prop(editor, start.id)).toEqual(largest);
    await editor.setLock("pose", false);

    await editor.selectInOutliner(start.id);
    await page.getByTestId("prop-lock").click();
    await expect.poll(async () => (await prop(editor, start.id)).locked).toBe(true);
    locked = await propScaleHandle(editor, start.id);
    await editor.drag(locked, { x: locked.x, y: locked.y + 100 });
    await expect(editor.toast("This model is locked — unlock it to edit")).toBeVisible();
    expect((await prop(editor, start.id)).transform).toEqual(largest.transform);
    expect((await editor.getHistory()).past).toBe(stepsBefore);
  });
});