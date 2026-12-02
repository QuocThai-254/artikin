import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { ModelImportError } from "@/lib/model-import/format";
import {
  type HumanoidFixtureOptions,
  generateHumanoidFile,
  type FixtureFileOptions,
} from "@/lib/model-import/testing/humanoid-fixture";
import { bakeSkinnedMeshes } from "./bake";
import { loadStaticModelAsset, prepareStaticScene } from "./load-static-model";

/** Two bones (the second 1 m above the first); vertices weighted to one, the other, or both. */
function twoBoneMesh() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0], 3),
  );
  geometry.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], 3),
  );
  geometry.setAttribute(
    "skinIndex",
    new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0], 4),
  );
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0], 4),
  );
  geometry.setIndex([0, 1, 2, 1, 3, 2]);
  const lower = new THREE.Bone();
  const upper = new THREE.Bone();
  upper.position.set(0, 1, 0);
  lower.add(upper);
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial());
  mesh.position.set(0.5, 0, -0.25);
  mesh.add(lower);
  const root = new THREE.Group();
  root.add(mesh);
  root.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton([lower, upper]));
  return { root, mesh, upper };
}

async function loadStatic(options: HumanoidFixtureOptions, file: FixtureFileOptions = {}) {
  const { bytes, fileName } = generateHumanoidFile(options, file);
  return loadStaticModelAsset({
    id: "a".repeat(64),
    name: fileName,
    data: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  });
}

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh);
  });
  return meshes;
}

describe("static models (ADR-074)", () => {
  it("bakes a skinned mesh into the pose its skeleton has, like three's skinning", () => {
    const { root, mesh, upper } = twoBoneMesh();
    upper.rotation.z = Math.PI / 2;
    root.updateMatrixWorld(true);
    const expected = [0, 1, 2, 3].map((i) => mesh.getVertexPosition(i, new THREE.Vector3()));

    expect(bakeSkinnedMeshes(root)).toBe(1);
    const [baked] = meshesOf(root);
    expect(baked).toBeDefined();
    if (!baked) return;
    expect((baked as THREE.SkinnedMesh).isSkinnedMesh).toBeFalsy();
    expect(baked.position.toArray()).toEqual([0.5, 0, -0.25]);
    const position = baked.geometry.getAttribute("position");
    expected.forEach((p, i) =>
      expect(new THREE.Vector3().fromBufferAttribute(position, i).distanceTo(p)).toBeLessThan(1e-6),
    );
    // The upper bone turned 90° about Z: its vertex moved from (1, 1, 0) to (0, 2, 0) and its normal turned with it.
    expect(
      new THREE.Vector3().fromBufferAttribute(position, 2).distanceTo(new THREE.Vector3(0, 2, 0)),
    ).toBeLessThan(1e-6);
    const normal = baked.geometry.getAttribute("normal");
    expect(
      new THREE.Vector3().fromBufferAttribute(normal, 0).distanceTo(new THREE.Vector3(1, 0, 0)),
    ).toBeLessThan(1e-6);
    expect(
      new THREE.Vector3().fromBufferAttribute(normal, 2).distanceTo(new THREE.Vector3(0, 1, 0)),
    ).toBeLessThan(1e-6);
    const half = new THREE.Vector3().fromBufferAttribute(normal, 3);
    expect(half.length()).toBeCloseTo(1, 6);
    expect(half.distanceTo(new THREE.Vector3(1, 1, 0).normalize())).toBeLessThan(1e-6);
    expect(baked.geometry.getAttribute("skinIndex")).toBeUndefined();
    expect(baked.geometry.index?.count).toBe(6);
  });

  it("loads a model without a skeleton grounded and centred, with shadows", async () => {
    const asset = await loadStatic({ flavor: "mixamo" }, { skeleton: false });
    expect(asset.format).toBe("glb");
    expect(asset.size[1]).toBeGreaterThan(1.5);
    expect(asset.size[1]).toBeLessThan(1.8);
    const box = new THREE.Box3().setFromObject(asset.template, true);
    expect(box.min.y).toBeCloseTo(0, 6);
    expect((box.min.x + box.max.x) / 2).toBeCloseTo(0, 6);
    expect((box.min.z + box.max.z) / 2).toBeCloseTo(0, 6);
    const meshes = meshesOf(asset.template);
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.every((m) => m.castShadow && m.receiveShadow)).toBe(true);
    expect(asset.triangles).toBeGreaterThan(100);
    asset.dispose();
  });

  it.each<[string, HumanoidFixtureOptions, "glb" | "vrm"]>([
    ["an unrecognised rig", { flavor: "mixamo", naming: "numbered" }, "glb"],
    ["a VRM", { flavor: "vrm1" }, "vrm"],
  ])("loads %s as a static model in the pose its file stores", async (_label, options, format) => {
    const statue = await loadStatic({ flavor: "mixamo" }, { skeleton: false });
    const asset = await loadStatic(options);
    expect(asset.format).toBe(format);
    expect(meshesOf(asset.template).some((m) => (m as THREE.SkinnedMesh).isSkinnedMesh)).toBe(
      false,
    );
    // Same generated humanoid, same stored (rest) pose: the same size as the skin-less statue.
    asset.size.forEach((side, axis) => expect(side).toBeCloseTo(statue.size[axis] ?? 0, 3));
    statue.dispose();
    asset.dispose();
  });

  it("drops the file's lights and cameras, and refuses a file with nothing to draw", () => {
    const scene = new THREE.Group();
    scene.add(
      new THREE.PointLight(),
      new THREE.PerspectiveCamera(),
      new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)),
    );
    const prepared = prepareStaticScene(scene);
    const kinds: string[] = [];
    prepared.template.traverse((object) => kinds.push(object.type));
    expect(kinds).not.toContain("PointLight");
    expect(kinds).not.toContain("PerspectiveCamera");
    expect(prepared.size).toEqual([1, 2, 1]);
    expect(prepared.triangles).toBe(12);

    const empty = new THREE.Group();
    empty.add(new THREE.DirectionalLight());
    expect(() => prepareStaticScene(empty)).toThrow(ModelImportError);
    expect(() => prepareStaticScene(new THREE.Group())).toThrow(/no visible shapes/);
  });
});
