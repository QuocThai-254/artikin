import { SCENE_VERSION, type SceneDocument } from "@/lib/scene";

import { expectApiError, expectJson } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import {
  PERSON_HEIGHT,
  RESIZE_IDS,
  RESIZE_MODEL,
  RESIZE_MODEL_HEIGHT,
  RESIZE_MODEL_TALL,
  RESIZE_SCENES,
  RESIZE_STATUE,
  modelFigure,
  staticModel,
} from "../fixtures/resize-scenes";
import { makeScene } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import type { EditorPage } from "../helpers/editor";
import {
  figureSize,
  importInDialog,
  modelStatus,
  openGuestScene,
  reimportFigureModel,
  reimportStaticModel,
  staticStatus,
} from "../helpers/resize";

/**
 * Resizing imported models — S6's QA cases (ADR-075, TEST_PLAN §4.29): the fixture scenes of the
 * owner's titan case, the Height field's edges (clamping, the figure's own lock, Duplicate,
 * Replace, Use mannequin), My presets, and static models up to 60 m. S8's RSZ-01…03 cover the
 * height itself, its saving and the v2 guard for resized models. Only humanoids generated in code
 * are used; every request stays on localhost.
 */

const OLDER_VERSION_MESSAGE = (what: string) =>
  `This workspace now has ${what}, which this page can't show. Reload the page to keep editing; your latest changes in this tab weren't saved.`;

type Figure = SceneDocument["mannequins"][number];

async function figureById(editor: EditorPage, id: string): Promise<Figure> {
  const found = (await editor.getDocument()).mannequins.find((entry) => entry.id === id);
  expect(found, id).toBeDefined();
  return found as Figure;
}

/** Largest side of a static model in the scene, in meters. */
const shownSize = (prop: SceneDocument["props"][number] | undefined) =>
  prop ? Math.max(...prop.size) * prop.transform.scale : Number.NaN;

test.describe("Resize an imported model — QA (ADR-075)", () => {
  test.beforeEach(() => requireFeatures("editor", "modelImport", "modelResize"));

  test("RSZ-10 the fixture scenes (a)–(e) are kept as written, and open at their sizes with and without the model's file @p1", async ({
    page,
    editor,
    signedInApi,
  }, testInfo) => {
    test.setTimeout(240_000);
    // The API keeps each fixture as written: scene v3, model heights, a 60 m static model,
    // positions out to ±200 m and the camera out to ±1000 m (scene (e): about 900 m away).
    for (const [name, make] of Object.entries(RESIZE_SCENES)) {
      const scene = make();
      const { id } = await signedInApi.api.create({ name: `Fixture ${name}`, scene });
      const stored = (await signedInApi.api.get(id)).scene;
      expect(stored.version, name).toBe(SCENE_VERSION);
      const figures = (doc: { mannequins: Figure[] } | typeof scene) =>
        doc.mannequins.map((m) => ({
          id: m.id,
          model: m.model,
          modelHeight: m.modelHeight,
          position: m.transform.position,
        }));
      expect(figures(stored), name).toEqual(figures(scene));
      expect(
        stored.props.map((p) => [p.id, p.size, p.transform]),
        name,
      ).toEqual((scene.props ?? []).map((p) => [p.id, p.size, p.transform]));
      expect(
        stored.lights.map((l) => l.position),
        name,
      ).toEqual(scene.lights.map((l) => l.position));
      expect(stored.camera, name).toEqual(scene.camera);
      await signedInApi.api.remove(id);
    }

    // Scene (a) on a device without the file: the mannequin standing in for the model is 60 m tall
    // and stands on the floor (its hips match the model's: 8419ae1), so Drop to floor moves it by at
    // most 0.2 % of its height.
    const alone = RESIZE_SCENES.titan();
    await openGuestScene(editor, alone);
    await expect.poll(() => modelStatus(page, RESIZE_MODEL.id)).toBe("missing");
    const standIn = await figureSize(page, RESIZE_IDS.model);
    expect(standIn).toMatchObject({ modelHeight: 60, height: 60 });
    expect(standIn.factor).toBeCloseTo(60 / standIn.baseHeight, 6);
    const aloneY = alone.mannequins[0]?.transform.position[1] ?? Number.NaN;
    await editor.selectInOutliner(RESIZE_IDS.model);
    await page.getByTestId("figure-drop-to-floor").click();
    await editor.waitForIdle();
    const groundedStandIn = (await figureById(editor, RESIZE_IDS.model)).transform.position[1];
    testInfo.annotations.push({
      type: "info",
      description: `60 m stand-in mannequin without the file: Drop to floor moves it by ${(groundedStandIn - aloneY).toFixed(3)} m (hips ${aloneY} → ${groundedStandIn})`,
    });
    expect(
      Math.abs(groundedStandIn - aloneY),
      "the stand-in's feet on the floor",
    ).toBeLessThanOrEqual(60 * 0.002);

    // Scene (b): the 1.7 m mannequin next to it; then, with the file, the model itself at 60 m,
    // standing where the fixture put it (Drop to floor moves neither by more than 1 mm per meter).
    const scene = RESIZE_SCENES.titanAndPerson();
    await openGuestScene(editor, scene);
    await expect.poll(() => modelStatus(page, RESIZE_MODEL.id)).toBe("missing");
    const person = await figureSize(page, RESIZE_IDS.person);
    expect(person).toMatchObject({ modelHeight: null, factor: 1 });
    expect(person.height).toBeCloseTo(PERSON_HEIGHT, 3);
    const seededY = scene.mannequins[0]?.transform.position[1] ?? Number.NaN;
    await reimportFigureModel(editor, RESIZE_IDS.model, RESIZE_MODEL);
    const titan = await figureSize(page, RESIZE_IDS.model);
    expect(titan).toMatchObject({ modelHeight: 60, height: 60 });
    expect(titan.baseHeight).toBeCloseTo(RESIZE_MODEL_HEIGHT, 3);
    expect(titan.factor).toBeCloseTo(60 / RESIZE_MODEL_HEIGHT, 6);
    expect((await figureById(editor, RESIZE_IDS.model)).transform.position[1]).toBe(seededY);
    for (const [id, height] of [
      [RESIZE_IDS.model, 60],
      [RESIZE_IDS.person, PERSON_HEIGHT],
    ] as const) {
      const before = (await figureById(editor, id)).transform.position[1];
      await editor.selectInOutliner(id);
      await page.getByTestId("figure-drop-to-floor").click();
      await editor.waitForIdle();
      const after = (await figureById(editor, id)).transform.position[1];
      expect(Math.abs(after - before), `${id} stands on the floor`).toBeLessThanOrEqual(
        height * 0.001,
      );
    }

    // Scene (d): the static model's box, then the statue itself, its largest side 60 m.
    await openGuestScene(editor, RESIZE_SCENES.staticTitan());
    await expect.poll(() => staticStatus(page, RESIZE_STATUE.id)).toBe("missing");
    await expect(page.getByTestId("static-model-placeholder")).toHaveCount(1);
    const box = (await editor.getDocument()).props[0];
    expect(shownSize(box)).toBeCloseTo(60, 3);
    await reimportStaticModel(editor, RESIZE_IDS.statue, RESIZE_STATUE);
    const statue = (await editor.getDocument()).props[0];
    expect(
      statue?.size.map((side) => Math.round(side * 1e3) / 1e3),
      "the measured box",
    ).toEqual(box?.size.map((side) => Math.round(side * 1e3) / 1e3));
    expect(shownSize(statue)).toBeCloseTo(60, 2);
    await expect(page.getByTestId("static-model-placeholder")).toHaveCount(0);
  });

  test("RSZ-11 the Height field clamps to 0.3–60 m; the figure's own lock holds it; Duplicate and Replace keep it; Use mannequin clears it in one undo step @p1", async ({
    page,
    editor,
  }) => {
    test.setTimeout(150_000);
    await openGuestScene(editor, { ...makeScene(), mannequins: [modelFigure(1, 6, [0, 0])] });
    await reimportFigureModel(editor, "fig_1", RESIZE_MODEL);
    const heightOf = async (id = "fig_1") => (await figureById(editor, id)).modelHeight;
    const slider = page.getByRole("slider", { name: /Height/ });

    for (const [typed, kept, shown] of [
      [100, 60, "60.00 m"],
      [0.1, 0.3, "0.30 m"],
      [6, 6, "6.00 m"],
    ] as const) {
      await editor.setNumber("figure-model-height-input", typed);
      await expect.poll(() => heightOf(), { message: `typed ${typed}` }).toBe(kept);
      await expect(slider).toHaveAttribute("aria-valuetext", shown);
    }

    // The figure's own lock holds the height, like the pose lock (RSZ-01).
    const lock = editor.outlinerItem("fig_1").getByTestId("outliner-item-lock");
    await lock.click();
    await expect.poll(async () => (await figureById(editor, "fig_1")).locked).toBe(true);
    await editor.selectInOutliner("fig_1");
    await expect(page.getByTestId("figure-model-height-input")).toBeDisabled();
    await expect(page.getByTestId("figure-model-height-reset")).toBeDisabled();
    await expect(slider).toHaveAttribute("data-disabled", "");
    await lock.click();
    await expect.poll(async () => (await figureById(editor, "fig_1")).locked).toBe(false);

    // Duplicate copies the model and its height.
    await editor.selectInOutliner("fig_1");
    await editor.shortcut("ControlOrMeta+d");
    await expect.poll(async () => (await editor.getDocument()).mannequins.length).toBe(2);
    const copy = (await editor.getDocument()).mannequins[1];
    expect(copy).toMatchObject({ model: RESIZE_MODEL.ref, modelHeight: 6 });
    expect((await figureSize(page, copy?.id ?? "")).height).toBe(6);

    // Replace keeps the height: the other file (1.8 m) is shown 6 m tall.
    await editor.selectInOutliner("fig_1");
    await page.getByTestId("figure-model-replace").click();
    await importInDialog(page, RESIZE_MODEL_TALL);
    await expect
      .poll(async () => (await figureById(editor, "fig_1")).model?.id)
      .toBe(RESIZE_MODEL_TALL.id);
    await expect.poll(() => modelStatus(page, RESIZE_MODEL_TALL.id)).toBe("ready");
    expect(await heightOf()).toBe(6);
    const replaced = await figureSize(page, "fig_1");
    expect(replaced.height).toBe(6);
    expect(replaced.baseHeight).toBeCloseTo(1.8, 1);
    expect(replaced.factor).toBeCloseTo(6 / replaced.baseHeight, 6);

    // Use mannequin clears the height with the model, in one undo step, and the mannequin stands on
    // the floor at its own size; undoing brings the model and its height back.
    const past = (await editor.getHistory()).past;
    await editor.selectInOutliner("fig_1");
    await page.getByTestId("figure-model-use-mannequin").click();
    await expect.poll(async () => (await figureById(editor, "fig_1")).model).toBeUndefined();
    expect((await editor.getHistory()).past, "one undo step").toBe(past + 1);
    expect(await heightOf()).toBeUndefined();
    await expect(page.getByTestId("figure-model-height")).toHaveCount(0);
    const mannequin = await figureSize(page, "fig_1");
    expect(mannequin).toMatchObject({ modelHeight: null, factor: 1 });
    expect(mannequin.height).toBeGreaterThanOrEqual(0.8);
    expect(mannequin.height).toBeLessThanOrEqual(2.2);
    const y = (await figureById(editor, "fig_1")).transform.position[1];
    await page.getByTestId("figure-drop-to-floor").click();
    await editor.waitForIdle();
    expect(
      Math.abs((await figureById(editor, "fig_1")).transform.position[1] - y),
      "on the floor",
    ).toBeLessThanOrEqual(0.002);
    while ((await editor.getHistory()).past > past) await editor.shortcut("ControlOrMeta+z");
    await expect
      .poll(async () => (await figureById(editor, "fig_1")).model?.id)
      .toBe(RESIZE_MODEL_TALL.id);
    expect(await heightOf()).toBe(6);
  });

  test("RSZ-12 a preset saved from a resized model keeps the file's build, not its height @p1", async ({
    page,
    editor,
    signedInPage,
  }) => {
    requireFeatures("presets", "myPresets");
    await openGuestScene(editor, { ...makeScene(), mannequins: [modelFigure(1, 6, [0, 0])] });
    await reimportFigureModel(editor, "fig_1", RESIZE_MODEL);
    await editor.selectInOutliner("fig_1");
    await page.getByTestId("figure-save-preset").click();
    const dialog = page.getByTestId("my-preset-save-dialog");
    await dialog.getByTestId("my-preset-name-input").fill("Titan build");
    await dialog.getByTestId("my-preset-save-submit").click();
    await expect(dialog).toBeHidden();

    const { presets } = await expectJson<{
      presets: { id: string; name: string; data: Record<string, unknown> }[];
    }>(await signedInPage.api.raw("GET", "/api/presets"), 200);
    const saved = presets.find((preset) => preset.name === "Titan build");
    expect(saved, "the saved preset").toBeDefined();
    expect(JSON.stringify(saved?.data), "no model and no model height").not.toMatch(
      /modelHeight|"model"/,
    );
    const data = saved?.data as {
      body: { proportions: { height: number } };
      pose?: { grounded: boolean };
    };
    expect(data.body.proportions.height, "the file's own height").toBeCloseTo(
      RESIZE_MODEL_HEIGHT,
      2,
    );
    expect(data.pose?.grounded, "standing on the floor at 6 m").toBe(true);

    // Added from the preset: a mannequin of the file's build at its own height.
    const count = (await editor.getDocument()).mannequins.length;
    await page.getByTestId("toolbar-add-figure").click();
    await page
      .getByTestId("add-figure-my-presets")
      .getByTestId(`add-figure-my-preset-${saved?.id}`)
      .click();
    await expect(page.getByTestId("add-figure-dialog")).toBeHidden();
    await expect.poll(async () => (await editor.getDocument()).mannequins.length).toBe(count + 1);
    const added = (await editor.getDocument()).mannequins.at(-1);
    expect(added?.model).toBeUndefined();
    expect(added?.modelHeight).toBeUndefined();
    expect((await figureSize(page, added?.id ?? "")).height).toBeCloseTo(RESIZE_MODEL_HEIGHT, 2);
  });

  test("RSZ-13 static models reach 60 m; a page still running scene v2 can't save over one above 50 m @p1", async ({
    editor,
    signedInApi,
  }) => {
    requireFeatures("staticModels", "workspaceApi");
    // The panel's Height field: the largest side reaches 60 m and is clamped there.
    await openGuestScene(editor, { ...makeScene(), props: [staticModel(1, 40, [2, 0])] });
    await reimportStaticModel(editor, "prop_1", RESIZE_STATUE);
    const shown = async () => shownSize((await editor.getDocument()).props[0]);
    await editor.selectInOutliner("prop_1");
    await editor.setNumber("prop-size-input", 60);
    await expect.poll(shown).toBeCloseTo(60, 1);
    await editor.setNumber("prop-size-input", 80);
    await expect.poll(shown, { message: "clamped to 60 m" }).toBeCloseTo(60, 1);

    // The API: a v2 save over a static model above 50 m is refused, with and without the base
    // time, and the stored scene is unchanged.
    const older = { ...makeScene(), version: 2 };
    const big = await signedInApi.api.create({
      scene: { ...makeScene(), props: [staticModel(1, 55, [0, 0])] },
    });
    for (const body of [{ scene: older }, { scene: older, baseUpdatedAt: big.updatedAt }]) {
      const refused = await expectApiError(
        await signedInApi.api.raw("PATCH", `/api/workspaces/${big.id}`, { data: body }),
        400,
        "VALIDATION_ERROR",
      );
      expect(refused.error.message).toBe(OLDER_VERSION_MESSAGE("static models larger than 50 m"));
    }
    const kept = await signedInApi.api.get(big.id);
    expect(kept.updatedAt).toBe(big.updatedAt);
    expect(shownSize(kept.scene.props[0])).toBeCloseTo(55, 3);

    // Both v3 features at once: the message names both.
    const both = await signedInApi.api.create({
      scene: {
        ...makeScene(),
        mannequins: [modelFigure(1, 12, [0, 0])],
        props: [staticModel(1, 55, [3, 0])],
      },
    });
    const refusedBoth = await expectApiError(
      await signedInApi.api.raw("PATCH", `/api/workspaces/${both.id}`, { data: { scene: older } }),
      400,
      "VALIDATION_ERROR",
    );
    expect(refusedBoth.error.message).toBe(
      OLDER_VERSION_MESSAGE("resized imported models and static models larger than 50 m"),
    );

    // Up to 50 m a v2 page can hold the static model, so its save goes through (stored as v3).
    const fits = await signedInApi.api.create({
      scene: { ...makeScene(), props: [staticModel(1, 50, [0, 0])] },
    });
    await signedInApi.api.update(fits.id, {
      scene: { ...older, props: [staticModel(1, 50, [1, 0])] },
      baseUpdatedAt: fits.updatedAt,
    });
    const updated = await signedInApi.api.get(fits.id);
    expect(updated.scene.version).toBe(SCENE_VERSION);
    expect(updated.scene.props[0]?.transform.position[0]).toBe(1);
  });

  test("RSZ-14 the figure's scale handle: Shift makes fine steps, Ctrl or Cmd rounds the size, and only model figures have it @p1", async ({
    page,
    editor,
  }) => {
    test.setTimeout(150_000);
    await openGuestScene(editor, { ...makeScene(), mannequins: [modelFigure(1, 2, [0, 0])] });
    await reimportFigureModel(editor, "fig_1", RESIZE_MODEL);
    const height = async () => (await figureById(editor, "fig_1")).modelHeight ?? Number.NaN;
    // The same framing before every drag (F), so the same pixels mean the same change.
    const dragUp = async (pixels: number, modifier?: "Shift" | "ControlOrMeta") => {
      await editor.shortcut("m");
      await editor.selectInOutliner("fig_1");
      await editor.shortcut("f");
      await editor.waitForIdle();
      const from = await editor.project({ kind: "scaleHandle" });
      if (modifier) await page.keyboard.down(modifier);
      await editor.drag(from, { x: from.x, y: from.y - pixels }, { steps: 10 });
      if (modifier) await page.keyboard.up(modifier);
      await editor.waitForIdle();
    };
    const undoTo = async (value: number) => {
      await editor.shortcut("ControlOrMeta+z");
      await expect.poll(height).toBe(value);
    };

    const start = await height();
    await dragUp(60);
    const plain = await height();
    expect(plain, "a plain drag").toBeGreaterThan(start * 1.05);
    await undoTo(start);

    await dragUp(60, "Shift");
    const fine = await height();
    const rate = Math.log(fine / start) / Math.log(plain / start);
    expect(rate, "Shift: a quarter of the rate").toBeGreaterThan(0.15);
    expect(rate).toBeLessThan(0.35);
    await undoTo(start);

    await dragUp(60, "ControlOrMeta");
    const round = await height();
    expect(round, "Ctrl/Cmd: two significant digits").toBe(Number(round.toPrecision(2)));
    expect(round).toBeGreaterThan(start);
    await undoTo(start);

    // Back to the mannequin: no handle (it resizes imported models only).
    await editor.selectInOutliner("fig_1");
    await page.getByTestId("figure-model-use-mannequin").click();
    await expect.poll(async () => (await figureById(editor, "fig_1")).model).toBeUndefined();
    await editor.shortcut("m");
    await editor.waitForIdle();
    expect(
      await page.evaluate(() =>
        (
          window as unknown as { __artikin: { project(t: { kind: string }): unknown } }
        ).__artikin.project({ kind: "scaleHandle" }),
      ),
      "no handle on the mannequin",
    ).toBeNull();
  });
});
