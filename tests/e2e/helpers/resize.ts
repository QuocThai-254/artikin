import { expect, type Page } from "@playwright/test";

import type { ModelFixture } from "../fixtures/resize-scenes";
import type { SceneInput } from "../fixtures/scenes";
import { type EditorPage, GUEST_DRAFT_KEY } from "./editor";

/**
 * Helpers for resized imported models (ADR-075, TEST_PLAN §4.29): seeding a fixture scene, bringing
 * a model's file into this browser, and reading sizes through `window.__artikinModelImport`.
 */

/** A figure's size as the editor uses it (`window.__artikinModelImport.figure`, ADR-075). */
export interface FigureSize {
  /** The figure's `modelHeight`, or null at the file's own height. */
  modelHeight: number | null;
  /** Height of the drawn model without `modelHeight`: the file's own, or the stand-in mannequin's. */
  baseHeight: number;
  /** Uniform factor applied to the drawn model. */
  factor: number;
  /** Height shown, in meters. */
  height: number;
  /** Joint positions in world meters. */
  joints: Record<string, [number, number, number]>;
}

interface ModelImportHook {
  status(id: string): string | null;
  staticStatus(id: string): string | null;
  figure(id: string): FigureSize | null;
  cloud(): { availability: string };
}

type HookWindow = { __artikinModelImport?: ModelImportHook };

/** Status of a figure model on this device (`ready`, `missing`, …), or null. */
export function modelStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate(
    (modelId) => (window as unknown as HookWindow).__artikinModelImport?.status(modelId) ?? null,
    id,
  );
}

/** Status of a static model's file on this device, or null. */
export function staticStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate(
    (modelId) =>
      (window as unknown as HookWindow).__artikinModelImport?.staticStatus(modelId) ?? null,
    id,
  );
}

/** A figure's size (fails when the hook or the figure is missing). */
export async function figureSize(page: Page, figureId: string): Promise<FigureSize> {
  const size = await page.evaluate(
    (id) => (window as unknown as HookWindow).__artikinModelImport?.figure(id) ?? null,
    figureId,
  );
  expect(size, `size of ${figureId}`).not.toBeNull();
  return size as FigureSize;
}

/** Opens the guest editor on `scene`, written as this browser's guest draft first. */
export async function openGuestScene(editor: EditorPage, scene: SceneInput): Promise<void> {
  await editor.page.goto("/robots.txt");
  await editor.page.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
    GUEST_DRAFT_KEY,
    JSON.stringify(scene),
  ] as const);
  await editor.openGuest();
}

/** Picks `model` in the open import dialog, confirms the rights and imports it (no account copy). */
export async function importInDialog(page: Page, model: ModelFixture): Promise<void> {
  const dialog = page.getByTestId("model-import-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-import-file-input").setInputFiles(model.file);
  await expect(dialog.getByText(model.file.name)).toBeVisible();
  await dialog.getByTestId("model-import-rights").check();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as HookWindow).__artikinModelImport?.cloud().availability ?? null,
      ),
    )
    .not.toBe("unknown");
  const copy = dialog.getByTestId("model-import-cloud-copy");
  if ((await copy.count()) > 0) await copy.setChecked(false);
  await dialog.getByTestId("model-import-submit").click();
  await expect(dialog).toBeHidden({ timeout: 45_000 });
}

/** Brings the file of a figure's model into this browser (Re-import the file…) and waits for it. */
export async function reimportFigureModel(
  editor: EditorPage,
  figureId: string,
  model: ModelFixture,
): Promise<void> {
  await editor.selectInOutliner(figureId);
  await editor.page.getByTestId("figure-model-reimport").click();
  await importInDialog(editor.page, model);
  await expect.poll(() => modelStatus(editor.page, model.id), { timeout: 30_000 }).toBe("ready");
  await editor.waitForIdle();
}

/** Brings the file of a static model into this browser (Re-import the file…) and waits for it. */
export async function reimportStaticModel(
  editor: EditorPage,
  propId: string,
  model: ModelFixture,
): Promise<void> {
  await editor.selectInOutliner(propId);
  await editor.page.getByTestId("prop-model-reimport").click();
  await importInDialog(editor.page, model);
  await expect.poll(() => staticStatus(editor.page, model.id), { timeout: 30_000 }).toBe("ready");
  await editor.waitForIdle();
}
