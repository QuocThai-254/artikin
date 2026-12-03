import { createHash } from "node:crypto";

import type { Page } from "@playwright/test";

import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";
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

    // Locked: the handle stays on screen, explains the lock and changes nothing.
    await editor.setLock("pose", true);
    const locked = await scaleHandle(editor);
    await editor.drag(locked, { x: locked.x, y: locked.y - 120 });
    await expect(editor.toast("Pose locked — unlock to edit")).toBeVisible();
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
