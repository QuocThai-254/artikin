import { describe, expect, it } from "vitest";

import { MAX_LIGHTS_PER_SCENE, MAX_MANNEQUINS_PER_SCENE, MAX_PROPS_PER_SCENE, MAX_SCENE_BYTES } from "@/lib/config";

import {
  SCENE_VERSION,
  SceneObjectIdSchema,
  SceneParseFailure,
  SceneTooLargeError,
  createDefaultScene,
  createSceneObjectId,
  droppedByOlderVersion,
  featuresAddedSince,
  measureSceneBytes,
  migrateRawScene,
  parseScene,
  parseSceneOrThrow,
  rawSceneVersion,
  sceneHasFeature,
  serializeScene,
  type ParseSceneResult,
  type PoseClampHook,
} from "./index";

type JsonObject = Record<string, unknown>;

interface MutableScene extends JsonObject {
  mannequins: JsonObject[];
  lights: JsonObject[];
  environment: JsonObject;
  camera: JsonObject;
  lock: JsonObject;
}

/** Default scene as plain JSON, free to mutate into invalid shapes. */
function rawScene(): MutableScene {
  return JSON.parse(JSON.stringify(createDefaultScene())) as MutableScene;
}

function first(items: JsonObject[]): JsonObject {
  const item = items[0];
  if (!item) throw new Error("expected at least one item");
  return item;
}

function expectOk(result: ParseSceneResult) {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
  return result;
}

function expectError(result: ParseSceneResult) {
  if (result.ok) throw new Error("expected a parse error");
  return result.error;
}

describe("createDefaultScene", () => {
  it("is a valid current-version document: one classic wooden figure, one key bulb, ¾ camera, no static models", () => {
    const scene = createDefaultScene();
    expect(scene.version).toBe(SCENE_VERSION);
    expect(scene.props).toEqual([]);
    expect(scene.mannequins).toHaveLength(1);
    expect(scene.mannequins[0]).toMatchObject({
      presetId: "classic-wooden",
      material: { style: "wood" },
      transform: { rotation: [0, 0, 0] },
      pose: {},
      locked: false,
      visible: true,
    });
    expect(scene.lights).toHaveLength(1);
    expect(scene.lights[0]).toMatchObject({ kind: "bulb", castShadow: true });
    expect(scene.camera).toMatchObject({ focalLength: 50, projection: "perspective" });
    expect(scene.lock).toEqual({ pose: false, lights: false, view: false });
    expect(expectOk(parseScene(scene)).scene).toEqual(scene);
  });

  it("returns a fresh object on every call", () => {
    const a = createDefaultScene();
    const b = createDefaultScene();
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.mannequins[0]?.transform.position).not.toBe(b.mannequins[0]?.transform.position);
  });
});

describe("parseScene", () => {
  it("round-trips a scene through JSON text", () => {
    const scene = createDefaultScene();
    const result = expectOk(parseScene(serializeScene(scene)));
    expect(result.scene).toEqual(scene);
    expect(result.migratedFrom).toBeNull();
  });

  it("keeps semantic pose angles and drops unknown bones and the root", () => {
    const raw = rawScene();
    first(raw.mannequins).pose = {
      leftUpperArm: [0, 0, 8],
      leftLowerArm: [12, 0, 0],
      hips: [10, 0, 0],
      leftTail: [1, 2, 3],
    };
    const { scene } = expectOk(parseScene(raw));
    expect(scene.mannequins[0]?.pose).toEqual({ leftUpperArm: [0, 0, 8], leftLowerArm: [12, 0, 0] });
  });

  it("strips unknown keys at every level", () => {
    const raw = rawScene();
    raw.extra = true;
    const figure = first(raw.mannequins);
    figure.face = "anime";
    figure.material = { style: "toon", color: "#AABBCC", shininess: 3 };
    figure.proportions = { height: 1.2, tailLength: 2 };
    first(raw.lights).spotAngle = 30;
    raw.environment.fog = true;
    raw.camera.zoom = 2;
    raw.lock.camera = true;

    const { scene } = expectOk(parseScene(raw));
    expect(scene).not.toHaveProperty("extra");
    expect(scene.mannequins[0]).not.toHaveProperty("face");
    expect(scene.mannequins[0]?.material).toEqual({ style: "toon", color: "#aabbcc" });
    expect(scene.mannequins[0]?.proportions).toEqual({ height: 1.2 });
    expect(scene.lights[0]).not.toHaveProperty("spotAngle");
    expect(scene.environment).not.toHaveProperty("fog");
    expect(scene.camera).not.toHaveProperty("zoom");
    expect(scene.lock).toEqual({ pose: false, lights: false, view: false });
  });

  it("keeps the view lock (additive key) and defaults it to unlocked in older documents", () => {
    const locked = rawScene();
    locked.lock.view = true;
    expect(expectOk(parseScene(locked)).scene.lock).toEqual({ pose: false, lights: false, view: true });

    const older = rawScene();
    delete older.lock.view;
    expect(expectOk(parseScene(older)).scene.lock).toEqual({ pose: false, lights: false, view: false });

    const invalid = rawScene();
    invalid.lock.view = "yes";
    expect(parseScene(invalid).ok).toBe(false);
  });

  it("keeps the optional handSize / footSize proportion overrides (additive v1 keys, S2)", () => {
    const raw = rawScene();
    first(raw.mannequins).proportions = { handSize: 0.9, footSize: 0.85 };
    const { scene } = expectOk(parseScene(raw));
    expect(scene.mannequins[0]?.proportions).toEqual({ handSize: 0.9, footSize: 0.85 });
  });

  it("trims names and fills defaults for optional figure fields", () => {
    const raw = rawScene();
    const figure = first(raw.mannequins);
    figure.name = "  Hero  ";
    delete figure.pose;
    delete figure.proportions;
    delete figure.locked;
    delete figure.visible;
    delete first(raw.lights).visible;

    const { scene } = expectOk(parseScene(raw));
    expect(scene.mannequins[0]).toMatchObject({
      name: "Hero",
      pose: {},
      proportions: {},
      locked: false,
      visible: true,
    });
    expect(scene.lights[0]?.visible).toBe(true);
  });

  it(`rejects more than ${MAX_MANNEQUINS_PER_SCENE} figures and ${MAX_LIGHTS_PER_SCENE} lights`, () => {
    const raw = rawScene();
    const figure = first(raw.mannequins);
    raw.mannequins = Array.from({ length: MAX_MANNEQUINS_PER_SCENE + 1 }, (_, index) => ({
      ...figure,
      id: `fig_${index}`,
    }));
    const light = first(raw.lights);
    raw.lights = Array.from({ length: MAX_LIGHTS_PER_SCENE + 1 }, (_, index) => ({
      ...light,
      id: `light_${index}`,
    }));
    const error = expectError(parseScene(raw));
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(["mannequins", "lights"]),
    );
  });

  it.each([
    ["a NaN pose angle", (raw: MutableScene) => (first(raw.mannequins).pose = { neck: [Number.NaN, 0, 0] })],
    ["an infinite position", (raw: MutableScene) => (first(raw.lights).position = [Infinity, 1, 1])],
    ["a pose angle beyond ±180°", (raw: MutableScene) => (first(raw.mannequins).pose = { neck: [0, 0, 181] })],
    ["a pose with two angles", (raw: MutableScene) => (first(raw.mannequins).pose = { neck: [0, 0] })],
    ["intensity above 1", (raw: MutableScene) => (first(raw.lights).intensity = 1.5)],
    ["a focal length below 18 mm", (raw: MutableScene) => (raw.camera.focalLength = 10)],
    ["a color temperature below 2000 K", (raw: MutableScene) => (first(raw.lights).colorTemperature = 1500)],
    ["a 3-digit color", (raw: MutableScene) => (raw.environment.background = "#fff")],
    ["an unknown material style", (raw: MutableScene) => (first(raw.mannequins).material = { style: "metal", color: "#ffffff" })],
    ["an invalid preset id", (raw: MutableScene) => (first(raw.mannequins).presetId = "Classic Wooden")],
    ["an invalid object id", (raw: MutableScene) => (first(raw.mannequins).id = "fig 1")],
    ["an empty name", (raw: MutableScene) => (first(raw.mannequins).name = "   ")],
    ["a 41-character name", (raw: MutableScene) => (first(raw.lights).name = "x".repeat(41))],
    ["a figure placed 250 m away", (raw: MutableScene) => (first(raw.mannequins).transform = { position: [250, 0, 0], rotation: [0, 0, 0] })],
  ])("rejects %s", (_label, mutate) => {
    const raw = rawScene();
    mutate(raw);
    expect(expectError(parseScene(raw)).code).toBe("VALIDATION_ERROR");
  });

  it("rejects duplicate ids across figures and lights", () => {
    const raw = rawScene();
    first(raw.lights).id = "fig_1";
    const error = expectError(parseScene(raw));
    expect(error.issues).toContainEqual({ path: "lights.0.id", message: 'Duplicate id "fig_1"' });
  });

  it("reports invalid JSON, non-objects and a missing version", () => {
    expect(expectError(parseScene("{ not json")).code).toBe("INVALID_JSON");
    expect(expectError(parseScene([])).code).toBe("VALIDATION_ERROR");
    expect(expectError(parseScene(null)).code).toBe("VALIDATION_ERROR");
    const raw = rawScene();
    delete raw.version;
    expect(expectError(parseScene(raw)).issues[0]?.path).toBe("version");
  });

  it("rejects documents written by a newer app version and asks for a reload", () => {
    const raw = rawScene();
    raw.version = SCENE_VERSION + 1;
    const error = expectError(parseScene(raw));
    expect(error.code).toBe("UNSUPPORTED_VERSION");
    expect(error.message).toMatch(/newer version of Artikin.*Reload the page/);
  });

  it("rejects JSON text above the size limit before parsing it", () => {
    const huge = `{"version":1,"padding":"${"x".repeat(MAX_SCENE_BYTES)}"}`;
    expect(expectError(parseScene(huge)).code).toBe("TOO_LARGE");
  });

  it("clamps every figure's pose through the hook", () => {
    const raw = rawScene();
    const figure = first(raw.mannequins);
    raw.mannequins = [
      { ...figure, pose: { leftLowerArm: [170, 0, 0] } },
      { ...figure, id: "fig_2", pose: { rightLowerArm: [-30, 0, 0] } },
    ];
    const seen: string[] = [];
    const clampElbow: PoseClampHook = (pose, { mannequin }) => {
      seen.push(mannequin.id);
      return Object.fromEntries(
        Object.entries(pose).map(([bone, angles]) => [
          bone,
          [Math.min(150, Math.max(-5, angles[0])), angles[1], angles[2]],
        ]),
      );
    };
    const { scene } = expectOk(parseScene(raw, { clampPose: clampElbow }));
    expect(seen).toEqual(["fig_1", "fig_2"]);
    expect(scene.mannequins[0]?.pose).toEqual({ leftLowerArm: [150, 0, 0] });
    expect(scene.mannequins[1]?.pose).toEqual({ rightLowerArm: [-5, 0, 0] });
  });

  it("throws when the clamp hook returns an invalid pose", () => {
    const broken: PoseClampHook = () => ({ neck: [Number.NaN, 0, 0] });
    expect(() => parseScene(createDefaultScene(), { clampPose: broken })).toThrow(/clampPose/);
  });
});

const MODEL_ID = "ab".repeat(32);

/** A static model as plain JSON (ADR-074). */
function rawProp(patch: JsonObject = {}): JsonObject {
  return {
    id: "prop_statue",
    name: "Statue",
    model: { source: "local", id: MODEL_ID, name: "statue.glb", format: "glb" },
    size: [0.6, 1.8, 0.5],
    transform: { position: [1, 0, -0.5], rotation: [0, 45, 0], scale: 1 },
    ...patch,
  };
}

function propTransform(patch: JsonObject): JsonObject {
  return { position: [1, 0, -0.5], rotation: [0, 45, 0], scale: 1, ...patch };
}

describe("static models (scene v2, ADR-074)", () => {
  it("migrates v1 documents to v2 with no static models", () => {
    const raw = rawScene();
    delete raw.props;
    raw.version = 1;
    const result = expectOk(parseScene(raw));
    expect(result.migratedFrom).toBe(1);
    expect(result.scene).toMatchObject({ version: SCENE_VERSION, props: [] });
    expect(result.scene.mannequins).toEqual(createDefaultScene().mannequins);
  });

  it("ignores a props key in a v1 document (v1 had none)", () => {
    const raw = rawScene();
    raw.version = 1;
    raw.props = [rawProp()];
    expect(expectOk(parseScene(raw)).scene.props).toEqual([]);
  });

  it("round-trips a static model and fills its defaults", () => {
    const raw = rawScene();
    raw.props = [rawProp({ name: "  Statue  " })];
    const { scene, migratedFrom } = expectOk(parseScene(JSON.stringify(raw)));
    expect(migratedFrom).toBeNull();
    expect(scene.props).toEqual([{ ...rawProp(), visible: true, locked: false }]);
  });

  it("clamps the scale so the largest side stays between 1 cm and 60 m, and huge file sizes", () => {
    const raw = rawScene();
    raw.props = [
      rawProp({ id: "prop_big", transform: propTransform({ scale: 100 }) }),
      rawProp({ id: "prop_small", transform: propTransform({ scale: 1e-6 }) }),
      rawProp({ id: "prop_huge_file", size: [2e6, 1, 1], transform: propTransform({ scale: 1e-5 }) }),
    ];
    const [big, small, hugeFile] = expectOk(parseScene(raw)).scene.props;
    expect(big?.transform.scale).toBeCloseTo(60 / 1.8, 9);
    expect(small?.transform.scale).toBeCloseTo(0.01 / 1.8, 9);
    expect(hugeFile?.size).toEqual([1e6, 1, 1]);
    expect(hugeFile?.transform.scale).toBe(1e-5);
  });

  it.each<[string, (raw: MutableScene) => void]>([
    ["a 41-character name", (raw) => (raw.props = [rawProp({ name: "x".repeat(41) })])],
    ["a control character in the name", (raw) => (raw.props = [rawProp({ name: "Sta\u0007tue" })])],
    ["an empty size", (raw) => (raw.props = [rawProp({ size: [0, 0, 0] })])],
    ["a negative size", (raw) => (raw.props = [rawProp({ size: [-1, 1, 1] })])],
    ["a zero scale", (raw) => (raw.props = [rawProp({ transform: propTransform({ scale: 0 }) })])],
    ["a position beyond 200 m", (raw) => (raw.props = [rawProp({ transform: propTransform({ position: [201, 0, 0] }) })])],
    ["a rotation beyond 180°", (raw) => (raw.props = [rawProp({ transform: propTransform({ rotation: [0, 181, 0] }) })])],
    ["a model reference without a digest", (raw) => (raw.props = [rawProp({ model: { source: "local", id: "x", name: "a.glb", format: "glb" } })])],
    [
      `${MAX_PROPS_PER_SCENE + 1} static models`,
      (raw) => (raw.props = Array.from({ length: MAX_PROPS_PER_SCENE + 1 }, (_, i) => rawProp({ id: `prop_${i}` }))),
    ],
  ])("rejects %s", (_label, mutate) => {
    const raw = rawScene();
    mutate(raw);
    expect(expectError(parseScene(raw)).code).toBe("VALIDATION_ERROR");
  });

  it("rejects ids shared with figures or lights", () => {
    const raw = rawScene();
    raw.props = [rawProp({ id: "fig_1" })];
    expect(expectError(parseScene(raw)).issues).toContainEqual({ path: "props.0.id", message: 'Duplicate id "fig_1"' });
  });

  it("tells what saving an older-version document over a scene would drop", () => {
    const withProp = parseSceneOrThrow({ ...rawScene(), props: [rawProp()] });
    expect(droppedByOlderVersion(withProp, 1)).toEqual(["props"]);
    expect(droppedByOlderVersion(withProp, 2)).toEqual([]);
    expect(droppedByOlderVersion(withProp, SCENE_VERSION)).toEqual([]);
    expect(droppedByOlderVersion(createDefaultScene(), 1)).toEqual([]);
  });

  it("reads the version of unparsed scenes", () => {
    expect(rawSceneVersion({ version: 1 })).toBe(1);
    expect(rawSceneVersion('{"version":2}')).toBe(2);
    expect(rawSceneVersion("{ not json")).toBeNull();
    expect(rawSceneVersion({ version: "2" })).toBeNull();
    expect(rawSceneVersion([1])).toBeNull();
  });

  it("creates prop ids that satisfy the id schema", () => {
    const id = createSceneObjectId("prop", ["prop_a"]);
    expect(id).toMatch(/^prop_[0-9a-z]{8}$/);
    expect(SceneObjectIdSchema.safeParse(id).success).toBe(true);
  });
});

const FIGURE_MODEL = { source: "local", id: MODEL_ID, name: "figure.vrm", format: "vrm" };

/** The default scene with its figure showing an imported model (ADR-052), optionally resized. */
function rawSceneWithModel(modelHeight?: unknown): MutableScene {
  const raw = rawScene();
  const figure = first(raw.mannequins);
  figure.model = FIGURE_MODEL;
  if (modelHeight !== undefined) figure.modelHeight = modelHeight;
  return raw;
}

describe("resized imported models (scene v3, ADR-075)", () => {
  it("migrates v1 and v2 documents unchanged", () => {
    for (const version of [1, 2]) {
      const raw = rawSceneWithModel();
      raw.version = version;
      if (version === 1) delete raw.props;
      const { scene, migratedFrom } = expectOk(parseScene(raw));
      expect(migratedFrom).toBe(version);
      expect(scene.version).toBe(SCENE_VERSION);
      expect(scene.mannequins[0]?.model).toEqual(FIGURE_MODEL);
      expect(scene.mannequins[0]).not.toHaveProperty("modelHeight");
    }
  });

  it("round-trips a figure's model height and clamps it to 0.3–60 m", () => {
    expect(expectOk(parseScene(JSON.stringify(rawSceneWithModel(42.5)))).scene.mannequins[0]?.modelHeight).toBe(42.5);
    expect(expectOk(parseScene(rawSceneWithModel(500))).scene.mannequins[0]?.modelHeight).toBe(60);
    expect(expectOk(parseScene(rawSceneWithModel(0.01))).scene.mannequins[0]?.modelHeight).toBe(0.3);
  });

  it("drops a model height on a figure without a model", () => {
    const raw = rawScene();
    first(raw.mannequins).modelHeight = 12;
    expect(expectOk(parseScene(raw)).scene.mannequins[0]).not.toHaveProperty("modelHeight");
  });

  it.each([0, -2, "12", null])("rejects a model height of %j", (modelHeight) => {
    expect(expectError(parseScene(rawSceneWithModel(modelHeight))).code).toBe("VALIDATION_ERROR");
  });

  it("lists what each older version can't carry", () => {
    expect(featuresAddedSince(1)).toEqual(["props", "modelHeight", "largeProps"]);
    expect(featuresAddedSince(2)).toEqual(["modelHeight", "largeProps"]);
    expect(featuresAddedSince(SCENE_VERSION)).toEqual([]);
  });

  it("tells what a v2 document saved over a v3 scene would drop", () => {
    const resized = parseSceneOrThrow(rawSceneWithModel(20));
    expect(sceneHasFeature(resized, "modelHeight")).toBe(true);
    expect(droppedByOlderVersion(resized, 2)).toEqual(["modelHeight"]);
    expect(droppedByOlderVersion(parseSceneOrThrow(rawSceneWithModel()), 2)).toEqual([]);

    // 50 m was v2's largest static model. Scales keep six significant digits, so v2's limit is stored
    // as 27.7778 (50.00004 m); 27.8 makes 50.04 m.
    const atV2Limit = parseSceneOrThrow({ ...rawScene(), props: [rawProp({ transform: propTransform({ scale: 27.7778 }) })] });
    const fits = parseSceneOrThrow({ ...rawScene(), props: [rawProp({ transform: propTransform({ scale: 27.7 }) })] });
    const large = parseSceneOrThrow({ ...rawScene(), props: [rawProp({ transform: propTransform({ scale: 27.8 }) })] });
    expect(droppedByOlderVersion(atV2Limit, 2)).toEqual([]);
    expect(droppedByOlderVersion(fits, 2)).toEqual([]);
    expect(droppedByOlderVersion(large, 2)).toEqual(["largeProps"]);
    // A v1 document can't carry static models at all: no separate "large" entry.
    expect(droppedByOlderVersion(large, 1)).toEqual(["props"]);
    const both = parseSceneOrThrow({ ...rawSceneWithModel(20), props: [rawProp({ transform: propTransform({ scale: 27.8 }) })] });
    expect(droppedByOlderVersion(both, 1)).toEqual(["props", "modelHeight"]);
    expect(droppedByOlderVersion(both, 2)).toEqual(["modelHeight", "largeProps"]);
  });

  /** A scene laid out for a 60 m figure: camera ~935 m away, bulb ~180 m out (bounds raised in v3). */
  function rawGiantScene(version: number = SCENE_VERSION): MutableScene {
    const raw = rawSceneWithModel(60);
    raw.version = version;
    first(raw.mannequins).transform = { position: [120, 31, -40], rotation: [0, 0, 0] };
    first(raw.lights).position = [90, 150, -60];
    raw.camera.position = [-520, 610, 480];
    raw.camera.target = [0, 30, 0];
    raw.props = [rawProp({ transform: propTransform({ position: [-180, 0, 150] }) })];
    return raw;
  }

  it("keeps a v2 document within the old bounds unchanged", () => {
    const raw = rawScene();
    raw.version = 2;
    first(raw.mannequins).transform = { position: [50, 0.95, -50], rotation: [0, 90, 0] };
    first(raw.lights).position = [-50, 50, 50];
    raw.camera.position = [100, 100, -100];
    raw.camera.target = [-100, 0, 100];
    raw.props = [rawProp({ transform: propTransform({ position: [50, 0, -50] }) })];
    const { scene, migratedFrom } = expectOk(parseScene(raw));
    expect(migratedFrom).toBe(2);
    expect(scene.mannequins[0]?.transform).toEqual({ position: [50, 0.95, -50], rotation: [0, 90, 0] });
    expect(scene.lights[0]?.position).toEqual([-50, 50, 50]);
    expect(scene.camera).toMatchObject({ position: [100, 100, -100], target: [-100, 0, 100] });
    expect(scene.props[0]?.transform.position).toEqual([50, 0, -50]);
  });

  it("accepts positions up to 200 m and a camera up to 1000 m away", () => {
    const { scene } = expectOk(parseScene(JSON.stringify(rawGiantScene())));
    expect(scene.mannequins[0]).toMatchObject({ modelHeight: 60, transform: { position: [120, 31, -40] } });
    expect(scene.lights[0]?.position).toEqual([90, 150, -60]);
    expect(scene.camera).toMatchObject({ position: [-520, 610, 480], target: [0, 30, 0] });
    expect(scene.props[0]?.transform.position).toEqual([-180, 0, 150]);
  });

  it.each<[string, (raw: MutableScene) => void]>([
    ["a figure beyond 200 m", (raw) => (first(raw.mannequins).transform = { position: [200.5, 31, 0], rotation: [0, 0, 0] })],
    ["a bulb beyond 200 m", (raw) => (first(raw.lights).position = [0, 201, 0])],
    ["a static model beyond 200 m", (raw) => (raw.props = [rawProp({ transform: propTransform({ position: [0, 0, -201] }) })])],
    ["a camera beyond 1000 m", (raw) => (raw.camera.position = [1001, 10, 0])],
    ["a camera target beyond 1000 m", (raw) => (raw.camera.target = [0, -1000.5, 0])],
  ])("still rejects %s", (_label, mutate) => {
    const raw = rawGiantScene();
    mutate(raw);
    expect(expectError(parseScene(raw)).code).toBe("VALIDATION_ERROR");
  });
});

describe("parseSceneOrThrow", () => {
  it("returns the scene or throws a SceneParseFailure with issues", () => {
    expect(parseSceneOrThrow(createDefaultScene()).version).toBe(SCENE_VERSION);
    const raw = rawScene();
    raw.camera.projection = "fisheye";
    try {
      parseSceneOrThrow(raw);
      expect.unreachable("parseSceneOrThrow should throw");
    } catch (error) {
      expect(error).toBeInstanceOf(SceneParseFailure);
      expect((error as SceneParseFailure).code).toBe("VALIDATION_ERROR");
      expect((error as SceneParseFailure).issues[0]?.path).toBe("camera.projection");
    }
  });
});

describe("migrateRawScene", () => {
  it("chains migration steps up to the target version", () => {
    const migrations = {
      1: (doc: JsonObject) => ({ ...doc, renamed: doc.legacy }),
      2: (doc: JsonObject) => ({ ...doc, upgraded: true }),
    };
    const result = migrateRawScene({ version: 1, legacy: "x" }, 1, migrations, 3);
    expect(result).toEqual({
      ok: true,
      doc: { version: 3, legacy: "x", renamed: "x", upgraded: true },
    });
  });

  it("reports a missing step as an unsupported version", () => {
    const result = migrateRawScene({ version: 1 }, 1, {}, 2);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("UNSUPPORTED_VERSION");
  });
});

describe("serializeScene", () => {
  it("serializes a scene and measures its UTF-8 size", () => {
    const scene = createDefaultScene();
    const json = serializeScene(scene);
    expect(JSON.parse(json)).toEqual(scene);
    expect(measureSceneBytes(scene)).toBe(new TextEncoder().encode(json).byteLength);
    expect(measureSceneBytes(json)).toBe(measureSceneBytes(scene));
  });

  it("throws SceneTooLargeError above the byte limit", () => {
    const scene = createDefaultScene();
    expect(() => serializeScene(scene, { maxBytes: 100 })).toThrow(SceneTooLargeError);
  });
});

describe("createSceneObjectId", () => {
  it("creates unique ids that satisfy the id schema", () => {
    const ids = new Set<string>();
    for (let index = 0; index < 200; index += 1) {
      const id = createSceneObjectId(index % 2 === 0 ? "fig" : "light", ids);
      expect(SceneObjectIdSchema.safeParse(id).success).toBe(true);
      expect(ids.has(id)).toBe(false);
      ids.add(id);
    }
    expect([...ids].every((id) => /^(fig|light)_[0-9a-z]{8}$/.test(id))).toBe(true);
  });
});
