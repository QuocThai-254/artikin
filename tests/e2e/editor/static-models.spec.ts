import { createHash } from "node:crypto";

import type { Browser, Page } from "@playwright/test";

import {
  type FixtureFileOptions,
  type HumanoidFixtureOptions,
  generateHumanoidFile,
} from "@/lib/model-import/testing/humanoid-fixture";
import type { SceneDocument, Vec3 } from "@/lib/scene";

import { ArtikinApi, expectJson } from "../fixtures/api-client";
import { FEATURES, type FeatureName, requireFeatures } from "../fixtures/features";
import { RUNTIME } from "../fixtures/runtime";
import { makeScene } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import { nextClientIp, type TestUser } from "../fixtures/users";
import { axeViolations, captureEvidence } from "../helpers/a11y";
import type { ScreenPoint } from "../helpers/artikin";
import { omitCamera } from "../helpers/doc";
import { EditorPage, GUEST_DRAFT_KEY } from "../helpers/editor";
import { ConsoleGuard, NetworkGuard } from "../helpers/guards";
import { recordPatches, thumbnailPatches, waitForSaved } from "../helpers/persistence";
import { imageStats } from "../helpers/pixels";

/**
 * Static models (ADR-074, ARCHITECTURE §9.11 — S8): files that can't become a posable figure, shown
 * as they are and placed, turned and sized like scene objects. Only models generated in code are
 * used: a humanoid without a skin, and a rigged one whose bone names nothing recognises.
 */

const FIGURE = "fig_1";

/** Gate on the `staticModels` flag; until S6 adds it, run only when forced through E2E_FEATURES. */
function requireStaticModels(): void {
  requireFeatures("editor", "modelImport");
  const flag = "staticModels";
  if (flag in FEATURES) {
    requireFeatures(flag as unknown as FeatureName);
    return;
  }
  const forced = (process.env.E2E_FEATURES ?? "").split(",").map((name) => name.trim());
  test.fixme(
    !forced.includes("all") && !forced.includes(flag),
    "Awaiting static models (S8, ADR-074) and the staticModels flag",
  );
}

interface ModelFile {
  file: { name: string; mimeType: string; buffer: Buffer };
  /** SHA-256 hex — the scene reference id. */
  id: string;
  bytes: Buffer;
}

function modelFile(options: HumanoidFixtureOptions, fileOptions?: FixtureFileOptions): ModelFile {
  const { bytes, fileName } = generateHumanoidFile(options, fileOptions);
  const buffer = Buffer.from(bytes);
  return {
    file: { name: fileName, mimeType: "model/gltf-binary", buffer },
    id: createHash("sha256").update(buffer).digest("hex"),
    bytes: buffer,
  };
}

/** No skin at all: "no skeleton". */
const STATUE = modelFile({ flavor: "mixamo" }, { skeleton: false });
/** Skinned, but named Bone_001, Bone_002, …: "unsupported rig". */
const UNKNOWN_RIG = modelFile({ flavor: "mixamo", naming: "numbered" });

type Prop = SceneDocument["props"][number];

interface ModelImportHook {
  staticStatus(id: string): string | null;
  cloud(): { availability: string; models: string[]; uploads: Record<string, string> };
}

function staticStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (window as unknown as { __artikinModelImport?: ModelImportHook })
      .__artikinModelImport;
    return hook ? hook.staticStatus(modelId) : null;
  }, id);
}

function cloudAvailability(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const hook = (window as unknown as { __artikinModelImport?: ModelImportHook })
      .__artikinModelImport;
    return hook ? hook.cloud().availability : null;
  });
}

/** Ids and usage of the models in this browser's IndexedDB. */
function storedModels(page: Page): Promise<{ id: string; usage: string | null }[]> {
  return page.evaluate(
    () =>
      new Promise<{ id: string; usage: string | null }[]>((resolve, reject) => {
        const request = indexedDB.open("artikin-models");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains("meta")) {
            resolve([]);
            return;
          }
          const all = db.transaction("meta", "readonly").objectStore("meta").getAll();
          all.onsuccess = () =>
            resolve(
              (all.result as { id: string; usage?: string }[]).map(({ id, usage }) => ({
                id,
                usage: usage ?? null,
              })),
            );
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** Records every request that carries a body; the network guard already keeps them on localhost. */
function recordBodies(page: Page): { method: string; url: string; body: Buffer }[] {
  const bodies: { method: string; url: string; body: Buffer }[] = [];
  page.on("request", (request) => {
    const body = request.postDataBuffer();
    if (body?.length) bodies.push({ method: request.method(), url: request.url(), body });
  });
  return bodies;
}

/** Requests whose body carries the model file (its GLB magic, a slice of its binary chunk, base64). */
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

/**
 * Picks the file in the open import dialog and confirms the rights. The account copy (offered to
 * signed-in users when the server keeps models) is set as asked once the page knows whether it is
 * offered.
 */
async function chooseFile(page: Page, model: ModelFile, { copy = false } = {}): Promise<void> {
  const dialog = page.getByTestId("model-import-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("model-import-file-input").setInputFiles(model.file);
  await expect(dialog.getByText(model.file.name)).toBeVisible();
  await dialog.getByTestId("model-import-rights").check();
  await expect.poll(() => cloudAvailability(page)).not.toBe("unknown");
  const option = dialog.getByTestId("model-import-cloud-copy");
  if (copy) await expect(option, "the account copy is offered").toBeVisible();
  if ((await option.count()) > 0) await option.setChecked(copy);
}

async function sceneProps(editor: EditorPage): Promise<Prop[]> {
  return (await editor.getDocument()).props;
}

async function propById(editor: EditorPage, id: string): Promise<Prop> {
  const found = (await sceneProps(editor)).find((prop) => prop.id === id);
  expect(found, id).toBeDefined();
  return found as Prop;
}

/** A point inside the model's body: above its pivot, at `height` (m) in the scene. */
function bodyPoint(prop: Prop, height: number): { kind: "world"; position: Vec3 } {
  const [x, , z] = prop.transform.position;
  return { kind: "world", position: [x, height, z] };
}

/** Whether a page point reaches the 3D view (no toast, panel or control covers it). */
function onCanvas(page: Page, point: { x: number; y: number }): Promise<boolean> {
  return page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === "CANVAS", {
    x: point.x,
    y: point.y,
  });
}

/** Waits until nothing covers the point (toasts close by themselves), then returns it. */
async function uncovered<P extends { x: number; y: number }>(page: Page, point: P): Promise<P> {
  await expect
    .poll(() => onCanvas(page, point), { message: "the point is on the 3D view" })
    .toBe(true);
  return point;
}

/**
 * Two uncovered on-screen points of the selected model's turn ring a quarter turn apart (Move
 * tool): the ring lies on the floor around the model, its radius from the model's footprint
 * (`static-models.tsx`).
 */
async function ringQuarter(editor: EditorPage, prop: Prop): Promise<[ScreenPoint, ScreenPoint]> {
  const [x, , z] = prop.transform.position;
  const radius = Math.max(
    0.3,
    Math.hypot(prop.size[0], prop.size[2]) * prop.transform.scale * 0.55,
  );
  // Angles as the ring measures them: atan2(dx, dz), so 0° is +Z and 90° is +X.
  const at = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return editor.projectAnywhere({
      kind: "world",
      position: [x + radius * Math.sin(a), 0.012, z + radius * Math.cos(a)],
    });
  };
  const usable = async (point: ScreenPoint) =>
    point.visible && (await onCanvas(editor.page, point));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    for (let start = 0; start < 360; start += 30) {
      const [from, to] = [await at(start), await at(start + 90)];
      if ((await usable(from)) && (await usable(to))) return [from, to];
    }
    await editor.page.waitForTimeout(500);
  }
  throw new Error("no quarter of the turn ring is on screen");
}

/** Scene model references are exactly `{ source, id, name, format }`. */
function expectReferenceOnly(props: readonly Prop[]): void {
  for (const prop of props)
    expect(Object.keys(prop.model).sort(), `${prop.id}.model`).toEqual([
      "format",
      "id",
      "name",
      "source",
    ]);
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

test.describe("Static models", () => {
  test.beforeEach(() => requireStaticModels());

  test("STM-01 a file without a skeleton imports as a static model on this device, and is moved, turned, sized and exported @p0", async ({
    page,
    editor,
  }, testInfo) => {
    test.setTimeout(150_000);
    const bodies = recordBodies(page);
    await editor.openGuest();
    const before = await editor.getDocument();

    // As a figure it can't be used; the dialog says why and offers the static model.
    await editor.selectInOutliner(FIGURE);
    await page.getByTestId("figure-model-import").click();
    const dialog = page.getByTestId("model-import-dialog");
    await chooseFile(page, STATUE);
    await dialog.getByTestId("model-import-submit").click();
    await expect(dialog.getByTestId("model-import-error")).toHaveAttribute(
      "data-code",
      "NO_SKELETON",
      {
        timeout: 30_000,
      },
    );
    const offer = dialog.getByTestId("model-import-static-offer");
    await expect(offer).toContainText("It keeps the pose it has in the file");
    await captureEvidence(page, testInfo, "stm-01-static-offer", false);
    expect(await axeViolations(page, testInfo, "static model offer")).toEqual([]);
    await offer.getByTestId("model-import-static").click();
    await expect(dialog).toBeHidden({ timeout: 45_000 });
    await expect(
      editor.toast(/was added as a static model — it stays on this device/),
    ).toBeVisible();

    const doc = await editor.getDocument();
    expect(doc.props).toHaveLength(1);
    const added = doc.props[0] as Prop;
    expect(added.model).toEqual({
      source: "local",
      id: STATUE.id,
      name: STATUE.file.name,
      format: "glb",
    });
    expectReferenceOnly(doc.props);
    expect(doc.mannequins, "the figure is unchanged").toEqual(before.mannequins);
    expect(added.transform.position[1], "standing on the floor").toBe(0);
    expect(added.transform.scale, "a plausible size in meters is kept").toBe(1);
    expect(added.size[1]).toBeGreaterThan(1.5);
    expect(await editor.getSelection()).toEqual({ kind: "prop", propId: added.id });
    await expect.poll(() => staticStatus(page, STATUE.id)).toBe("ready");
    expect(await storedModels(page)).toEqual([{ id: STATUE.id, usage: "static" }]);
    await expect(page.getByTestId("static-model-placeholder")).toHaveCount(0);
    await expect(page.getByTestId("outliner-props")).toContainText("Models 1/8");
    await expect(page.getByTestId("prop-panel")).toBeVisible();
    expect(await axeViolations(page, testInfo, "static model panel")).toEqual([]);

    // A click on its body selects it; in Move mode a drag moves it on the floor, one undo step.
    await editor.shortcut("Escape");
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
    await editor.waitForIdle();
    await editor.click(await uncovered(page, await editor.project(bodyPoint(added, 1.0))));
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "prop", propId: added.id });
    await expect(page.getByTestId("status-selection")).toHaveText(added.name);
    await editor.shortcut("m");
    await expect.poll(() => editor.getTool()).toBe("move");
    await expect(page.getByTestId("status-hint")).toContainText("Shift: up and down");
    await editor.waitForIdle();
    const [x0, , z0] = added.transform.position;
    const grab = await uncovered(page, await editor.project(bodyPoint(added, 1.0)));
    const drop = await editor.project({ kind: "world", position: [x0 + 0.6, 1.0, z0 + 0.5] });
    const past = (await editor.getHistory()).past;
    await editor.drag(grab, drop, { steps: 10 });
    await editor.waitForIdle();
    const moved = await propById(editor, added.id);
    expect(moved.transform.position[0]).toBeCloseTo(x0 + 0.6, 1);
    expect(moved.transform.position[1]).toBe(0);
    expect(moved.transform.position[2]).toBeCloseTo(z0 + 0.5, 1);
    expect((await editor.getHistory()).past, "one drag = one undo step").toBe(past + 1);

    // With Shift held it goes up and down instead, staying where it stands on the floor.
    const lift = await uncovered(page, await editor.project(bodyPoint(moved, 1.0)));
    await page.keyboard.down("Shift");
    await editor.drag(lift, { x: lift.x, y: lift.y - 60 }, { steps: 6 });
    await page.keyboard.up("Shift");
    await editor.waitForIdle();
    const lifted = (await propById(editor, added.id)).transform.position;
    expect(lifted[1]).toBeGreaterThan(0.1);
    expect([lifted[0], lifted[2]]).toEqual([
      moved.transform.position[0],
      moved.transform.position[2],
    ]);

    // The floor ring turns it: a quarter of the ring is a quarter turn.
    const [quarterFrom, quarterTo] = await ringQuarter(editor, await propById(editor, added.id));
    await editor.drag(quarterFrom, quarterTo, { steps: 16 });
    await editor.waitForIdle();
    const yaw = (await propById(editor, added.id)).transform.rotation[1];
    expect(yaw).toBeGreaterThan(80);
    expect(yaw).toBeLessThan(100);

    // It is in the exported image (transparent, no floor: only figures and models are drawn).
    const shown = await imageStats(
      page,
      await editor.exportPng({ transparent: true, includeFloor: false }),
    );
    await page.getByTestId("prop-visibility").click();
    await expect.poll(async () => (await propById(editor, added.id)).visible).toBe(false);
    const hidden = await imageStats(
      page,
      await editor.exportPng({ transparent: true, includeFloor: false }),
    );
    expect(shown.meanAlpha, "the static model is drawn in the export").toBeGreaterThan(
      hidden.meanAlpha + 1,
    );
    await page.getByTestId("prop-visibility").click();
    await expect.poll(async () => (await propById(editor, added.id)).visible).toBe(true);

    // Exact values in the panel: turn, height, tilt and back onto the floor.
    await editor.setNumber("prop-rotation-y-input", 45);
    await expect
      .poll(async () => (await propById(editor, added.id)).transform.rotation)
      .toEqual([0, 45, 0]);
    await editor.setNumber("prop-size-input", 0.85);
    await expect
      .poll(async () => (await propById(editor, added.id)).transform.scale)
      .toBeCloseTo(0.85 / added.size[1], 4);
    await editor.setNumber("prop-rotation-x-input", 25);
    await page.getByTestId("prop-drop-to-floor").click();
    await expect
      .poll(async () => (await propById(editor, added.id)).transform.position[1], {
        message: "tilted, its lowest point would be under the floor",
      })
      .toBeGreaterThan(0.005);
    await editor.setNumber("prop-rotation-x-input", 0);
    await page.getByTestId("prop-drop-to-floor").click();
    await expect.poll(async () => (await propById(editor, added.id)).transform.position[1]).toBe(0);
    await captureEvidence(page, testInfo, "stm-01-static-model", false);

    // The guest draft keeps it; after a reload the file comes back from this browser.
    const final = await propById(editor, added.id);
    await expect
      .poll(async () => {
        const raw = await page.evaluate((key) => localStorage.getItem(key), GUEST_DRAFT_KEY);
        return raw ? (JSON.parse(raw) as { props?: unknown }).props : null;
      })
      .toEqual([final]);
    await page.reload();
    await editor.waitForReady();
    expect(await sceneProps(editor)).toEqual([final]);
    await expect.poll(() => staticStatus(page, STATUE.id)).toBe("ready");
    await expect(page.getByTestId("static-model-placeholder")).toHaveCount(0);
    expect(modelUploads(bodies, STATUE), "no request carries the file").toEqual([]);
  });

  test("STM-02 imported straight from Add figure, added again from Saved models; the pose lock and its own lock freeze it @p0", async ({
    page,
    editor,
  }) => {
    test.setTimeout(150_000);
    await editor.openGuest();
    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-import-static").click();
    const dialog = page.getByTestId("model-import-dialog");
    await expect(dialog.getByRole("heading", { name: "Import a static model" })).toBeVisible();
    await chooseFile(page, UNKNOWN_RIG);
    await dialog.getByTestId("model-import-submit").click();
    await expect(dialog).toBeHidden({ timeout: 45_000 });
    await expect.poll(async () => (await sceneProps(editor)).length).toBe(1);
    expect((await editor.getDocument()).mannequins[0]?.model, "no figure shows it").toBeUndefined();

    // Saved models offers it as a static model only.
    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-local-models").click();
    const list = page.getByTestId("local-models-dialog");
    const item = list.locator(
      `[data-testid="local-model-item"][data-model-id="${UNKNOWN_RIG.id}"]`,
    );
    await expect(item).toBeVisible();
    await expect(item.getByTestId("local-model-use")).toHaveCount(0);
    await item.getByTestId("local-model-add-static").click();
    await expect(list).toBeHidden();
    await expect.poll(async () => (await sceneProps(editor)).length).toBe(2);
    await expect(page.getByTestId("outliner-props")).toContainText("Models 2/8");
    const [first, second] = await sceneProps(editor);
    if (!first || !second) throw new Error("two static models expected");
    expect(second.model).toEqual(first.model);
    await expect.poll(() => staticStatus(page, UNKNOWN_RIG.id)).toBe("ready");

    // L locks the pose, lights and view: static models are part of the pose lock. Like a figure, a
    // model that gets locked is deselected; the outliner can still select it to show why it's frozen.
    await editor.shortcut("m");
    await editor.waitForIdle();
    await editor.shortcut("l");
    await expect.poll(async () => (await editor.getDocument()).lock.pose).toBe(true);
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
    await editor.selectInOutliner(second.id);
    const locked = omitCamera(await editor.getDocument());
    const body = await uncovered(page, await editor.canvasPointFor(bodyPoint(second, 1.0)));
    await editor.drag(body, { x: body.x + 140, y: body.y + 30 });
    await editor.waitForIdle();
    await editor.shortcut("Delete");
    await editor.shortcut("Control+d");
    expect(omitCamera(await editor.getDocument())).toEqual(locked);
    await expect(page.getByTestId("prop-panel")).toContainText(
      "Pose locked — unlock to move, turn or resize it.",
    );
    for (const id of [
      "prop-size-input",
      "prop-rotation-y-input",
      "prop-drop-to-floor",
      "prop-duplicate",
      "prop-delete",
    ])
      await expect(page.getByTestId(id), id).toBeDisabled();
    await editor.shortcut("l");
    await expect.poll(async () => (await editor.getDocument()).lock.pose).toBe(false);

    // Its own lock: a click says why it can't be edited, and a drag on it turns the view instead of
    // moving it (the click comes first, while the view is where the point was measured).
    await editor.selectInOutliner(second.id);
    await page.getByTestId("prop-lock").click();
    await expect.poll(async () => (await propById(editor, second.id)).locked).toBe(true);
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
    await editor.waitForIdle();
    const ownLockBody = await uncovered(page, await editor.project(bodyPoint(second, 1.0)));
    await editor.click(ownLockBody);
    await expect(editor.toast("This model is locked — unlock it to edit")).toBeVisible();
    expect(await editor.getSelection()).toEqual({ kind: "none" });
    const ownLock = omitCamera(await editor.getDocument());
    await editor.drag(ownLockBody, { x: ownLockBody.x + 140, y: ownLockBody.y + 30 });
    await editor.waitForIdle();
    expect(omitCamera(await editor.getDocument())).toEqual(ownLock);
    await editor.selectInOutliner(first.id);
    await editor.setNumber("prop-rotation-y-input", -60);
    await expect
      .poll(async () => (await propById(editor, first.id)).transform.rotation[1])
      .toBe(-60);
  });

  test("STM-03 a workspace opened where the file isn't shows a box in its place; re-importing shows the model, and no thumbnail is uploaded @p0", async ({
    page,
    signedInPage,
    editor,
  }, testInfo) => {
    requireFeatures("cloudEditor", "autosave", "thumbnails");
    test.setTimeout(150_000);
    const bodies = recordBodies(page);
    const placed: Prop = {
      id: "prop_statue1",
      name: "Statue",
      model: { source: "local", id: STATUE.id, name: STATUE.file.name, format: "glb" },
      size: [1.6, 1.7, 0.3],
      transform: { position: [1.2, 0, 0.6], rotation: [0, 30, 0], scale: 1 },
      visible: true,
      locked: false,
    };
    const { id } = await signedInPage.api.create({ scene: { ...makeScene(), props: [placed] } });
    await editor.openWorkspace(id);
    const patches = recordPatches(page, id);

    await expect.poll(() => staticStatus(page, STATUE.id), { timeout: 30_000 }).toBe("missing");
    // The notice names the file to import again (the box names the model).
    await expect(editor.toast(`“${STATUE.file.name}” isn't on this device`)).toContainText(
      "a box shows where it stands",
    );
    const box = page.locator(
      '[data-testid="static-model-placeholder"][data-prop-id="prop_statue1"]',
    );
    await expect(box).toHaveAttribute("data-state", "missing");
    await expect(box).toContainText("Statue");
    await expect(box).toContainText("Not on this device");
    await editor.selectInOutliner(placed.id);
    await expect(page.getByTestId("prop-model-missing")).toContainText("isn't on this device");
    await captureEvidence(page, testInfo, "stm-03-missing-file-box", false);
    expect(await axeViolations(page, testInfo, "static model file missing")).toEqual([]);

    await page.getByTestId("prop-model-reimport").click();
    const dialog = page.getByTestId("model-import-dialog");
    await expect(dialog.getByRole("heading", { name: "Import a static model" })).toBeVisible();
    await chooseFile(page, STATUE);
    await dialog.getByTestId("model-import-submit").click();
    await expect(dialog).toBeHidden({ timeout: 45_000 });
    await expect.poll(() => staticStatus(page, STATUE.id)).toBe("ready");
    await expect(box).toHaveCount(0);
    const restored = await propById(editor, placed.id);
    expect(restored.transform.position, "its place is kept").toEqual(placed.transform.position);
    expect(restored.transform.rotation).toEqual(placed.transform.rotation);
    expect(restored.size[1] * restored.transform.scale, "…and its height").toBeCloseTo(1.7, 3);

    // Autosave stores the reference only, and nothing drawn from the model (ADR-052, ADR-074).
    await waitForSaved(editor, 30_000);
    const stored = await signedInPage.api.get(id);
    expect(stored.scene.props).toEqual([restored]);
    expectReferenceOnly(stored.scene.props);
    await page.waitForTimeout(4_000);
    expect(
      thumbnailPatches(patches),
      "thumbnail uploads while a scene shows a static model",
    ).toEqual([]);
    for (const patch of patches)
      expect(Object.keys(patch.request.postDataJSON() as object), "PATCH body keys").not.toContain(
        "thumbnail",
      );
    expect((await signedInPage.api.get(id)).thumbnail, "stored thumbnail").toBeNull();
    expect(modelUploads(bodies, STATUE), "no request carries the file").toEqual([]);
  });

  test("STM-04 a static model's private copy in the account opens it on another device @p1", async ({
    page,
    browser,
    signedInPage,
    editor,
  }) => {
    requireFeatures("cloudEditor", "autosave", "modelCloud");
    test.setTimeout(180_000);
    const bodies = recordBodies(page);
    const { id } = await signedInPage.api.create();
    await editor.openWorkspace(id);
    await page.getByTestId("toolbar-add-figure").click();
    await page.getByTestId("add-figure-import-static").click();
    await chooseFile(page, STATUE, { copy: true });
    await page.getByTestId("model-import-dialog").getByTestId("model-import-submit").click();
    await expect(page.getByTestId("model-import-dialog")).toBeHidden({ timeout: 45_000 });
    await expect(page.getByTestId("prop-model-in-account")).toBeVisible({ timeout: 60_000 });
    await waitForSaved(editor, 30_000);
    for (const request of modelUploads(bodies, STATUE))
      expect(request, "only the opt-in upload carries the file").toBe("PUT /api/model-storage");

    const b = await openDevice(browser, signedInPage.user);
    try {
      await b.editor.openWorkspace(id);
      await expect.poll(() => staticStatus(b.page, STATUE.id), { timeout: 60_000 }).toBe("ready");
      await expect(b.page.getByTestId("static-model-placeholder")).toHaveCount(0);
      const [prop] = await sceneProps(b.editor);
      if (!prop) throw new Error("the static model is in the workspace");
      await b.editor.selectInOutliner(prop.id);
      await expect(b.page.getByTestId("prop-model-in-account")).toBeVisible();
      expect(await storedModels(b.page), "kept on device B for the next visit").toEqual([
        { id: STATUE.id, usage: "static" },
      ]);
      expect(modelUploads(b.bodies, STATUE), "device B uploads nothing").toEqual([]);
    } finally {
      await b.close();
    }
  });
});
