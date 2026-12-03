import { createHash } from "node:crypto";

import { getFigureModel, groundedHipsHeight } from "@/lib/mannequin/figure-model";
import { analyzeRig } from "@/lib/model-import/analysis";
import {
  type FixtureFileOptions,
  type HumanoidFixtureOptions,
  createHumanoidFixture,
  fixtureRigSource,
  generateHumanoidFile,
} from "@/lib/model-import/testing/humanoid-fixture";

import { type FigureInput, type SceneInput, makeFigure, makeLight, makeScene } from "./scenes";

/**
 * Fixture scenes for resizing imported models (ADR-075, TEST_PLAN §4.29): the owner poses titans
 * of up to 60 m and puts people next to them. Plain JSON written from the scene contract, with the
 * humanoids generated in code (no third-party model) and the app's own grounding math, so every
 * figure stands on the floor as the editor stores it once the model's file is loaded on the device.
 */

export type PropInput = NonNullable<SceneInput["props"]>[number];
type Vec3 = [number, number, number];

export interface ModelFixture {
  /** Playwright payload for `setInputFiles`. */
  file: { name: string; mimeType: string; buffer: Buffer };
  /** SHA-256 hex of the file: the scene reference id. */
  id: string;
  /** The scene reference (`{ source, id, name, format }`). */
  ref: { source: "local"; id: string; name: string; format: "vrm" | "glb" };
}

function modelFixture(
  options: HumanoidFixtureOptions,
  format: "vrm" | "glb",
  fileOptions?: FixtureFileOptions,
): ModelFixture {
  const { bytes, fileName } = generateHumanoidFile(options, fileOptions);
  const buffer = Buffer.from(bytes);
  const id = createHash("sha256").update(buffer).digest("hex");
  return {
    file: { name: fileName, mimeType: "model/gltf-binary", buffer },
    id,
    ref: { source: "local", id, name: fileName, format },
  };
}

/** The generated VRM humanoid, about 1.6 m tall in its file (the same bytes as S8's `VRM`). */
export const RESIZE_MODEL = modelFixture({ flavor: "vrm1" }, "vrm");

/** Another generated VRM, 1.8 m tall in its file: a replacement for `RESIZE_MODEL`. */
export const RESIZE_MODEL_TALL = modelFixture({ flavor: "vrm1", height: 1.8 }, "vrm");

/** The generated humanoid exported without a skeleton, imported as a static model (ADR-074). */
export const RESIZE_STATUE = modelFixture({ flavor: "mixamo" }, "glb", { skeleton: false });

const ANALYSIS = analyzeRig(fixtureRigSource(createHumanoidFixture({ flavor: "vrm1" })), {
  key: "s6-resize-fixture",
});

/** The model's own standing height in meters, as the import measures it. */
export const RESIZE_MODEL_HEIGHT = ANALYSIS.figureModel.proportions.height;

/** Hips height of the model standing straight at its own height (its grounding geometry). */
const MODEL_HIPS = groundedHipsHeight(ANALYSIS.figureModel, {}, [0, 0, 0]);

/** The person-sized mannequin next to the models (PROJECT: 0.8–2.2 m). */
export const PERSON_HEIGHT = 1.7;

const round = (value: number) => Math.round(value * 1e4) / 1e4;

/**
 * A figure showing the generated model at `height` meters (`modelHeight`), standing on the floor
 * at x/z. Its proportions are the ones the import measures on the model (so the mannequin standing
 * in for it on a device without the file has the model's build).
 */
export function modelFigure(index: number, height: number, [x, z]: [number, number]): FigureInput {
  const factor = height / RESIZE_MODEL_HEIGHT;
  return makeFigure(index, {
    name: `Model ${index}`,
    proportions: { ...ANALYSIS.proportions },
    model: RESIZE_MODEL.ref,
    modelHeight: height,
    transform: { position: [x, round(MODEL_HIPS * factor), z], rotation: [0, 0, 0] },
  });
}

/** The wooden mannequin at `height` meters (its own proportion slider), standing at x/z. */
export function personFigure(
  index: number,
  [x, z]: [number, number],
  height = PERSON_HEIGHT,
): FigureInput {
  const hips = groundedHipsHeight(getFigureModel("classic-wooden", { height }), {}, [0, 0, 0]);
  return makeFigure(index, {
    name: `Person ${index}`,
    proportions: { height },
    transform: { position: [x, round(hips), z], rotation: [0, 0, 0] },
  });
}

/**
 * The box the import measures on `RESIZE_STATUE`, in the file's units (meters): its arms are out, so
 * it is wider than tall. Seeding it means the box shown without the file and the statue shown after
 * re-importing it have the same size.
 */
export const RESIZE_STATUE_BOX: Vec3 = [1.6832, 1.5984, 0.3317];

/**
 * A static model of the generated statue whose largest side (the dimension the 60 m limit applies
 * to, ADR-075) is `meters`, its bottom centre at x/z.
 */
export function staticModel(index: number, meters: number, [x, z]: [number, number]): PropInput {
  const size: Vec3 = [...RESIZE_STATUE_BOX];
  return {
    id: `prop_${index}`,
    name: `Statue ${index}`,
    model: RESIZE_STATUE.ref,
    size,
    transform: {
      position: [x, 0, z],
      rotation: [0, 0, 0],
      // Rounded down: never past the limit, which the scene would clamp on read.
      scale: Math.floor((meters / Math.max(...size)) * 1e4) / 1e4,
    },
    visible: true,
    locked: false,
  };
}

/** A camera at `distance` meters from `target`, seen from `direction` (normalised here). */
export function cameraAt(
  target: Vec3,
  direction: Vec3,
  distance: number,
  focalLength = 50,
): SceneInput["camera"] {
  const length = Math.hypot(...direction);
  const position = direction.map((value, axis) =>
    round((target[axis] ?? 0) + (value / length) * distance),
  ) as Vec3;
  return { position, target, focalLength, projection: "perspective" };
}

/** A key bulb for a scene of `size` meters: the default key bulb's place, scaled. */
export function keyLight(size: number) {
  const k = size / PERSON_HEIGHT;
  return makeLight(1, { position: [round(1.5 * k), round(2.2 * k), round(1.5 * k)] });
}

export type ResizeSceneName =
  "titan" | "titanAndPerson" | "tinyAndPerson" | "staticTitan" | "farCamera";

/** Ids in the fixture scenes. */
export const RESIZE_IDS = {
  model: "fig_1",
  person: "fig_2",
  statue: "prop_1",
  light: "light_1",
} as const;

/**
 * The fixture scenes (supervisor's QA brief for ADR-075):
 * - `titan` (a): one model figure 60 m tall;
 * - `titanAndPerson` (b): the 60 m model figure with a 1.7 m mannequin at its feet;
 * - `tinyAndPerson` (c): a 0.3 m model figure next to a 1.7 m mannequin;
 * - `staticTitan` (d): a static model whose largest side is 60 m, a 1.7 m mannequin at its feet;
 * - `farCamera` (e): scene (b) seen from about 900 m with the 200 mm lens, the bulb about 180 m out.
 */
export const RESIZE_SCENES: Record<ResizeSceneName, () => SceneInput> = {
  titan: () => ({
    ...makeScene(),
    mannequins: [modelFigure(1, 60, [0, 0])],
    lights: [keyLight(60)],
    camera: cameraAt([0, 30, 0], [0.45, 0.25, 0.86], 120),
  }),
  titanAndPerson: () => ({
    ...makeScene(),
    mannequins: [modelFigure(1, 60, [0, 0]), personFigure(2, [9, 7])],
    lights: [keyLight(60)],
    camera: cameraAt([3, 28, 0], [0.45, 0.2, 0.87], 115),
  }),
  tinyAndPerson: () => ({
    ...makeScene(),
    mannequins: [modelFigure(1, 0.3, [0, 0]), personFigure(2, [0.7, 0])],
    lights: [keyLight(PERSON_HEIGHT)],
    camera: cameraAt([0.35, 0.6, 0], [0.45, 0.25, 0.86], 3.2),
  }),
  staticTitan: () => ({
    ...makeScene(),
    mannequins: [personFigure(2, [9, 7])],
    props: [staticModel(1, 60, [0, 0])],
    lights: [keyLight(60)],
    camera: cameraAt([3, 28, 0], [0.45, 0.2, 0.87], 115),
  }),
  farCamera: () => ({
    ...makeScene(),
    mannequins: [modelFigure(1, 60, [0, 0]), personFigure(2, [9, 7])],
    lights: [makeLight(1, { position: [110, 140, 25] })],
    camera: cameraAt([3, 28, 0], [0.45, 0.2, 0.87], 900, 200),
  }),
};
