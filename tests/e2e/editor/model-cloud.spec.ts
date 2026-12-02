import { createHash } from "node:crypto";

import type { Browser, Page } from "@playwright/test";

import { MODEL_CLOUD_TEST_HEADER } from "@/lib/model-cloud/testing";
import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";

import { ArtikinApi, expectApiError, expectJson } from "../fixtures/api-client";
import { FEATURES, type FeatureName, requireFeatures } from "../fixtures/features";
import { RUNTIME } from "../fixtures/runtime";
import { makeScene } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import { nextClientIp, type TestUser } from "../fixtures/users";
import { axeViolations } from "../helpers/a11y";
import { EditorPage } from "../helpers/editor";
import { ConsoleGuard, NetworkGuard } from "../helpers/guards";
import { recordPatches, thumbnailPatches, waitForSaved } from "../helpers/persistence";

/**
 * Private model copies in the account (ADR-073, ARCHITECTURE §9.11; owner request 2026-12-02: "a
 * model I import on one device must show on every device") — the browser half (S8). Runs against
 * the server's local storage adapter (`MODEL_STORAGE=local`), so every request stays on localhost.
 * Only the humanoid generated in code is used; it is uploaded only where the user opted in.
 */

const FIGURE = "fig_1";

/** Gate on the `modelCloud` flag (S3 adds it with the server); until then only when forced. */
function requireModelCloud(): void {
  requireFeatures("editor", "modelImport", "cloudEditor", "autosave");
  const flag = "modelCloud";
  if (flag in FEATURES) {
    requireFeatures(flag as unknown as FeatureName);
    return;
  }
  const forced = (process.env.E2E_FEATURES ?? "").split(",").map((name) => name.trim());
  test.fixme(
    !forced.includes("all") && !forced.includes(flag),
    "Awaiting the model cloud library (S3 server) and the modelCloud flag",
  );
}

interface ModelFile {
  file: { name: string; mimeType: string; buffer: Buffer };
  id: string;
  bytes: Buffer;
}

function modelFile(height: number): ModelFile {
  const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1", height });
  const buffer = Buffer.from(bytes);
  return {
    file: { name: fileName, mimeType: "model/gltf-binary", buffer },
    id: createHash("sha256").update(buffer).digest("hex"),
    bytes: buffer,
  };
}

interface ModelImportHook {
  status(id: string): string | null;
  cloud(): { availability: string; models: string[]; uploads: Record<string, string> };
}

function modelStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const h = (window as unknown as { __artikinModelImport?: ModelImportHook })
      .__artikinModelImport;
    return h ? h.status(modelId) : null;
  }, id);
}

function cloudState(page: Page): Promise<ReturnType<ModelImportHook["cloud"]> | null> {
  return page.evaluate(() => {
    const h = (window as unknown as { __artikinModelImport?: ModelImportHook })
      .__artikinModelImport;
    return h ? h.cloud() : null;
  });
}

/** Ids of the models in this browser's IndexedDB. */
function storedIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open("artikin-models");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("meta")) {
            resolve([]);
            return;
          }
          const keys = db.transaction("meta", "readonly").objectStore("meta").getAllKeys();
          keys.onsuccess = () => resolve((keys.result as string[]).sort());
          keys.onerror = () => reject(keys.error);
        };
      }),
  );
}

/** Records every request that carries a body. */
function recordBodies(page: Page): { method: string; url: string; body: Buffer }[] {
  const bodies: { method: string; url: string; body: Buffer }[] = [];
  page.on("request", (request) => {
    const body = request.postDataBuffer();
    if (body?.length) bodies.push({ method: request.method(), url: request.url(), body });
  });
  return bodies;
}

/** Requests whose body carries the model file (its GLB magic or a slice of its binary chunk). */
function modelUploads(
  bodies: readonly { method: string; url: string; body: Buffer }[],
  model: ModelFile,
): string[] {
  const magic = Buffer.from("glTF");
  const binary = model.bytes.subarray(model.bytes.length - 2048, model.bytes.length - 1984);
  const base64 = model.bytes.subarray(0, 60).toString("base64");
  return bodies
    .filter(
      ({ body }) =>
        body.includes(magic) || body.includes(binary) || body.toString("latin1").includes(base64),
    )
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
}

async function openFigurePanel(editor: EditorPage): Promise<void> {
  await editor.selectInOutliner(FIGURE);
  await expect(editor.page.getByTestId("figure-model-section")).toBeVisible();
}

/** The import dialog with the account copy ticked or not (it must be offered). */
async function importThroughDialog(page: Page, model: ModelFile, copy: boolean): Promise<void> {
  await page.getByTestId("figure-model-import").click();
  const dialog = page.getByTestId("model-import-dialog");
  await dialog.getByTestId("model-import-file-input").setInputFiles(model.file);
  await dialog.getByTestId("model-import-rights").check();
  const option = dialog.getByTestId("model-import-cloud-copy");
  await expect(option, "the account copy is offered to signed-in users").toBeVisible();
  await option.setChecked(copy);
  await dialog.getByTestId("model-import-submit").click();
  await expect(dialog).toBeHidden({ timeout: 45_000 });
  await expect.poll(() => modelStatus(page, model.id), { timeout: 30_000 }).toBe("ready");
}

/** Another browser (empty storage) signed in as the same user, with the same guards as the fixtures. */
async function openDevice(browser: Browser, user: TestUser) {
  const context = await browser.newContext({
    baseURL: RUNTIME.baseURL,
    viewport: { width: 1280, height: 800 },
    extraHTTPHeaders: { "x-forwarded-for": nextClientIp() },
  });
  const network = new NetworkGuard();
  await network.attach(context);
  await expectJson(
    await new ArtikinApi(context.request, RUNTIME.baseURL).signIn(user.email, user.password),
    200,
  );
  const page = await context.newPage();
  const consoleErrors = new ConsoleGuard();
  consoleErrors.attach(page);
  const bodies = recordBodies(page);
  return {
    page,
    editor: new EditorPage(page),
    bodies,
    async close() {
      await context.close();
      expect(network.blocked, "requests to hosts other than localhost (CMP-05)").toEqual([]);
      expect(consoleErrors.unexpected(), "unexpected console errors (OBS-01)").toEqual([]);
    },
  };
}

test.describe("Private model copies in the account", () => {
  test.beforeEach(() => requireModelCloud());

  test("MCL-21 MCL-22 a kept copy opens the model on another device; deleting it shows the mannequin there @p0", async ({
    page,
    browser,
    signedInPage,
    editor,
  }) => {
    test.setTimeout(180_000);
    const model = modelFile(1.61);
    const bodies = recordBodies(page);
    const { id: workspaceId } = await signedInPage.api.create();
    await editor.openWorkspace(workspaceId);
    const patches = recordPatches(page, workspaceId);
    await openFigurePanel(editor);
    await importThroughDialog(page, model, true);
    await expect(page.getByTestId("figure-model-in-account")).toBeVisible({ timeout: 60_000 });
    await waitForSaved(editor, 30_000);
    for (const request of modelUploads(bodies, model)) {
      expect(request, "only the opt-in upload to the model storage carries the file").toBe(
        "PUT /api/model-storage",
      );
    }
    expect((await cloudState(page))?.models).toEqual([model.id]);
    expect(
      thumbnailPatches(patches),
      "no thumbnail of a scene with an imported model (ADR-052)",
    ).toEqual([]);

    // Device B: the same account, an empty browser.
    const b = await openDevice(browser, signedInPage.user);
    try {
      await b.editor.openWorkspace(workspaceId);
      await expect.poll(() => modelStatus(b.page, model.id), { timeout: 60_000 }).toBe("ready");
      expect((await b.editor.getDocument()).mannequins[0]?.model?.id).toBe(model.id);
      await openFigurePanel(b.editor);
      await expect(b.page.getByTestId("figure-model-in-account")).toBeVisible();
      await expect(b.page.getByTestId("figure-model-missing")).toHaveCount(0);
      expect(await storedIds(b.page), "kept on device B for the next visit").toEqual([model.id]);
      expect(modelUploads(b.bodies, model), "device B uploads nothing").toEqual([]);
    } finally {
      await b.close();
    }

    // Device A deletes the account copy; its own copy stays.
    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-local-models").click();
    const list = page.getByTestId("local-models-dialog");
    const item = list.locator(`[data-testid="local-model-item"][data-model-id="${model.id}"]`);
    await expect(item).toHaveAttribute("data-in-account", "true");
    await item.getByTestId("local-model-delete-account").click();
    await item.getByTestId("local-model-delete-account-confirm").click();
    await expect(item).toHaveAttribute("data-in-account", "false");
    await expect(item).toHaveAttribute("data-on-device", "true");
    await page.keyboard.press("Escape");

    // A fresh device C: the mannequin and the missing notice.
    const c = await openDevice(browser, signedInPage.user);
    try {
      await c.editor.openWorkspace(workspaceId);
      await expect.poll(() => modelStatus(c.page, model.id), { timeout: 30_000 }).toBe("missing");
      await expect(c.editor.toast(/isn't on this device or in your account/)).toBeVisible();
      await openFigurePanel(c.editor);
      await expect(c.page.getByTestId("figure-model-missing")).toContainText(
        "isn't on this device or in your account",
      );
      expect((await c.editor.getDocument()).mannequins[0]?.model?.id, "the reference is kept").toBe(
        model.id,
      );
    } finally {
      await c.close();
    }
  });

  test("MCL-23 a damaged account copy is discarded with a clear error @p1", async ({
    page,
    signedInPage,
    editor,
  }) => {
    const model = modelFile(1.63);
    const { api } = signedInPage;
    // The account keeps "this model" with other bytes of the same size (the server checks sizes only).
    const damaged = Buffer.from(model.bytes);
    damaged[damaged.length - 16] ^= 0xff;
    const reserved = await expectJson<{
      status: string;
      upload: { method: string; url: string; headers: Record<string, string> };
    }>(
      await api.raw("POST", "/api/models", {
        data: { id: model.id, name: model.file.name, format: "vrm", size: model.bytes.length },
      }),
      201,
    );
    const put = await page.request.fetch(reserved.upload.url, {
      method: reserved.upload.method,
      headers: { ...reserved.upload.headers, origin: RUNTIME.baseURL },
      data: damaged,
    });
    expect(put.ok(), `PUT ${put.status()}`).toBe(true);
    await expectJson(await api.raw("POST", `/api/models/${model.id}/complete`, { data: {} }), 200);

    const scene = makeScene();
    const figureInput = scene.mannequins[0];
    if (!figureInput) throw new Error("scene without a figure");
    figureInput.model = { source: "local", id: model.id, name: model.file.name, format: "vrm" };
    const { id } = await api.create({ scene });
    await editor.openWorkspace(id);
    await expect.poll(() => modelStatus(page, model.id), { timeout: 60_000 }).toBe("error");
    await openFigurePanel(editor);
    await expect(page.getByTestId("figure-model-error")).toContainText("doesn't match this model");
    await expect(page.getByTestId("figure-model-download-retry")).toBeVisible();
    expect(await storedIds(page), "nothing kept").toEqual([]);
  });

  test("MCL-24 a refused upload keeps the model on this device and shows the server's message @p1", async ({
    page,
    clientIp,
    consoleGuard,
    signedInPage,
    editor,
  }) => {
    consoleGuard.allow(/status of 429/);
    const model = modelFile(1.65);
    // E2E builds only: this context's requests see the site's monthly uploads as used up.
    const overrides = JSON.stringify({ limits: { siteUploadsPerMonth: 0 } });
    await page
      .context()
      .setExtraHTTPHeaders({ "x-forwarded-for": clientIp, [MODEL_CLOUD_TEST_HEADER]: overrides });
    const refused = await expectApiError(
      await signedInPage.api.raw("POST", "/api/models", {
        data: { id: model.id, name: model.file.name, format: "vrm", size: model.bytes.length },
        headers: { [MODEL_CLOUD_TEST_HEADER]: overrides },
      }),
      429,
      "MODEL_UPLOAD_QUOTA_REACHED",
    );

    const { id } = await signedInPage.api.create();
    await editor.openWorkspace(id);
    await openFigurePanel(editor);
    await importThroughDialog(page, model, true);
    await expect(page.getByTestId("figure-model-upload-failed")).toContainText(
      refused.error.message,
      { timeout: 30_000 },
    );
    await expect(page.getByTestId("figure-model-upload-retry")).toBeVisible();
    expect(await modelStatus(page, model.id), "the local import is kept").toBe("ready");
    expect(await storedIds(page)).toEqual([model.id]);
  });

  test("MCL-25 without the copy nothing is uploaded; Keep in my account uploads it later in one tap @p1", async ({
    page,
    signedInPage,
    editor,
  }, testInfo) => {
    const model = modelFile(1.67);
    const bodies = recordBodies(page);
    const { id } = await signedInPage.api.create();
    await editor.openWorkspace(id);
    await openFigurePanel(editor);
    await importThroughDialog(page, model, false);
    await expect(page.getByTestId("figure-model-keep")).toBeVisible({ timeout: 30_000 });
    expect(modelUploads(bodies, model), "nothing uploaded without the copy").toEqual([]);
    expect((await cloudState(page))?.models ?? []).toEqual([]);

    // The choice is remembered on this device; the dialogs pass an accessibility scan.
    await page.getByTestId("figure-model-replace").click();
    const dialog = page.getByTestId("model-import-dialog");
    await expect(dialog.getByTestId("model-import-cloud-copy")).not.toBeChecked();
    expect(
      await axeViolations(page, testInfo, "import dialog with the account copy"),
      "axe",
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByTestId("figure-model-keep").click();
    await expect(page.getByTestId("figure-model-in-account")).toBeVisible({ timeout: 60_000 });
    const listed = await expectJson<{ enabled: boolean; models: { id: string }[] }>(
      await signedInPage.api.raw("GET", "/api/models"),
      200,
    );
    expect(listed.models.map((m) => m.id)).toEqual([model.id]);

    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-local-models").click();
    const list = page.getByTestId("local-models-dialog");
    await expect(list.getByTestId("local-models-usage")).toContainText("1 of 5 models");
    expect(await axeViolations(page, testInfo, "saved models with the account"), "axe").toEqual([]);
  });
});
