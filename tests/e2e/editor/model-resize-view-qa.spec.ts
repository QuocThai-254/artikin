import type { HumanBoneName } from "@/lib/mannequin/bones";

import { requireFeatures } from "../fixtures/features";
import {
  PERSON_HEIGHT,
  RESIZE_IDS,
  RESIZE_MODEL,
  RESIZE_SCENES,
  RESIZE_STATUE,
  cameraAt,
  keyLight,
  modelFigure,
  personFigure,
} from "../fixtures/resize-scenes";
import { makeLight, makeScene, type SceneInput } from "../fixtures/scenes";
import { expect, test } from "../fixtures/test";
import type { ProjectTarget } from "../helpers/artikin";
import { cameraGeometry, expectWithinRom, type Vec3 } from "../helpers/doc";
import type { EditorPage } from "../helpers/editor";
import { comparePixels, imageStats } from "../helpers/pixels";
import {
  figureSize,
  openGuestScene,
  reimportFigureModel,
  reimportStaticModel,
} from "../helpers/resize";
import {
  type SilhouetteMetrics,
  insideCanvas,
  regionAt,
  setCastShadow,
  setFloor,
  setItemVisible,
  silhouetteMetrics,
  textureMetrics,
  uncovered,
} from "../helpers/scale-view";

/**
 * Resizing imported models — what the view does at both ends of the size range (ADR-075, ARCHITECTURE
 * §9.14, TEST_PLAN §4.29): the owner poses 60 m models and puts 1.7 m people next to them, so clip
 * planes, framing, the floor grid, shadows, gizmo rings, IK handles and bulbs must work for both in
 * one scene, and for 0.3 m models next to a person, and for a 60 m static model. Generated humanoids
 * only; localhost only.
 */

const MODEL = RESIZE_IDS.model;
const PERSON = RESIZE_IDS.person;
const LIGHT = RESIZE_IDS.light;
const STATUE = RESIZE_IDS.statue;

type Camera = SceneInput["camera"];

/** The 60 m model away from the origin; the person at the origin, on two grid lines at any scale. */
function titanBesidePerson(
  camera: Camera = cameraAt([0, 0.9, 0], [0.45, 0.25, 0.86], 4),
): SceneInput {
  return {
    ...makeScene(),
    mannequins: [modelFigure(1, 60, [-20, -15]), personFigure(2, [0, 0])],
    lights: [keyLight(60)],
    camera,
  };
}

/** The person alone at the origin with a person-sized key bulb: the reference for the same view. */
function personAlone(camera: Camera = cameraAt([0, 0.9, 0], [0.45, 0.25, 0.86], 4)): SceneInput {
  return {
    ...makeScene(),
    mannequins: [personFigure(2, [0, 0])],
    lights: [keyLight(PERSON_HEIGHT)],
    camera,
  };
}

/** Scene (c) with a second 0.3 m model out of view: hiding the first one keeps the scene's scale. */
function tinyPair(): SceneInput {
  const scene = RESIZE_SCENES.tinyAndPerson();
  return { ...scene, mannequins: [...scene.mannequins, modelFigure(3, 0.3, [-3, -3])] };
}

/** From 2.5 m behind the person towards the 60 m model's feet (35 mm): the person in the foreground. */
const FOREGROUND_CAMERA: Camera = {
  position: [2, 0.6, 1.5],
  target: [-20, 0.5, -15],
  focalLength: 35,
  projection: "perspective",
};

/**
 * Scene (b): the key bulb about 100 m above the person throws its 1.4 m shadow towards −x/−z; this
 * camera looks across that shadow from the person's side, 5 m from the middle of person and shadow.
 */
const SIDE_CAMERA: Camera = cameraAt([8.76, 0.8, 6.75], [-0.704, 0.22, 0.675], 5);

/** The person of scene (b) alone, lit from the same direction by a bulb 5 m away (a crisp shadow). */
function personAloneSide(): SceneInput {
  const [x, , z] = [9, 0, 7];
  const direction: Vec3 = [43.9 / 100.3, 77.6 / 100.3, 45.9 / 100.3];
  const position: Vec3 = [x + 5 * direction[0], 5 * direction[1], z + 5 * direction[2]];
  return {
    ...makeScene(),
    mannequins: [personFigure(2, [x, z])],
    lights: [makeLight(1, { position: position.map((v) => Math.round(v * 1e3) / 1e3) as Vec3 })],
    camera: SIDE_CAMERA,
  };
}

const lightOf = async (editor: EditorPage) =>
  (await editor.getDocument()).lights.find((light) => light.id === LIGHT);

/** World position of a figure's joint, as the editor draws it. */
async function jointAt(editor: EditorPage, figure: string, bone: HumanBoneName): Promise<Vec3> {
  const joint = (await figureSize(editor.page, figure)).joints[bone];
  expect(joint, `${figure}.${bone}`).toBeDefined();
  return joint as Vec3;
}

/**
 * The whole figure is in the view: head, hands and toes, and the floor in front of its feet, at
 * least 3 % inside every canvas edge; its head-to-toes span at least `minShare` of the canvas.
 */
async function expectWhole(
  editor: EditorPage,
  figure: string,
  label: string,
  minShare: number,
): Promise<void> {
  const size = await figureSize(editor.page, figure);
  const box = await editor.canvasBox();
  const toes = await jointAt(editor, figure, "leftToes");
  const points: Array<[string, Vec3]> = [
    ["head", await jointAt(editor, figure, "head")],
    ["left hand", await jointAt(editor, figure, "leftHand")],
    ["right hand", await jointAt(editor, figure, "rightHand")],
    ["left toes", toes],
    ["right toes", await jointAt(editor, figure, "rightToes")],
    ["floor in front", [toes[0], 0, toes[2] + 0.08 * size.height]],
  ];
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const [name, position] of points) {
    const spot = await insideCanvas(editor, { kind: "world", position });
    expect(spot.inside, `${label}: ${name} at ${spot.where}`).toBe(true);
    const point = await editor.projectAnywhere({ kind: "world", position });
    if (name === "head") top = point.y;
    if (name.endsWith("toes")) bottom = Math.max(bottom, point.y);
  }
  expect(
    (bottom - top) / box.height,
    `${label}: head-to-toes share of the canvas height`,
  ).toBeGreaterThan(minShare);
}

/** Pixels around a screen point change when the figure is hidden: it is drawn there (not clipped). Only for figures whose hiding keeps the scene's scale. */
async function expectDrawnAt(
  editor: EditorPage,
  figure: string,
  target: ProjectTarget,
  label: string,
  { size = 40, minShare = 0.5 }: { size?: number; minShare?: number } = {},
): Promise<void> {
  const point = await editor.projectAnywhere(target);
  const region = await regionAt(editor, point, size);
  const shown = await editor.screenshotCanvas();
  await setItemVisible(editor, figure, false);
  const hidden = await editor.screenshotCanvas();
  await setItemVisible(editor, figure, true);
  const change = await comparePixels(editor.page, shown, hidden, { region });
  expect(
    change.changedRatio,
    `${label}: share of the ${size} px square that the figure draws`,
  ).toBeGreaterThan(minShare);
}

/** A joint between the near and far planes whose ray meets its own figure first (`project`, `visible`). */
async function expectJointShown(
  editor: EditorPage,
  figure: string,
  bone: HumanBoneName,
  label: string,
): Promise<void> {
  const spot = await insideCanvas(editor, { kind: "joint", mannequinId: figure, bone }, 0);
  expect(spot.inside && spot.visible, `${label}: ${bone} at ${spot.where}`).toBe(true);
}

/** Drags the flex ring of the selected joint one way, or the other way when that end is reached. */
async function turnRing(
  editor: EditorPage,
  figure: string,
  bone: HumanBoneName,
  label: string,
): Promise<void> {
  const before = (await editor.boneValue(figure, bone))[0];
  for (const sign of [1, -1]) {
    const ring = await editor.project({ kind: "gizmoRing", dof: "flex" });
    const past = (await editor.getHistory()).past;
    await editor.drag(ring, { x: ring.x + sign * 120, y: ring.y + sign * 120 }, { steps: 12 });
    await editor.waitForIdle();
    if ((await editor.boneValue(figure, bone))[0] !== before) {
      expect((await editor.getHistory()).past, `${label}: one undo step for the ring`).toBe(
        past + 1,
      );
      return;
    }
  }
  throw new Error(`${label}: neither drag of the ring turned ${bone}`);
}

/** Selects a figure in the outliner, frames it (or one of its joints) with F, then clears the selection. */
async function frame(editor: EditorPage, figure: string, bone?: HumanBoneName): Promise<void> {
  await editor.shortcut("Escape");
  await editor.selectInOutliner(figure);
  if (bone) await editor.pickBone(bone);
  await editor.shortcut("f");
  await editor.waitForIdle();
  await editor.shortcut("Escape");
  await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
  await editor.waitForIdle();
}

const summary = (m: SilhouetteMetrics) =>
  `silhouette ${m.silhouette} px, band ${m.bottomBand} px, changed inside ${m.changedInside} (above the band ${m.changedAbove}, e.g. ${JSON.stringify(m.changedSamples.slice(0, 4))}), darkened outside ${m.darkenedOutside}, contact gap ${m.contactGap} px, shadow depth at the feet ${m.contactDepth} luma (within 120 px ${m.shadowDepth}), contact ${JSON.stringify(m.contactBox)}`;

test.describe("Resize an imported model — the view at both ends of the size range (ADR-075)", () => {
  test.beforeEach(() => requireFeatures("editor", "modelImport", "modelResize", "sceneScale"));

  test("RSZ-15 next to the 60 m model, the person's hand stays drawn up close and the 60 m model framed from afar; the orbit reaches both @p0", async ({
    editor,
  }, testInfo) => {
    test.setTimeout(240_000);
    await openGuestScene(editor, RESIZE_SCENES.titanAndPerson());
    await reimportFigureModel(editor, MODEL, RESIZE_MODEL);

    // Up close: the person's hand framed, then the wheel in to the closest distance.
    await editor.shortcut("Escape");
    await editor.selectInOutliner(PERSON);
    await editor.pickBone("leftHand");
    await editor.shortcut("f");
    await editor.waitForIdle();
    await editor.wheel(-100, 60);
    await editor.waitForIdle();
    const hand: ProjectTarget = { kind: "joint", mannequinId: PERSON, bone: "leftHand" };
    expect(
      (await insideCanvas(editor, hand)).visible,
      "the hand's joint in front of the near plane",
    ).toBe(true);
    for (const bone of ["leftIndexDistal", "leftThumbDistal"] as const) {
      // Fingertips may be outside the close-up; any in it must not be clipped.
      const spot = await insideCanvas(editor, { kind: "joint", mannequinId: PERSON, bone }, 0);
      if (spot.inside) expect(spot.visible, `${bone} at ${spot.where} drawn`).toBe(true);
    }
    await expectDrawnAt(editor, PERSON, hand, "the person's hand up close");
    const close = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({
      type: "closest distance to the person's hand (m)",
      description: close.toFixed(3),
    });
    expect(close, "closest orbit distance (m): the person's own").toBeGreaterThanOrEqual(
      0.3 - 0.01,
    );
    expect(close).toBeLessThan(0.36);
    await testInfo.attach("RSZ-15-hand.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });

    // From afar: the 60 m model framed whole with the person at its feet, then the wheel out. (Hiding
    // the 60 m model would change the scene's scale, so its joints are checked against the planes.)
    await frame(editor, MODEL);
    await expectWhole(editor, MODEL, "F on the 60 m model", 0.3);
    for (const bone of ["head", "chest", "leftToes"] as const)
      await expectJointShown(editor, MODEL, bone, "F on the 60 m model");
    // The person, about 12 px tall at this distance: its joints and a few pixels of it.
    await expectJointShown(editor, PERSON, "head", "the person beside it");
    await expectDrawnAt(
      editor,
      PERSON,
      { kind: "joint", mannequinId: PERSON, bone: "hips" },
      "the person beside it",
      { size: 12, minShare: 0.1 },
    );
    await editor.wheel(100, 140);
    await editor.waitForIdle();
    const far = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({ type: "farthest orbit distance (m)", description: far.toFixed(1) });
    expect(far, "farthest orbit distance (m): beyond the person scene's 30 m").toBeGreaterThan(300);
    expect(far, "and within the camera's reach (scene bounds)").toBeLessThanOrEqual(800 + 0.5);
    for (const bone of ["head", "chest", "leftToes"] as const)
      await expectJointShown(editor, MODEL, bone, "zoomed out");
    await testInfo.attach("RSZ-15-far.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });
  });

  test("RSZ-16 the 0.3 m model's hand stays drawn up close next to a person, and scene (e) shows the 60 m model from about 800 m @p1", async ({
    editor,
  }, testInfo) => {
    test.setTimeout(240_000);
    // A second 0.3 m model out of view: hiding the first one keeps the scene's scale (and the camera).
    await openGuestScene(editor, tinyPair());
    await reimportFigureModel(editor, MODEL, RESIZE_MODEL);
    expect((await figureSize(editor.page, MODEL)).height).toBeCloseTo(0.3, 3);

    await editor.shortcut("Escape");
    await editor.selectInOutliner(MODEL);
    await editor.pickBone("leftHand");
    await editor.shortcut("f");
    await editor.waitForIdle();
    await editor.wheel(-100, 60);
    await editor.waitForIdle();
    const hand: ProjectTarget = { kind: "joint", mannequinId: MODEL, bone: "leftHand" };
    expect(
      (await insideCanvas(editor, hand)).visible,
      "the 0.3 m model's hand in front of the near plane",
    ).toBe(true);
    await expectDrawnAt(editor, MODEL, hand, "the 0.3 m model's hand up close");
    const close = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({
      type: "closest distance to the 0.3 m model's hand (m)",
      description: close.toFixed(4),
    });
    expect(close, "closest orbit distance (m): scaled down with the model").toBeLessThan(0.2);
    expect(close).toBeGreaterThan(0.05);
    await testInfo.attach("RSZ-16-tiny-hand.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });

    await frame(editor, PERSON);
    await expectWhole(editor, PERSON, "F on the person", 0.4);
    await expectWhole(editor, MODEL, "the 0.3 m model beside it", 0.02);

    // Scene (e): stored about 900 m away with the 200 mm lens; the orbit keeps it within reach.
    const farScene = RESIZE_SCENES.farCamera();
    await openGuestScene(editor, farScene);
    await editor.waitForIdle();
    await expectWhole(editor, MODEL, "scene (e), the 60 m model", 0.2);
    for (const bone of ["head", "chest", "leftToes"] as const)
      await expectJointShown(editor, MODEL, bone, "scene (e)");
    await expectJointShown(editor, PERSON, "head", "scene (e), the person");
    await testInfo.attach("RSZ-16-far-camera.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });
    // The bulb (about 180 m out) is outside the 200 mm view; RSZ-19 zooms out to it and grabs it.
    const live = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({
      type: "scene (e) camera distance (m)",
      description: `stored ${cameraGeometry(farScene.camera).distance.toFixed(1)}, shown ${live.toFixed(1)}`,
    });
    expect(live, "scene (e): within the camera's reach").toBeLessThanOrEqual(800 + 0.5);
  });

  test("RSZ-17 the person's shadow starts at its feet next to the 60 m model, and the 60 m model shows no shadow acne @p1", async ({
    page,
    editor,
  }, testInfo) => {
    test.setTimeout(300_000);
    const results: Array<[string, SilhouetteMetrics]> = [];
    const titanSide = { ...RESIZE_SCENES.titanAndPerson(), camera: SIDE_CAMERA };
    const sideScenes: Array<[string, SceneInput]> = [
      ["the person alone, bulb 5 m away", personAloneSide()],
      ["next to the 60 m model, bulb about 100 m away", titanSide],
      // For the record only: the same with the High shadow quality (2048 px maps).
      [
        "next to the 60 m model, High shadow quality",
        { ...titanSide, environment: { ...titanSide.environment, shadowQuality: "high" } },
      ],
    ];
    for (const [label, scene] of sideScenes) {
      await openGuestScene(editor, scene);
      await setCastShadow(editor, LIGHT, false);
      await setFloor(editor, false, false);
      const shown = await editor.screenshotCanvas();
      await setItemVisible(editor, PERSON, false);
      const hidden = await editor.screenshotCanvas();
      await setItemVisible(editor, PERSON, true);
      await setFloor(editor, true, false);
      const off = await editor.screenshotCanvas();
      await setCastShadow(editor, LIGHT, true);
      const on = await editor.screenshotCanvas();
      const metrics = await silhouetteMetrics(page, { shown, hidden, a: on, b: off });
      results.push([label, metrics]);
      testInfo.annotations.push({ type: `shadow, ${label}`, description: summary(metrics) });
      await testInfo.attach(`RSZ-17-${results.length}-shadows-on.png`, {
        body: on,
        contentType: "image/png",
      });
      await testInfo.attach(`RSZ-17-${results.length}-shadows-off.png`, {
        body: off,
        contentType: "image/png",
      });
    }
    const [alone, beside] = results.map(([, m]) => m);
    expect(alone?.darkenedOutside, "reference: the person alone casts a shadow").toBeGreaterThan(
      300,
    );
    expect(alone?.contactGap, "reference: its shadow touches the feet (px)").toBeGreaterThanOrEqual(
      0,
    );
    expect(alone?.contactGap).toBeLessThanOrEqual(4);
    expect(
      beside?.darkenedOutside,
      "next to the 60 m model: the person casts a shadow",
    ).toBeGreaterThan(100);
    expect(
      beside?.contactGap,
      "next to the 60 m model: the shadow touches the feet (px)",
    ).toBeGreaterThanOrEqual(0);
    expect(beside?.contactGap).toBeLessThanOrEqual(6);
    // A bulb 100 m away throws a crisper shadow than one 5 m away, not a fainter one: where the
    // shadow meets the feet it must be at least half as dark as the reference's.
    expect(
      beside?.contactDepth,
      `next to the 60 m model: shadow depth at the feet (luma) vs the reference's ${alone?.contactDepth}`,
    ).toBeGreaterThanOrEqual((alone?.contactDepth ?? 0) * 0.5);

    // The 60 m model framed whole: its lit chest and thigh with shadows on and off.
    await openGuestScene(editor, RESIZE_SCENES.titanAndPerson());
    await reimportFigureModel(editor, MODEL, RESIZE_MODEL);
    await frame(editor, MODEL);
    const hip = await jointAt(editor, MODEL, "leftUpperLeg");
    const knee = await jointAt(editor, MODEL, "leftLowerLeg");
    const midThigh: Vec3 = [(hip[0] + knee[0]) / 2, (hip[1] + knee[1]) / 2, (hip[2] + knee[2]) / 2];
    const regions = [
      await regionAt(
        editor,
        await editor.projectAnywhere({
          kind: "world",
          position: await jointAt(editor, MODEL, "chest"),
        }),
        48,
      ),
      await regionAt(
        editor,
        await editor.projectAnywhere({ kind: "world", position: midThigh }),
        32,
      ),
    ];
    const on = await editor.screenshotCanvas();
    await setCastShadow(editor, LIGHT, false);
    const off = await editor.screenshotCanvas();
    await testInfo.attach("RSZ-17-titan-shadows-on.png", { body: on, contentType: "image/png" });
    await testInfo.attach("RSZ-17-titan-shadows-off.png", { body: off, contentType: "image/png" });
    for (const [index, region] of regions.entries()) {
      const texture = await textureMetrics(page, on, off, region);
      const name = index === 0 ? "chest" : "thigh";
      testInfo.annotations.push({
        type: `acne, 60 m model's ${name}`,
        description: `darker ${(texture.darkerRatio * 100).toFixed(1)} %, edges ${(texture.edgesA * 100).toFixed(1)} % on vs ${(texture.edgesB * 100).toFixed(1)} % off`,
      });
      expect(texture.darkerRatio, `${name}: share darkened by the shadows`).toBeLessThan(0.35);
      expect(texture.edgesA, `${name}: sharp steps with shadows on`).toBeLessThan(
        texture.edgesB + 0.08,
      );
    }
  });

  test("RSZ-18 the grid doesn't cut into the feet of a person next to the 60 m model, nor of the 0.3 m model, any more than in a person-sized scene @p1", async ({
    page,
    editor,
  }, testInfo) => {
    test.setTimeout(420_000);
    const cases: ReadonlyArray<[string, SceneInput, string, HumanBoneName | null]> = [
      ["the person alone, foot framed", personAlone(), PERSON, "leftFoot"],
      ["the person next to the 60 m model, foot framed", titanBesidePerson(), PERSON, "leftFoot"],
      ["the 0.3 m model, foot framed", tinyPair(), MODEL, "leftFoot"],
      ["the person alone, foreground shot", personAlone(FOREGROUND_CAMERA), PERSON, null],
      [
        "the person next to the 60 m model, foreground shot",
        titanBesidePerson(FOREGROUND_CAMERA),
        PERSON,
        null,
      ],
    ];
    const bands = new Map<string, SilhouetteMetrics>();
    for (const [label, scene, figure, bone] of cases) {
      await openGuestScene(editor, scene);
      if (bone) {
        // F frames the ankle; a little farther out, the whole foot and the floor around it show.
        await frame(editor, figure, bone);
        await editor.wheel(100, 8);
        await editor.waitForIdle();
      }
      await setCastShadow(editor, LIGHT, false);
      await setFloor(editor, false, false);
      const shown = await editor.screenshotCanvas();
      await setItemVisible(editor, figure, false);
      const hidden = await editor.screenshotCanvas();
      await setItemVisible(editor, figure, true);
      await setFloor(editor, true, true);
      const gridOn = await editor.screenshotCanvas();
      await setFloor(editor, true, false);
      const gridOff = await editor.screenshotCanvas();
      const metrics = await silhouetteMetrics(
        page,
        { shown, hidden, a: gridOn, b: gridOff },
        { changeThreshold: 2 },
      );
      const lines = await comparePixels(page, gridOn, gridOff, { threshold: 2 });
      bands.set(label, metrics);
      testInfo.annotations.push({
        type: `grid, ${label}`,
        description: `${summary(metrics)}; grid pixels in view ${(lines.changedRatio * 100).toFixed(2)} %`,
      });
      await testInfo.attach(`RSZ-18-${bands.size}-grid-on.png`, {
        body: gridOn,
        contentType: "image/png",
      });
      expect(metrics.silhouette, `${label}: the figure is in view`).toBeGreaterThan(500);
      const canvas = await editor.canvasBox();
      expect(metrics.lowestRow, `${label}: the soles are in view`).toBeLessThan(
        Math.floor(canvas.height) - 4,
      );
      expect(lines.changedRatio, `${label}: grid lines in view`).toBeGreaterThan(0.001);
      expect(
        metrics.changedAbove,
        `${label}: grid pixels drawn over the figure away from its soles`,
      ).toBeLessThanOrEqual(Math.max(10, metrics.silhouette * 0.003));
    }
    // A lift scaled for the 60 m model would show as a band of grid lines over the soles: a 5 cm
    // lift is about 20 px on feet 2.5 m away. Measured against the same view of a person alone.
    const band = (label: string) => bands.get(label)?.bottomBand ?? Number.NaN;
    expect(
      band("the person next to the 60 m model, foot framed"),
      "foot framed: band next to the 60 m model vs alone (px)",
    ).toBeLessThanOrEqual(band("the person alone, foot framed") + 6);
    expect(
      band("the 0.3 m model, foot framed"),
      "foot framed: band of the 0.3 m model vs the person alone (px)",
    ).toBeLessThanOrEqual(band("the person alone, foot framed") + 6);
    expect(
      band("the person next to the 60 m model, foreground shot"),
      "foreground shot: band next to the 60 m model vs alone (px)",
    ).toBeLessThanOrEqual(band("the person alone, foreground shot") + 6);
  });

  test("RSZ-19 gizmo rings, IK handles and bulbs show and can be grabbed on the 60 m model, on the person next to it, and in scenes (c) and (e) @p0", async ({
    editor,
  }, testInfo) => {
    test.setTimeout(360_000);
    await openGuestScene(editor, RESIZE_SCENES.titanAndPerson());
    await reimportFigureModel(editor, MODEL, RESIZE_MODEL);
    for (const [figure, label] of [
      [MODEL, "the 60 m model"],
      [PERSON, "the person"],
    ] as const) {
      // A gizmo ring: Rotate tool, the upper arm picked on the body; one drag = one undo step. (On
      // an imported model with its arms down, the hips' pick shape covers the forearms in this view
      // at any height, so the upper arm is used.)
      await frame(editor, figure);
      await editor.shortcut("r");
      await expect.poll(() => editor.getTool()).toBe("rotate");
      await editor.selectBone(figure, "leftUpperArm");
      await editor.waitForIdle();
      await turnRing(editor, figure, "leftUpperArm", label);
      await testInfo.attach(`RSZ-19-ring-${figure}.png`, {
        body: await editor.screenshotCanvas(),
        contentType: "image/png",
      });

      // An IK handle: Drag tool, the hand's handle on screen; one drag = one undo step.
      await editor.shortcut("Escape");
      await editor.selectInOutliner(figure);
      await editor.shortcut("g");
      await expect.poll(() => editor.getTool()).toBe("drag");
      await editor.waitForIdle();
      const target: ProjectTarget = { kind: "ikHandle", mannequinId: figure, effector: "leftHand" };
      const spot = await insideCanvas(editor, target);
      expect(spot.inside && spot.visible, `${label}: the left hand's handle at ${spot.where}`).toBe(
        true,
      );
      await testInfo.attach(`RSZ-19-ik-${figure}.png`, {
        body: await editor.screenshotCanvas(),
        contentType: "image/png",
      });
      const handle = await editor.projectAnywhere(target);
      const pose = JSON.stringify((await figureSize(editor.page, figure)).joints.leftHand);
      const past = (await editor.getHistory()).past;
      await editor.drag(handle, { x: handle.x + 30, y: handle.y - 100 });
      await editor.waitForIdle();
      expect(
        JSON.stringify((await figureSize(editor.page, figure)).joints.leftHand),
        `${label}: the hand followed its handle`,
      ).not.toBe(pose);
      expect((await editor.getHistory()).past, `${label}: one undo step for the handle`).toBe(
        past + 1,
      );
      expectWithinRom(await editor.getDocument());
      await editor.shortcut("r");
    }

    // The key bulb about 100 m out, with every figure framed: grabbed and moved by meters.
    await editor.shortcut("Escape");
    await editor.shortcut("f");
    await editor.waitForIdle();
    const moved = async (label: string, { frameBulb = false } = {}) => {
      if (frameBulb) {
        // Out of the view and out of zoom reach: the outliner and F bring it in.
        await editor.selectInOutliner(LIGHT);
        await editor.shortcut("f");
        await editor.waitForIdle();
      }
      const bulb = await editor.zoomOutUntilVisible({ kind: "light", lightId: LIGHT });
      const from = (await lightOf(editor))?.position ?? [0, 0, 0];
      await editor.drag(bulb, { x: bulb.x - 120, y: bulb.y + 30 });
      await expect
        .poll(async () => (await lightOf(editor))?.position, `${label}: the bulb moved`)
        .not.toEqual(from);
      expect(await editor.getSelection(), label).toEqual({ kind: "light", lightId: LIGHT });
      const to = (await lightOf(editor))?.position ?? from;
      return Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    };
    const titanMove = await moved("scene (b)");
    testInfo.annotations.push({
      type: "bulb drag of 124 px, scene (b) (m)",
      description: titanMove.toFixed(2),
    });
    expect(titanMove, "scene (b): a 124 px drag moves the bulb by meters").toBeGreaterThan(2);

    // Scene (c): the bulb next to a 0.3 m model and a person.
    await openGuestScene(editor, RESIZE_SCENES.tinyAndPerson());
    const tinyMove = await moved("scene (c)");
    testInfo.annotations.push({
      type: "bulb drag of 124 px, scene (c) (m)",
      description: tinyMove.toFixed(3),
    });
    expect(tinyMove).toBeGreaterThan(0.05);

    // Scene (e): the bulb about 180 m out, above the 200 mm view from 800 m (the orbit's reach).
    await openGuestScene(editor, RESIZE_SCENES.farCamera());
    const farMove = await moved("scene (e)", { frameBulb: true });
    testInfo.annotations.push({
      type: "bulb drag of 124 px after F on the bulb, scene (e) (m)",
      description: farMove.toFixed(1),
    });
    expect(farMove).toBeGreaterThan(1);
  });

  test("RSZ-21 F, the view presets and the turntable keep the 60 m model whole, and frame the person next to it @p1", async ({
    page,
    editor,
  }, testInfo) => {
    test.setTimeout(300_000);
    await openGuestScene(editor, RESIZE_SCENES.titanAndPerson());
    await reimportFigureModel(editor, MODEL, RESIZE_MODEL);

    // F with nothing selected, and every view preset from far too close: every figure whole.
    await editor.shortcut("Escape");
    await editor.shortcut("f");
    await editor.waitForIdle();
    await expectWhole(editor, MODEL, "F with nothing selected, the 60 m model", 0.3);
    await expectWhole(editor, PERSON, "F with nothing selected, the person", 0.005);
    for (const key of ["1", "3", "2", "4"]) {
      await editor.wheel(-100, 25);
      await editor.waitForIdle();
      await editor.shortcut(key);
      await editor.waitForIdle();
      await expectWhole(editor, MODEL, `view ${key}, the 60 m model`, 0.3);
      const person = await insideCanvas(editor, {
        kind: "world",
        position: await jointAt(editor, PERSON, "head"),
      });
      expect(person.inside, `view ${key}: the person at ${person.where}`).toBe(true);
    }

    // F on the person: the person whole and large.
    await frame(editor, PERSON);
    await expectWhole(editor, PERSON, "F on the person", 0.4);
    await testInfo.attach("RSZ-21-person.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });

    // The turntable around the 60 m model: it stays whole while the view turns, and stops.
    await frame(editor, MODEL);
    const marker: ProjectTarget = {
      kind: "world",
      position: await jointAt(editor, MODEL, "leftHand"),
    };
    const start = await editor.projectAnywhere(marker);
    await editor.shortcut("t");
    await expect(page.getByTestId("camera-turntable")).toHaveAttribute("aria-checked", "true");
    for (let sample = 1; sample <= 3; sample += 1) {
      await page.waitForTimeout(700);
      await expectWhole(editor, MODEL, `turntable, sample ${sample}`, 0.25);
    }
    const spun = await editor.projectAnywhere(marker);
    expect(Math.hypot(spun.x - start.x, spun.y - start.y), "the view turned (px)").toBeGreaterThan(
      10,
    );
    await editor.shortcut("t");
    await expect(page.getByTestId("camera-turntable")).toHaveAttribute("aria-checked", "false");
    await editor.waitForIdle();
    const stopped = await editor.projectAnywhere(marker);
    await page.waitForTimeout(800);
    expect(await editor.projectAnywhere(marker), "no movement once stopped").toEqual(stopped);
  });

  test("RSZ-22 the 60 m static model is drawn whole up close and from 800 m, without acne, can be picked with its handle in view, and the person's hand beside it stays drawn up close @p1", async ({
    page,
    editor,
  }, testInfo) => {
    test.setTimeout(300_000);
    // Scene (d) from 170 m: the whole statue in view (F and the view presets frame figures only).
    await openGuestScene(editor, {
      ...RESIZE_SCENES.staticTitan(),
      camera: cameraAt([0, 28, 0], [0.45, 0.2, 0.87], 170),
    });
    await reimportStaticModel(editor, STATUE, RESIZE_STATUE);
    await editor.shortcut("Escape");
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
    const statue = (await editor.getDocument()).props.find((p) => p.id === STATUE);
    expect(statue, STATUE).toBeDefined();
    const scale = statue?.transform.scale ?? 0;
    const [width = 0, height = 0] = statue?.size ?? [];
    expect(Math.max(width, height) * scale, "largest side (m)").toBeCloseTo(60, 1);
    const tall = height * scale;
    const span = width * scale;
    for (const [name, position] of [
      ["top", [0, tall, 0]],
      ["base", [0, 0, 0]],
      ["left hand", [span / 2, tall * 0.8, 0]],
      ["right hand", [-span / 2, tall * 0.8, 0]],
    ] as const) {
      const spot = await insideCanvas(editor, { kind: "world", position: [...position] });
      expect(spot.inside, `the statue's ${name} at ${spot.where}`).toBe(true);
    }

    // Drawn: with the floor and grid off, its chest covers a square of the view (not clipped).
    const chest: Vec3 = [0, tall * 0.68, 0];
    const drawnShare = async (size: number) => {
      const point = await editor.projectAnywhere({ kind: "world", position: chest });
      const region = await regionAt(editor, point, size);
      return (await imageStats(page, await editor.screenshotCanvas(), region)).nonBackgroundRatio;
    };
    await setFloor(editor, false, false);
    expect(
      await drawnShare(16),
      "from 170 m: share of a 16 px square on the chest drawn",
    ).toBeGreaterThan(0.9);

    // No acne: its lit chest with shadows on and off.
    const chestRegion = await regionAt(
      editor,
      await editor.projectAnywhere({ kind: "world", position: chest }),
      40,
    );
    const on = await editor.screenshotCanvas();
    await setCastShadow(editor, LIGHT, false);
    const off = await editor.screenshotCanvas();
    await setCastShadow(editor, LIGHT, true);
    await testInfo.attach("RSZ-22-statue-shadows-on.png", { body: on, contentType: "image/png" });
    const texture = await textureMetrics(page, on, off, chestRegion);
    testInfo.annotations.push({
      type: "acne, the 60 m statue's chest",
      description: `darker ${(texture.darkerRatio * 100).toFixed(1)} %, edges ${(texture.edgesA * 100).toFixed(1)} % on vs ${(texture.edgesB * 100).toFixed(1)} % off`,
    });
    expect(texture.darkerRatio, "chest: share darkened by the shadows").toBeLessThan(0.35);
    expect(texture.edgesA, "chest: sharp steps with shadows on").toBeLessThan(
      texture.edgesB + 0.08,
    );

    // Picked by a click on its body; in the Move tool its scale handle is in view.
    await editor.click(
      await uncovered(page, await editor.projectAnywhere({ kind: "world", position: chest })),
    );
    await expect.poll(() => editor.getSelection()).toEqual({ kind: "prop", propId: STATUE });
    await editor.shortcut("m");
    await expect.poll(() => editor.getTool()).toBe("move");
    await editor.waitForIdle();
    const handle = await insideCanvas(editor, { kind: "scaleHandle" });
    expect(handle.inside && handle.visible, `the statue's scale handle at ${handle.where}`).toBe(
      true,
    );
    await testInfo.attach("RSZ-22-statue-handle.png", {
      body: await editor.screenshotCanvas(),
      contentType: "image/png",
    });

    // For the record (ADR-074 v1: static models aren't framed): F with the statue selected, then
    // the front view, which frames the figures (the person) only.
    const before = cameraGeometry(await editor.flushCamera());
    await editor.shortcut("r");
    await editor.selectInOutliner(STATUE);
    await editor.shortcut("f");
    await editor.waitForIdle();
    const afterF = cameraGeometry(await editor.flushCamera());
    await editor.shortcut("Escape");
    await editor.shortcut("1");
    await editor.waitForIdle();
    const front = await insideCanvas(editor, { kind: "world", position: chest });
    testInfo.annotations.push({
      type: "info: framing a static model (ADR-074 v1)",
      description: `F with the statue selected: the camera ${Math.abs(afterF.distance - before.distance) < 0.5 ? "stays" : "moves"} (${before.distance.toFixed(1)} → ${afterF.distance.toFixed(1)} m); the front view (key 1): the statue's chest ${front.inside ? "in view" : `out of view, at ${front.where}`}`,
    });

    // From afar: zoomed out to the camera's reach, the statue is still drawn.
    await editor.wheel(100, 140);
    await editor.waitForIdle();
    const far = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({ type: "farthest orbit distance (m)", description: far.toFixed(1) });
    expect(far, "farthest orbit distance (m)").toBeGreaterThan(300);
    expect(far).toBeLessThanOrEqual(800 + 0.5);
    expect(
      (await insideCanvas(editor, { kind: "world", position: chest })).inside,
      "the chest in view",
    ).toBe(true);
    expect(
      await drawnShare(8),
      "zoomed out: share of an 8 px square on the chest drawn",
    ).toBeGreaterThan(0.9);

    // Up close: the person's hand beside the statue (hiding the person keeps the scene's scale).
    await editor.selectInOutliner(PERSON);
    await editor.pickBone("leftHand");
    await editor.shortcut("f");
    await editor.waitForIdle();
    await editor.wheel(-100, 60);
    await editor.waitForIdle();
    const hand: ProjectTarget = { kind: "joint", mannequinId: PERSON, bone: "leftHand" };
    expect(
      (await insideCanvas(editor, hand)).visible,
      "the hand's joint in front of the near plane",
    ).toBe(true);
    await expectDrawnAt(editor, PERSON, hand, "the person's hand up close beside the statue");
    const close = cameraGeometry(await editor.flushCamera()).distance;
    testInfo.annotations.push({
      type: "closest distance to the person's hand (m)",
      description: close.toFixed(3),
    });
    expect(close, "closest orbit distance (m): the person's own").toBeGreaterThanOrEqual(
      0.3 - 0.01,
    );
    expect(close).toBeLessThan(0.36);
  });
});
