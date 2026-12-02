import * as THREE from "three";

/**
 * Static models (ADR-074) are shown in the pose their file stores. Each skinned mesh is baked once,
 * when the file loads, into a plain mesh in that pose. Drawing it then needs no skinning, its bounds
 * are exact, and picking can use three's own mesh raycast.
 *
 * Positions use three.js's own skinning (`SkinnedMesh.getVertexPosition`, morph targets included).
 * Normals and tangents are skinned with the same matrices as three's skinning shader:
 * `bindMatrixInverse × Σ wᵢ (boneᵢ.matrixWorld × boneInverseᵢ) × bindMatrix`. Morph normals are not
 * applied. Returns the number of meshes baked.
 */
export function bakeSkinnedMeshes(root: THREE.Object3D): number {
  root.updateMatrixWorld(true);
  const skinned: THREE.SkinnedMesh[] = [];
  root.traverse((object) => {
    if ((object as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(object as THREE.SkinnedMesh);
  });
  const skeletons = new Set<THREE.Skeleton>();
  const replaced = new Set<THREE.BufferGeometry>();
  for (const mesh of skinned) {
    const baked = new THREE.Mesh(bakeGeometry(mesh), mesh.material);
    baked.name = mesh.name;
    baked.position.copy(mesh.position);
    baked.quaternion.copy(mesh.quaternion);
    baked.scale.copy(mesh.scale);
    baked.visible = mesh.visible;
    baked.renderOrder = mesh.renderOrder;
    baked.userData = { ...mesh.userData };
    mesh.parent?.add(baked);
    mesh.removeFromParent();
    if (mesh.skeleton) skeletons.add(mesh.skeleton);
    replaced.add(mesh.geometry);
  }
  // Free what nothing in the tree uses any more (a geometry may be shared by several nodes).
  const inUse = new Set<THREE.BufferGeometry>();
  root.traverse((object) => {
    const geometry = (object as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (geometry) inUse.add(geometry);
  });
  for (const geometry of replaced) if (!inUse.has(geometry)) geometry.dispose();
  for (const skeleton of skeletons) skeleton.dispose();
  root.updateMatrixWorld(true);
  return skinned.length;
}

const SKINNING_ATTRIBUTES = new Set(["skinIndex", "skinWeight", "position", "normal", "tangent"]);

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function bakeGeometry(mesh: THREE.SkinnedMesh): THREE.BufferGeometry {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  geometry.name = source.name;
  if (source.index) geometry.setIndex(source.index.clone());
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (!SKINNING_ATTRIBUTES.has(name)) geometry.setAttribute(name, attribute.clone());
  }
  for (const group of source.groups)
    geometry.addGroup(group.start, group.count, group.materialIndex);

  const position = source.getAttribute("position");
  const count = position.count;
  const skinIndex = source.getAttribute("skinIndex") as Attribute | undefined;
  const skinWeight = source.getAttribute("skinWeight") as Attribute | undefined;
  const skin = skinIndex && skinWeight && mesh.skeleton ? { skinIndex, skinWeight } : null;

  const positions = new Float32Array(count * 3);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    // Without skin attributes, only the morph targets apply (the base mesh method).
    if (skin) mesh.getVertexPosition(i, vertex);
    else THREE.Mesh.prototype.getVertexPosition.call(mesh, i, vertex);
    vertex.toArray(positions, i * 3);
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const normal = source.getAttribute("normal") as Attribute | undefined;
  const tangent = source.getAttribute("tangent") as Attribute | undefined;
  if (normal || tangent) {
    const directions = skin ? directionSkinner(mesh, skin.skinIndex, skin.skinWeight) : null;
    if (normal) geometry.setAttribute("normal", bakeDirections(normal, 3, directions));
    if (tangent) geometry.setAttribute("tangent", bakeDirections(tangent, 4, directions));
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

type DirectionSkinner = (
  index: number,
  x: number,
  y: number,
  z: number,
  out: THREE.Vector3,
) => THREE.Vector3;

/** Skins a direction of vertex `index` with the linear part of that vertex's skin matrix. */
function directionSkinner(
  mesh: THREE.SkinnedMesh,
  skinIndex: Attribute,
  skinWeight: Attribute,
): DirectionSkinner {
  const { bones, boneInverses } = mesh.skeleton;
  // bindMatrixInverse × (bone.matrixWorld × boneInverse) × bindMatrix, once per bone.
  const perBone = bones.map((bone, b) =>
    new THREE.Matrix4()
      .multiplyMatrices(
        mesh.bindMatrixInverse,
        new THREE.Matrix4().multiplyMatrices(
          bone.matrixWorld,
          boneInverses[b] ?? new THREE.Matrix4(),
        ),
      )
      .multiply(mesh.bindMatrix),
  );
  const m = new Float64Array(9);
  return (index, x, y, z, out) => {
    m.fill(0);
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.getComponent(index, k);
      if (weight === 0) continue;
      const e = perBone[skinIndex.getComponent(index, k)]?.elements;
      if (!e) continue;
      // Column-major 4×4: columns 0, 1 and 2 hold the linear part.
      m[0] += weight * e[0];
      m[1] += weight * e[1];
      m[2] += weight * e[2];
      m[3] += weight * e[4];
      m[4] += weight * e[5];
      m[5] += weight * e[6];
      m[6] += weight * e[8];
      m[7] += weight * e[9];
      m[8] += weight * e[10];
    }
    return out.set(
      m[0] * x + m[3] * y + m[6] * z,
      m[1] * x + m[4] * y + m[7] * z,
      m[2] * x + m[5] * y + m[8] * z,
    );
  };
}

function bakeDirections(
  attribute: Attribute,
  itemSize: 3 | 4,
  skin: DirectionSkinner | null,
): THREE.BufferAttribute {
  const count = attribute.count;
  const out = new Float32Array(count * itemSize);
  const direction = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const x = attribute.getX(i);
    const y = attribute.getY(i);
    const z = attribute.getZ(i);
    if (skin) skin(i, x, y, z, direction);
    else direction.set(x, y, z);
    if (direction.lengthSq() > 0) direction.normalize();
    direction.toArray(out, i * itemSize);
    if (itemSize === 4) out[i * 4 + 3] = attribute.getW(i);
  }
  return new THREE.BufferAttribute(out, itemSize);
}
