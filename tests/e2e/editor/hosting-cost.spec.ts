import { createHash } from "node:crypto";

import type { Page } from "@playwright/test";

import { MODEL_CLOUD_TEST_HEADER } from "@/lib/model-cloud/testing";
import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";

import { expectJson } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { RUNTIME } from "../fixtures/runtime";
import { makeScene } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import { decodeDataUrl } from "../fixtures/thumbnails";
import { EditorPage, GUEST_DRAFT_KEY } from "../helpers/editor";
import { NetworkGuard } from "../helpers/guards";
import {
  isCameraPending,
  patchThumbnail,
  recordPatches,
  saveNow,
  scenePatches,
  thumbnailUpdates,
  waitForSaved,
} from "../helpers/persistence";

/**
 * Hosting cost on a free tier (owner's request; Q-06): what an editing session costs the server.
 * S4's save policy (ADR-058) — debounce 3 s, max wait 30 s, nothing saved without a change,
 * camera-only changes never saved alone (Ctrl/Cmd+S saves them explicitly), thumbnails only after
 * content changes, at most every 120 s and ≤ 25 KB, usually inside the next scene save.
 */

const CAMERA_ONLY_MS = 60_000;
/** Longer than the autosave debounce: a pending save would have been sent by then. */
const DEBOUNCE_WINDOW_MS = 5_000;
const MAX_WAIT_MS = 30_000;
const THUMBNAIL_MIN_GAP_MS = 120_000;
const THUMBNAIL_MAX_BYTES = 25 * 1024;

test.describe("Hosting cost — editing", () => {
  test.beforeEach(() => requireFeatures("editor", "cloudEditor", "savePolicy"));

  test("COST-04 a minute of orbiting, zooming and panning saves nothing; Ctrl+S then saves the view once @p0 @slow", async ({
    page,
    signedInPage,
    editor,
  }) => {
    test.setTimeout(CAMERA_ONLY_MS + 120_000);
    const workspace = await signedInPage.api.create();
    const patches = recordPatches(page, workspace.id);
    const sent = () => patches.map((patch) => patch.request.postData()?.slice(0, 120));
    await editor.openWorkspace(workspace.id);
    await waitForSaved(editor);

    // Nothing pending: Ctrl+S sends nothing.
    await editor.shortcut("ControlOrMeta+s");
    await page.waitForTimeout(DEBOUNCE_WINDOW_MS);
    expect(sent(), "PATCH after Ctrl+S with nothing pending").toEqual([]);

    const until = Date.now() + CAMERA_ONLY_MS;
    for (let step = 0; Date.now() < until; step += 1) {
      if (step % 3 === 0) await editor.orbit(140, step % 2 === 0 ? 20 : -20);
      else if (step % 3 === 1) await editor.wheel(step % 2 === 0 ? 120 : -120, 2);
      else await editor.pan(step % 2 === 0 ? 40 : -40, 0);
      await editor.waitForIdle();
    }
    const view = await editor.flushCamera();
    // Give a (wrong) pending save the time to go out before counting.
    await page.waitForTimeout(DEBOUNCE_WINDOW_MS);
    expect(sent(), "PATCH requests while only the view changed").toEqual([]);
    // A new view is not unsaved work: still Saved, with the view marked as pending.
    await expect(page.getByTestId("save-status")).toHaveAttribute("data-status", "saved");
    expect(await isCameraPending(editor), "camera view pending").toBe(true);

    // Ctrl+S is an explicit, complete save: exactly one PATCH, carrying the scene with the new view.
    await saveNow(editor, workspace.id);
    expect(patches, "PATCH requests after Ctrl+S").toHaveLength(1);
    const { scene } = patches[0]?.request.postDataJSON() as {
      scene?: { camera: { position: number[]; target: number[] } };
    };
    expect(scene, "the scene, with the new view").toBeDefined();
    scene?.camera.position.forEach((value, index) =>
      expect(value).toBeCloseTo(view.position[index] ?? NaN, 3),
    );
    scene?.camera.target.forEach((value, index) =>
      expect(value).toBeCloseTo(view.target[index] ?? NaN, 3),
    );

    // Saved and nothing pending: another Ctrl+S sends nothing.
    await editor.shortcut("ControlOrMeta+s");
    await page.waitForTimeout(DEBOUNCE_WINDOW_MS);
    expect(patches, "PATCH requests in total").toHaveLength(1);
  });

  test("COST-05 continuous editing stays within the save budget @p1 @slow", async ({
    page,
    signedInPage,
    editor,
  }, testInfo) => {
    test.skip(
      process.env.E2E_COST !== "1",
      "Long run (10 min by default): set E2E_COST=1, and E2E_COST_MINUTES to change the length",
    );
    const minutes = Number(process.env.E2E_COST_MINUTES ?? "10");
    test.setTimeout((minutes + 3) * 60_000);
    const workspace = await signedInPage.api.create();
    const patches = recordPatches(page, workspace.id);
    await editor.openWorkspace(workspace.id);
    await editor.pickBone("leftLowerArm");

    // A user posing: one change per second for 25 s, then 5 s of looking — repeated.
    const started = Date.now();
    const end = started + minutes * 60_000;
    let flex = 10;
    while (Date.now() < end) {
      const burstEnd = Math.min(end, Date.now() + 25_000);
      while (Date.now() < burstEnd) {
        flex = flex >= 120 ? 10 : flex + 7;
        await editor.setNumber("bone-input-flex", flex);
        await page.waitForTimeout(1_000);
      }
      await page.waitForTimeout(DEBOUNCE_WINDOW_MS);
    }
    await waitForSaved(editor, MAX_WAIT_MS + 10_000);

    const saves = scenePatches(patches);
    const thumbnails = thumbnailUpdates(patches);
    const durationMs = Date.now() - started;
    const sceneBudget = Math.ceil(durationMs / MAX_WAIT_MS) + 1;
    const thumbnailBudget = Math.ceil(durationMs / THUMBNAIL_MIN_GAP_MS) + 1;
    const thumbnailBytes = thumbnails.map(
      (patch) => decodeDataUrl(patchThumbnail(patch)).bytes.length,
    );
    const gaps = thumbnails.slice(1).map((patch, index) => patch.at - (thumbnails[index]?.at ?? 0));
    const alone = thumbnails.filter((patch) => !saves.includes(patch)).length;
    testInfo.annotations.push({
      type: "info",
      description: `${minutes} min of editing: ${patches.length} PATCH — ${saves.length} scene saves (budget ${sceneBudget}), ${thumbnails.length} thumbnails (budget ${thumbnailBudget}; ${thumbnails.length - alone} inside a scene save, ${alone} alone), largest thumbnail ${Math.max(0, ...thumbnailBytes)} bytes`,
    });
    expect(saves.length, "scene saves").toBeLessThanOrEqual(sceneBudget);
    expect(thumbnails.length, "thumbnail updates").toBeLessThanOrEqual(thumbnailBudget);
    expect(
      thumbnailBytes.filter((bytes) => bytes > THUMBNAIL_MAX_BYTES),
      "thumbnails over 25 KB",
    ).toEqual([]);
    // 120 s apply between captures; an upload trails its capture by at most the 30 s max wait (it
    // rides along with the next save), so uploads are at least 90 s apart.
    expect(
      gaps.filter((gap) => gap < THUMBNAIL_MIN_GAP_MS - MAX_WAIT_MS),
      "thumbnail uploads closer than 90 s",
    ).toEqual([]);
  });
});

/** The app's own requests that can run server code: pages and API calls (no static files). */
function recordServerRequests(page: Page, replace: Record<string, string>): string[] {
  const origin = new URL(RUNTIME.baseURL).origin;
  const seen: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith("/_next/")) return;
    if (request.resourceType() !== "document" && !url.pathname.startsWith("/api/")) return;
    let path = url.pathname;
    for (const [value, name] of Object.entries(replace)) path = path.replaceAll(value, name);
    seen.push(`${request.method()} ${path}`);
  });
  return seen;
}

const modelLibraryRequests = (requests: readonly string[]) =>
  requests.filter((request) => /\/api\/model/.test(request)).sort();

function modelStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (
      window as unknown as { __artikinModelImport?: { status(id: string): string | null } }
    ).__artikinModelImport;
    return hook ? hook.status(modelId) : null;
  }, id);
}

function staticStatus(page: Page, id: string): Promise<string | null> {
  return page.evaluate((modelId) => {
    const hook = (
      window as unknown as { __artikinModelImport?: { staticStatus(id: string): string | null } }
    ).__artikinModelImport;
    return hook ? hook.staticStatus(modelId) : null;
  }, id);
}

test.describe("Hosting cost — the model library (ADR-073)", () => {
  test.beforeEach(() => requireFeatures("editor", "cloudEditor", "modelImport", "modelCloud"));

  test("COST-07 opening the editor reads the account's models once, and only when a figure shows an imported model @p0", async ({
    page,
    browser,
    signedInPage,
    editor,
  }, testInfo) => {
    test.setTimeout(180_000);
    const { api } = signedInPage;
    const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1", height: 1.6 });
    const file = Buffer.from(bytes);
    const modelId = createHash("sha256").update(file).digest("hex");
    const unknownId = "5e".repeat(32);
    const sceneWith = (id: string) => {
      const scene = makeScene();
      const figure = scene.mannequins[0];
      if (!figure) throw new Error("scene without a figure");
      figure.model = { source: "local", id, name: fileName, format: "vrm" };
      return scene;
    };

    // The account keeps the model (uploaded through the API); this browser has never seen it.
    const siteUnlimited = {
      [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({
        limits: { siteBytes: 1e15, siteUploadsPerMonth: 1e9, siteDownloadBytesPerMonth: 1e15 },
      }),
    };
    const reserved = await expectJson<{
      upload: { method: string; url: string; headers: Record<string, string> };
    }>(
      await api.raw("POST", "/api/models", {
        data: { id: modelId, name: fileName, format: "vrm", size: file.length },
        headers: siteUnlimited,
      }),
      201,
    );
    const put = await api.raw(reserved.upload.method, reserved.upload.url, {
      data: file,
      headers: reserved.upload.headers,
    });
    expect(put.status(), "PUT").toBe(200);
    await expectJson(
      await api.raw("POST", `/api/models/${modelId}/complete`, {
        data: {},
        headers: siteUnlimited,
      }),
      200,
    );
    const plain = await api.create();
    const missing = await api.create({ scene: sceneWith(unknownId) });
    const kept = await api.create({ scene: sceneWith(modelId) });

    const requests = recordServerRequests(page, {
      [plain.id]: ":plain",
      [missing.id]: ":missing",
      [kept.id]: ":kept",
      [modelId]: ":model",
    });
    const during = async (action: () => Promise<void>) => {
      const from = requests.length;
      await action();
      await page.waitForTimeout(2_000);
      return requests.slice(from);
    };
    const opened = {
      plain: await during(() => editor.openWorkspace(plain.id)),
      missing: await during(async () => {
        await editor.openWorkspace(missing.id);
        await expect.poll(() => modelStatus(page, unknownId), { timeout: 30_000 }).toBe("missing");
      }),
      kept: await during(async () => {
        await editor.openWorkspace(kept.id);
        await expect.poll(() => modelStatus(page, modelId), { timeout: 60_000 }).toBe("ready");
      }),
      keptAgain: await during(async () => {
        await page.reload();
        await editor.waitForReady();
        await expect.poll(() => modelStatus(page, modelId), { timeout: 30_000 }).toBe("ready");
      }),
    };

    // A guest's draft with a model reference: no account, so no request at all.
    const guestContext = await browser.newContext({
      baseURL: RUNTIME.baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const guestNetwork = new NetworkGuard();
    await guestNetwork.attach(guestContext);
    let guest: string[];
    try {
      const guestPage = await guestContext.newPage();
      guest = recordServerRequests(guestPage, { [unknownId]: ":unknown" });
      await guestPage.goto("/robots.txt");
      await guestPage.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
        GUEST_DRAFT_KEY,
        JSON.stringify(sceneWith(unknownId)),
      ] as const);
      await new EditorPage(guestPage).openGuest();
      await expect
        .poll(() => modelStatus(guestPage, unknownId), { timeout: 30_000 })
        .toBe("missing");
      await guestPage.waitForTimeout(2_000);
    } finally {
      await guestContext.close();
    }
    expect(guestNetwork.blocked, "requests to hosts other than localhost (CMP-05)").toEqual([]);

    testInfo.annotations.push({
      type: "info",
      description: Object.entries({ ...opened, guest })
        .map(([name, list]) => `${name}: ${list.join(", ") || "none"}`)
        .join(" · "),
    });
    expect(modelLibraryRequests(opened.plain), "a scene without an imported model").toEqual([]);
    expect(
      modelLibraryRequests(opened.missing),
      "a model on no device and not in the account",
    ).toEqual(["GET /api/models"]);
    expect(
      modelLibraryRequests(opened.kept),
      "first visit on this device: the account's copy",
    ).toEqual(["GET /api/model-storage", "GET /api/models", "GET /api/models/:model/download"]);
    expect(
      modelLibraryRequests(opened.keptAgain),
      "next visit: the copy is on this device",
    ).toEqual(["GET /api/models"]);
    expect(
      guest.filter((request) => request.includes("/api/")),
      "guests",
    ).toEqual([]);
  });

  test("COST-08 static models add no request beyond the model library's: one list per page, shared with figure models @p0", async ({
    page,
    browser,
    signedInPage,
    editor,
  }, testInfo) => {
    requireFeatures("staticModels");
    test.setTimeout(180_000);
    const { api } = signedInPage;
    const statue = generateHumanoidFile({ flavor: "mixamo" }, { skeleton: false });
    const file = Buffer.from(statue.bytes);
    const keptId = createHash("sha256").update(file).digest("hex");
    const unknownProp = "6f".repeat(32);
    const unknownFigure = "5e".repeat(32);
    const sceneWith = ({
      props = [] as string[],
      figure,
    }: {
      props?: string[];
      figure?: string;
    }) => {
      const scene = makeScene();
      const first = scene.mannequins[0];
      if (figure && first)
        first.model = { source: "local", id: figure, name: "Figure model.vrm", format: "vrm" };
      return {
        ...scene,
        props: props.map((id, index) => ({
          id: `prop_cost${index + 1}`,
          name: `Statue ${index + 1}`,
          model: { source: "local" as const, id, name: statue.fileName, format: "glb" as const },
          size: [0.6, 1.7, 0.3] as [number, number, number],
          transform: {
            position: [1.2, 0, 0.6 + index] as [number, number, number],
            rotation: [0, 0, 0] as [number, number, number],
            scale: 1,
          },
          visible: true,
          locked: false,
        })),
      };
    };

    // The account keeps the static model's file; this browser has never seen it.
    const siteUnlimited = {
      [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({
        limits: { siteBytes: 1e15, siteUploadsPerMonth: 1e9, siteDownloadBytesPerMonth: 1e15 },
      }),
    };
    const reserved = await expectJson<{
      upload: { method: string; url: string; headers: Record<string, string> };
    }>(
      await api.raw("POST", "/api/models", {
        data: { id: keptId, name: statue.fileName, format: "glb", size: file.length },
        headers: siteUnlimited,
      }),
      201,
    );
    const put = await api.raw(reserved.upload.method, reserved.upload.url, {
      data: file,
      headers: reserved.upload.headers,
    });
    expect(put.status(), "PUT").toBe(200);
    await expectJson(
      await api.raw("POST", `/api/models/${keptId}/complete`, { data: {}, headers: siteUnlimited }),
      200,
    );
    const missing = await api.create({ scene: sceneWith({ props: [unknownProp] }) });
    const kept = await api.create({ scene: sceneWith({ props: [keptId] }) });
    const both = await api.create({
      scene: sceneWith({ props: [unknownProp], figure: unknownFigure }),
    });

    const requests = recordServerRequests(page, {
      [missing.id]: ":missing",
      [kept.id]: ":kept",
      [both.id]: ":both",
      [keptId]: ":model",
    });
    const during = async (action: () => Promise<void>) => {
      const from = requests.length;
      await action();
      await page.waitForTimeout(2_000);
      return requests.slice(from);
    };
    const opened = {
      missing: await during(async () => {
        await editor.openWorkspace(missing.id);
        await expect
          .poll(() => staticStatus(page, unknownProp), { timeout: 30_000 })
          .toBe("missing");
      }),
      kept: await during(async () => {
        await editor.openWorkspace(kept.id);
        await expect.poll(() => staticStatus(page, keptId), { timeout: 60_000 }).toBe("ready");
      }),
      keptAgain: await during(async () => {
        await page.reload();
        await editor.waitForReady();
        await expect.poll(() => staticStatus(page, keptId), { timeout: 30_000 }).toBe("ready");
      }),
      figureAndStatic: await during(async () => {
        await editor.openWorkspace(both.id);
        await expect
          .poll(() => staticStatus(page, unknownProp), { timeout: 30_000 })
          .toBe("missing");
        await expect
          .poll(() => modelStatus(page, unknownFigure), { timeout: 30_000 })
          .toBe("missing");
      }),
    };

    // A guest's draft with a static model: no request at all.
    const guestContext = await browser.newContext({
      baseURL: RUNTIME.baseURL,
      viewport: { width: 1280, height: 800 },
    });
    const guestNetwork = new NetworkGuard();
    await guestNetwork.attach(guestContext);
    let guest: string[];
    try {
      const guestPage = await guestContext.newPage();
      guest = recordServerRequests(guestPage, { [unknownProp]: ":unknown" });
      await guestPage.goto("/robots.txt");
      await guestPage.evaluate(([key, value]) => window.localStorage.setItem(key, value), [
        GUEST_DRAFT_KEY,
        JSON.stringify(sceneWith({ props: [unknownProp] })),
      ] as const);
      await new EditorPage(guestPage).openGuest();
      await expect
        .poll(() => staticStatus(guestPage, unknownProp), { timeout: 30_000 })
        .toBe("missing");
      await guestPage.waitForTimeout(2_000);
    } finally {
      await guestContext.close();
    }
    expect(guestNetwork.blocked, "requests to hosts other than localhost (CMP-05)").toEqual([]);

    testInfo.annotations.push({
      type: "info",
      description: Object.entries({ ...opened, guest })
        .map(([name, list]) => `${name}: ${list.join(", ") || "none"}`)
        .join(" · "),
    });
    expect(
      modelLibraryRequests(opened.missing),
      "a static model on no device and not in the account",
    ).toEqual(["GET /api/models"]);
    expect(
      modelLibraryRequests(opened.kept),
      "first visit on this device: the account's copy",
    ).toEqual(["GET /api/model-storage", "GET /api/models", "GET /api/models/:model/download"]);
    expect(
      modelLibraryRequests(opened.keptAgain),
      "next visit: the copy is on this device",
    ).toEqual(["GET /api/models"]);
    expect(
      modelLibraryRequests(opened.figureAndStatic),
      "a figure model and a static model: one list",
    ).toEqual(["GET /api/models"]);
    expect(
      guest.filter((request) => request.includes("/api/")),
      "guests",
    ).toEqual([]);
  });
});
