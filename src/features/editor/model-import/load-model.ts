"use client";

/**
 * Loads a model file into an analysed asset (S8, client-only; imported on demand so three-vrm and
 * the glTF loader stay out of the editor's initial bundle). Everything happens in memory: the
 * loader never fetches anything (external URIs are refused by `inspectModelFile`, blob/data URLs
 * only), and the bytes never leave the browser.
 */

import { VRMLoaderPlugin, VRMMetaLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { HUMAN_BONE_NAMES } from "@/lib/mannequin/bones";
import { RigAnalysisError, analyzeRig } from "@/lib/model-import/analysis";
import { ModelImportError, inspectModelFile, isOutOfMemoryError } from "@/lib/model-import/format";
import { mapHumanoidByNames } from "@/lib/model-import/name-map";
import { NO_SKELETON_MESSAGE, incompleteVrmMessage, unrecognisedRigMessage } from "@/lib/model-import/rig-messages";
import { type ModelHumanBoneName, REQUIRED_MODEL_BONES } from "@/lib/model-import/rig-source";
import type { ModelFormat } from "@/lib/scene";
import { extractRigSource } from "./extract-rig-source";
import { collectNodes } from "./three-nodes";
import type { ImportedModelAsset } from "./types";

const MODEL_BONES: readonly ModelHumanBoneName[] = [...HUMAN_BONE_NAMES, "upperChest"];

/** Loading manager that refuses every URL except in-memory ones (defence in depth). */
function offlineManager(): THREE.LoadingManager {
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => (url.startsWith("blob:") || url.startsWith("data:") ? url : "data:,"));
  return manager;
}

function humanoidFromVrm(vrm: VRM): Partial<Record<ModelHumanBoneName, THREE.Object3D>> {
  const out: Partial<Record<ModelHumanBoneName, THREE.Object3D>> = {};
  for (const bone of MODEL_BONES) {
    const node = vrm.humanoid.getRawBoneNode(bone);
    if (node) out[bone] = node;
  }
  return out;
}

/** The file's skeleton as people see it in a 3D tool: skin joints, in depth-first order. */
interface SkeletonSummary {
  boneCount: number;
  names: string[];
}

function humanoidFromNames(gltf: GLTF, root: THREE.Object3D): Pick<ParsedModel, "humanoid" | "skeleton"> {
  const objects = collectNodes(root);
  const json = gltf.parser.json as { nodes?: { name?: string }[]; skins?: { joints?: unknown[] }[] };
  const jsonNodes = json.nodes ?? [];
  const jsonIndex = objects.map((o) => gltf.parser.associations.get(o)?.nodes);
  // glTF node names as written (three.js sanitises object names).
  const names = objects.map((o, i) => {
    const node = jsonIndex[i];
    return node !== undefined ? (jsonNodes[node]?.name ?? o.name) : o.name;
  });
  const jointNodes = new Set<number>();
  for (const skin of json.skins ?? []) for (const joint of skin.joints ?? []) if (typeof joint === "number") jointNodes.add(joint);
  const joints = new Set<number>();
  jsonIndex.forEach((node, i) => {
    if (node !== undefined && jointNodes.has(node)) joints.add(i);
  });
  const mapped = mapHumanoidByNames(names, { joints });
  const humanoid: Partial<Record<ModelHumanBoneName, THREE.Object3D>> = {};
  for (const [bone, index] of Object.entries(mapped) as [ModelHumanBoneName, number][]) humanoid[bone] = objects[index];
  return { humanoid, skeleton: { boneCount: jointNodes.size, names: [...joints].map((i) => names[i]) } };
}

/** The license URL a VRM 1.0 file declares (three-vrm refuses unknown ones unless accepted). */
function declaredLicenseUrl(json: Record<string, unknown>): string | null {
  const extensions = json.extensions as { VRMC_vrm?: { meta?: { licenseUrl?: unknown } } } | undefined;
  const url = extensions?.VRMC_vrm?.meta?.licenseUrl;
  return typeof url === "string" ? url : null;
}

export interface LoadModelInput {
  id: string;
  name: string;
  /**
   * The model file: a Blob to read here (a stored model), or its bytes already read. Bytes are handed
   * over — the loader clears this field and drops them once the parser has its own copy, so the
   * caller must keep no other reference.
   */
  data: Blob | ArrayBuffer | null;
}

const isBlob = (data: Blob | ArrayBuffer): data is Blob => typeof (data as Blob).arrayBuffer === "function";

interface ParsedModel {
  template: THREE.Object3D;
  humanoid: Partial<Record<ModelHumanBoneName, THREE.Object3D>>;
  format: ModelFormat;
  /** Plain GLB files: their skeleton, for the error when its bones aren't recognised. */
  skeleton: SkeletonSummary | null;
}

/** The loaded scene and its humanoid bones (VRM extension or bone names). */
function sceneAndHumanoid(gltf: GLTF): ParsedModel {
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (vrm) {
    const humanoid = humanoidFromVrm(vrm);
    // three-vrm adds a normalized helper rig to the scene; this editor drives the raw bones itself.
    vrm.humanoid.normalizedHumanBonesRoot.removeFromParent();
    return { template: vrm.scene, humanoid, format: "vrm", skeleton: null };
  }
  return { template: gltf.scene, format: "glb", ...humanoidFromNames(gltf, gltf.scene) };
}

/** Why a model can't be posed: no skeleton, unrecognised bone names, or an incomplete VRM mapping. */
function unposableError(skeleton: SkeletonSummary | null, missing: readonly string[]): ModelImportError {
  if (!skeleton) return new ModelImportError("UNSUPPORTED_RIG", incompleteVrmMessage(missing));
  if (skeleton.boneCount === 0) return new ModelImportError("NO_SKELETON", NO_SKELETON_MESSAGE);
  return new ModelImportError("UNSUPPORTED_RIG", unrecognisedRigMessage(skeleton, missing));
}

/**
 * Parses a model file in memory (offline loading manager, meshopt, three-vrm for VRM files) and
 * returns the glTF result. The input's bytes are handed over (see `LoadModelInput.data`). Throws
 * `ModelImportError` (or an allocation error, see `toModelImportError`).
 */
export async function parseModelFile(input: LoadModelInput): Promise<GLTF> {
  if (!input.data) throw new ModelImportError("LOAD_FAILED", "The model could not be read.");
  let bytes: ArrayBuffer | null = isBlob(input.data) ? await input.data.arrayBuffer() : input.data;
  input.data = null;
  const info = inspectModelFile(new Uint8Array(bytes));
  const loader = new GLTFLoader(offlineManager());
  loader.setMeshoptDecoder(MeshoptDecoder);
  if (info.vrm) {
    // The user confirmed their rights to the file; its own license terms are not ours to enforce here.
    const licenseUrl = declaredLicenseUrl(info.json);
    loader.register(
      (parser) =>
        new VRMLoaderPlugin(parser, {
          autoUpdateHumanBones: false,
          metaPlugin: new VRMMetaLoaderPlugin(parser, {
            acceptLicenseUrls: ["https://vrm.dev/licenses/1.0/", ...(licenseUrl ? [licenseUrl] : [])],
          }),
        }),
    );
  }
  try {
    // The loader copies the GLB's binary chunk synchronously when parsing starts; dropping the file's
    // bytes before awaiting keeps one copy of the model in memory instead of two.
    const parsing = loader.parseAsync(bytes, "");
    bytes = null;
    return await parsing;
  } catch (error) {
    throw loadFailed(error);
  }
}

/** An allocation error as it is (see `toModelImportError`), anything else as `LOAD_FAILED`. */
function loadFailed(error: unknown): Error {
  if (error instanceof Error && isOutOfMemoryError(error)) return error;
  return new ModelImportError("LOAD_FAILED", `The model could not be read${error instanceof Error && error.message ? `: ${error.message}` : "."}`);
}

/** Parses, maps and analyses a model; throws `ModelImportError` (or an allocation error, see `toModelImportError`). */
export async function loadModelAsset(input: LoadModelInput): Promise<ImportedModelAsset> {
  const gltf = await parseModelFile(input);
  let parsed: ParsedModel;
  try {
    // Only the scene and its bones are kept: the parser (binary chunk, image data) can be freed now.
    parsed = sceneAndHumanoid(gltf);
  } catch (error) {
    throw loadFailed(error);
  }
  const { template, humanoid, format, skeleton } = parsed;
  const missing = REQUIRED_MODEL_BONES.filter((bone) => !humanoid[bone]);
  if (missing.length) {
    VRMUtils.deepDispose(template);
    throw unposableError(skeleton, missing);
  }
  try {
    const source = extractRigSource(template, humanoid);
    const analysis = analyzeRig(source, { key: `import:${input.id}` });
    return {
      id: input.id,
      name: input.name,
      format,
      figureModel: analysis.figureModel,
      template,
      plan: analysis.plan,
      colliders: analysis.colliders,
      proportions: analysis.proportions,
      missingBones: analysis.missingBones,
      dispose: () => VRMUtils.deepDispose(template),
    };
  } catch (error) {
    VRMUtils.deepDispose(template);
    if (error instanceof RigAnalysisError) {
      throw error.code === "UNSUPPORTED_RIG" ? unposableError(skeleton, error.missing) : new ModelImportError("UNSUPPORTED_RIG", error.message);
    }
    throw error;
  }
}
