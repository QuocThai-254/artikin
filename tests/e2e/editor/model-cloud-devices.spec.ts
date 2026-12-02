import { createHash } from "node:crypto";

import type { Browser, Page } from "@playwright/test";

import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";

import { ArtikinApi, expectJson } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { RUNTIME } from "../fixtures/runtime";
import { expect, test } from "../fixtures/test";
import { nextClientIp, type TestUser } from "../fixtures/users";
import { captureEvidence } from "../helpers/a11y";
import { getRenderStats } from "../helpers/artikin";
import { EditorPage } from "../helpers/editor";
import { ConsoleGuard, NetworkGuard } from "../helpers/guards";
import { waitForSaved } from "../helpers/persistence";

/**
 * Private model copies across devices (S6's QA pass of ADR-073, TEST_PLAN §4.27 MCL-27): a model
 * imported before the account copy existed is in this browser only. It must never be uploaded by
 * itself — only on "Keep in my account" — and then another device of the account must draw the model
 * itself, not the mannequin: the model's triangles and colours, as on the importing device. Only the
 * humanoid generated in code is used; every request stays on localhost.
 */

const FIGURE = "fig_1";
/** The import dialog's remembered choice (`keepCopyPreference`); browsers from before ADR-073 have none. */
const KEEP_COPY_KEY = "artikin:model-copy:v1";
/** Per-device view preferences: "high" keeps full detail all the time (Auto lowers it on slow machines). */
const VIEW_PREFS: readonly [string, string] = ["artikin:prefs:v1", JSON.stringify({ renderQuality: "high" })];

function fullDetail([key, value]: readonly [string, string]): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A new page's first about:blank document may have no storage; the app's pages do.
  }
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

function modelStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (window as unknown as { __artikinModelImport?: { status(id: string): string | null } })
      .__artikinModelImport;
    return hook ? hook.status(modelId) : null;
  }, id);
}

/** Requests whose body carries the model file (its GLB magic or a slice of its binary chunk). */
function recordModelUploads(page: Page, model: ModelFile): string[] {
  const uploads: string[] = [];
  const magic = Buffer.from("glTF");
  const binary = model.bytes.subarray(model.bytes.length - 2048, model.bytes.length - 1984);
  page.on("request", (request) => {
    const body = request.postDataBuffer();
    if (body?.length && (body.includes(magic) || body.includes(binary))) {
      uploads.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  return uploads;
}

/** The canvas once rendering is idle, without toasts or viewport overlays on top of it. */
async function settledCanvas(editor: EditorPage): Promise<Buffer> {
  await editor.page.addStyleTag({
    content: "[data-sonner-toaster], [data-viewport-overlay] { visibility: hidden !important; }",
  });
  await editor.page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  return editor.screenshotCanvas();
}

/**
 * Shares of canvas pixels in the wooden mannequin's warm browns and in the imported model's white,
 * decoded in the browser. Robust where exact pixel equality between two browsers isn't: under load
 * the same view drawn by two pages can be offset by a few pixels (QA_REPORT §11).
 */
function colourShares(page: Page, png: Buffer): Promise<{ wood: number; white: number }> {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("2D canvas unavailable");
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let wood = 0;
    let white = 0;
    for (let index = 0; index < data.length; index += 4) {
      const r = data[index] ?? 0;
      const g = data[index + 1] ?? 0;
      const b = data[index + 2] ?? 0;
      if (r > 120 && r - b > 50 && r > g && g > b) wood += 1;
      else if (r > 200 && g > 200 && b > 200) white += 1;
    }
    const pixels = data.length / 4;
    return { wood: wood / pixels, white: white / pixels };
  }, png.toString("base64"));
}

/** Another browser (empty storage) signed in as the same user, with the fixtures' guards. */
async function openDevice(browser: Browser, user: TestUser) {
  const context = await browser.newContext({
    baseURL: RUNTIME.baseURL,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    extraHTTPHeaders: { "x-forwarded-for": nextClientIp() },
  });
  const network = new NetworkGuard();
  await network.attach(context);
  await context.addInitScript(fullDetail, VIEW_PREFS);
  await expectJson(
    await new ArtikinApi(context.request, RUNTIME.baseURL).signIn(user.email, user.password),
    200,
  );
  const page = await context.newPage();
  const consoleErrors = new ConsoleGuard();
  consoleErrors.attach(page);
  return {
    page,
    editor: new EditorPage(page),
    async close() {
      await context.close();
      expect(network.blocked, "requests to hosts other than localhost (CMP-05)").toEqual([]);
      expect(consoleErrors.unexpected(), "unexpected console errors (OBS-01)").toEqual([]);
    },
  };
}

test.describe("Private model copies across devices", () => {
  test.beforeEach(() =>
    requireFeatures("editor", "modelImport", "cloudEditor", "autosave", "modelCloud"),
  );

  test("MCL-27 a model imported before the account copy is uploaded only on Keep in my account, then another device renders it @p0", async ({
    page,
    browser,
    signedInPage,
    editor,
  }, testInfo) => {
    test.setTimeout(240_000);
    await page.addInitScript(fullDetail, VIEW_PREFS);
    const model = modelFile(1.59);
    const uploads = recordModelUploads(page, model);
    const { id: workspaceId } = await signedInPage.api.create();
    await editor.openWorkspace(workspaceId);
    await editor.selectInOutliner(FIGURE);

    // An import from before ADR-073: in this browser only, and no remembered choice.
    await page.getByTestId("figure-model-import").click();
    const dialog = page.getByTestId("model-import-dialog");
    await dialog.getByTestId("model-import-file-input").setInputFiles(model.file);
    await dialog.getByTestId("model-import-rights").check();
    await dialog.getByTestId("model-import-cloud-copy").setChecked(false);
    await dialog.getByTestId("model-import-submit").click();
    await expect(dialog).toBeHidden({ timeout: 45_000 });
    await expect.poll(() => modelStatus(page, model.id), { timeout: 30_000 }).toBe("ready");
    await waitForSaved(editor, 30_000);
    await page.evaluate((key) => window.localStorage.removeItem(key), KEEP_COPY_KEY);

    // Another device before the copy exists: the mannequin, with the missing notice.
    const before = await openDevice(browser, signedInPage.user);
    let mannequin: Buffer;
    let mannequinTriangles: number | undefined;
    try {
      await before.editor.openWorkspace(workspaceId);
      await expect.poll(() => modelStatus(before.page, model.id), { timeout: 30_000 }).toBe("missing");
      mannequin = await settledCanvas(before.editor);
      mannequinTriangles = (await getRenderStats(before.page))?.triangles;
    } finally {
      await before.close();
    }

    // This device opens the workspace again: the model loads from the browser, nothing is uploaded
    // by itself, and both entry points offer the copy.
    const libraryRequests: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/models") libraryRequests.push(request.method());
    });
    await page.reload();
    await editor.waitForReady();
    await expect.poll(() => modelStatus(page, model.id), { timeout: 30_000 }).toBe("ready");
    const onThisDevice = await settledCanvas(editor);
    const modelTriangles = (await getRenderStats(page))?.triangles;
    await page.waitForTimeout(3_000);
    expect(uploads, "nothing uploaded without Keep in my account").toEqual([]);
    expect(libraryRequests, "the account's list is read once").toEqual(["GET"]);
    await editor.selectInOutliner(FIGURE);
    await expect(page.getByTestId("figure-model-keep")).toBeVisible();

    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-local-models").click();
    const item = page
      .getByTestId("local-models-dialog")
      .locator(`[data-testid="local-model-item"][data-model-id="${model.id}"]`);
    await expect(item).toHaveAttribute("data-on-device", "true");
    await expect(item).toHaveAttribute("data-in-account", "false");
    await item.getByTestId("local-model-keep").click();
    await expect(item).toHaveAttribute("data-in-account", "true", { timeout: 60_000 });
    await page.keyboard.press("Escape");
    expect(uploads, "one upload, to the model storage only").toEqual(["PUT /api/model-storage"]);

    // A third, empty browser of the account: the model downloads and renders as on this device.
    const after = await openDevice(browser, signedInPage.user);
    try {
      await after.editor.openWorkspace(workspaceId);
      await expect.poll(() => modelStatus(after.page, model.id), { timeout: 60_000 }).toBe("ready");
      const onOtherDevice = await settledCanvas(after.editor);
      const otherTriangles = (await getRenderStats(after.page))?.triangles;
      const [mannequinColours, thisColours, otherColours] = await Promise.all(
        [mannequin, onThisDevice, onOtherDevice].map((png) => colourShares(after.page, png)),
      );
      const percent = (share: number | undefined) => `${((share ?? 0) * 100).toFixed(2)} %`;
      testInfo.annotations.push({
        type: "info",
        description: `Triangles: model here ${modelTriangles}, other device ${otherTriangles}, mannequin ${mannequinTriangles}; wood-coloured pixels: mannequin ${percent(mannequinColours?.wood)}, this device ${percent(thisColours?.wood)}, other device ${percent(otherColours?.wood)}; white: mannequin ${percent(mannequinColours?.white)}, this device ${percent(thisColours?.white)}, other device ${percent(otherColours?.white)}`,
      });
      await testInfo.attach("mcl-27-mannequin.png", { body: mannequin, contentType: "image/png" });
      await testInfo.attach("mcl-27-this-device.png", { body: onThisDevice, contentType: "image/png" });
      await testInfo.attach("mcl-27-other-device.png", { body: onOtherDevice, contentType: "image/png" });
      await captureEvidence(after.page, testInfo, "mcl-27-other-device-page", false);
      expect(otherTriangles, "the other device draws the model").toBe(modelTriangles);
      expect(otherTriangles, "…not the mannequin").not.toBe(mannequinTriangles);
      expect(mannequinColours?.wood ?? 0, "reference: the wooden mannequin").toBeGreaterThan(0.01);
      expect(otherColours?.wood ?? 1, "no mannequin on the other device").toBeLessThan(0.001);
      expect(otherColours?.white ?? 0, "the white model on the other device").toBeGreaterThan(0.02);
      expect(
        Math.abs((otherColours?.white ?? 0) - (thisColours?.white ?? 0)),
        "as much of the model as on the importing device",
      ).toBeLessThan(0.005);
    } finally {
      await after.close();
    }
  });
});
