import type * as THREE from "three";

import type { Vec3 } from "@/lib/scene";

const DEG = Math.PI / 180;

/**
 * Height of a static model's lowest vertex relative to its pivot (the template's origin, its
 * bounding box's bottom centre), once turned by `rotation` (degrees, order YXZ, as
 * `PropTransform.rotation`) and scaled. "Drop to floor" lifts the model by minus this value.
 *
 * Plain arithmetic on the template's own matrices and attributes: no three.js import, so the
 * properties panel stays out of the 3D chunk. Morph targets are not applied.
 */
export function lowestPointOf(
  template: THREE.Object3D,
  scale: number,
  rotation: Readonly<Vec3>,
): number {
  const x = rotation[0] * DEG;
  const z = rotation[2] * DEG;
  // Height row of Ry · Rx · Rz (the yaw drops out).
  const r0 = Math.cos(x) * Math.sin(z);
  const r1 = Math.cos(x) * Math.cos(z);
  const r2 = -Math.sin(x);
  let lowest = Infinity;
  template.updateMatrixWorld(true);
  template.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const position = mesh.geometry.getAttribute("position");
    if (!position) return;
    // y' = r · (M v): the row r · M once per mesh, then one dot product per vertex (column-major M).
    const e = mesh.matrixWorld.elements;
    const a = r0 * e[0] + r1 * e[1] + r2 * e[2];
    const b = r0 * e[4] + r1 * e[5] + r2 * e[6];
    const c = r0 * e[8] + r1 * e[9] + r2 * e[10];
    const t = r0 * e[12] + r1 * e[13] + r2 * e[14];
    for (let i = 0; i < position.count; i++) {
      const y = a * position.getX(i) + b * position.getY(i) + c * position.getZ(i) + t;
      if (y < lowest) lowest = y;
    }
  });
  return Number.isFinite(lowest) ? lowest * scale : 0;
}
