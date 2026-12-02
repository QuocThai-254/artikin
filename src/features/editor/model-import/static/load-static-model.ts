"use client";

/**
 * Loads a static model (ADR-074) from a file in memory: the file's scene as it is, in the pose it
 * stores (skinned meshes baked), with shadows on, and the bottom centre of its bounding box at the
 * origin. The file's own lights and cameras are dropped (the scene has its own). As for figures,
 * nothing is fetched and the bytes never leave the browser.
 */

import { VRMUtils, type VRM } from "@pixiv/three-vrm";
import * as THREE from "three";
import { ModelImportError } from "@/lib/model-import/format";
import type { ModelFormat, Vec3 } from "@/lib/scene";
import { type LoadModelInput, parseModelFile } from "../load-model";
import { bakeSkinnedMeshes } from "./bake";

export const NO_GEOMETRY_MESSAGE =
  "This file has no visible shapes, so there is nothing to show. Export the model with its meshes, then import it again.";

export interface StaticModelAsset {
  id: string;
  name: string;
  format: ModelFormat;
  /** Shared template: each static model in the scene shows a clone (geometries and materials shared). */
  template: THREE.Group;
  /** Bounding-box size in the file's own units. */
  size: Vec3;
  triangles: number;
  dispose(): void;
}

export interface PreparedStaticScene {
  template: THREE.Group;
  size: Vec3;
  triangles: number;
}

/**
 * Turns a loaded scene into a static model template (pure three.js; also used by tests): drops
 * lights and cameras, bakes skinned meshes, turns shadows on, then grounds and centres it so the
 * bottom centre of its bounding box is at the template's origin. Throws `NO_GEOMETRY` when nothing
 * would be drawn.
 */
export function prepareStaticScene(scene: THREE.Object3D): PreparedStaticScene {
  const extras: THREE.Object3D[] = [];
  scene.traverse((object) => {
    if ((object as THREE.Light).isLight || (object as THREE.Camera).isCamera) extras.push(object);
  });
  for (const object of extras) object.removeFromParent();
  bakeSkinnedMeshes(scene);

  let triangles = 0;
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const geometry = mesh.geometry;
    triangles +=
      (geometry.index ? geometry.index.count : (geometry.getAttribute("position")?.count ?? 0)) / 3;
  });

  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true);
  const size = box.getSize(new THREE.Vector3());
  if (box.isEmpty() || Math.max(size.x, size.y, size.z) <= 0) {
    throw new ModelImportError("NO_GEOMETRY", NO_GEOMETRY_MESSAGE);
  }
  const center = box.getCenter(new THREE.Vector3());
  scene.position.x -= center.x;
  scene.position.y -= box.min.y;
  scene.position.z -= center.z;

  const template = new THREE.Group();
  template.name = "static-model";
  template.add(scene);
  template.updateMatrixWorld(true);
  return { template, size: [size.x, size.y, size.z], triangles: Math.round(triangles) };
}

/** Parses a file and prepares it as a static model; throws `ModelImportError` (or an allocation error). */
export async function loadStaticModelAsset(input: LoadModelInput): Promise<StaticModelAsset> {
  const { id, name } = input;
  const gltf = await parseModelFile(input);
  const vrm = gltf.userData.vrm as VRM | undefined;
  const scene = vrm ? vrm.scene : gltf.scene;
  // three-vrm adds a normalized helper rig to the scene; it isn't part of the model as drawn.
  vrm?.humanoid.normalizedHumanBonesRoot.removeFromParent();
  try {
    const { template, size, triangles } = prepareStaticScene(scene);
    return {
      id,
      name,
      format: vrm ? "vrm" : "glb",
      template,
      size,
      triangles,
      dispose: () => VRMUtils.deepDispose(template),
    };
  } catch (error) {
    VRMUtils.deepDispose(scene);
    throw error;
  }
}
