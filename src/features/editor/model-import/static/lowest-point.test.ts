import * as THREE from "three";
import { describe, expect, it } from "vitest";

import { propLowestPoint } from "@/lib/model-import/static-model";
import type { Vec3 } from "@/lib/scene";
import { lowestPointOf } from "./lowest-point";
import { prepareStaticScene } from "./load-static-model";

describe("lowestPointOf (ADR-074)", () => {
  it("is exact on the model's vertices: a box's corners are its bounding box", () => {
    const scene = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.8, 0.4));
    box.position.set(3, 7, -2); // anywhere in the file: the template is grounded and centred
    scene.add(box);
    const { template, size } = prepareStaticScene(scene);
    for (const rotation of [
      [0, 0, 0],
      [90, 0, 0],
      [-30, 40, 20],
      [10, -170, -75],
    ] as Vec3[]) {
      for (const scale of [1, 0.01, 2.5]) {
        expect(lowestPointOf(template, scale, rotation)).toBeCloseTo(
          propLowestPoint(size, scale, rotation),
          9,
        );
      }
    }
  });

  it("follows the shape, not its bounding box, once tilted", () => {
    // A thin diagonal stick: its bounding box's corners reach lower than the stick itself.
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 0, 0, 0, 0.01], 3),
    );
    const scene = new THREE.Group();
    scene.add(new THREE.Mesh(geometry));
    const { template, size } = prepareStaticScene(scene);
    // Rolled by -45° the stick lies level, half a diagonal above its pivot; the box's lowest
    // corner (an empty one) dips as far below it.
    const rotation: Vec3 = [0, 0, -45];
    expect(lowestPointOf(template, 1, rotation)).toBeCloseTo(Math.SQRT1_2 / 2, 6);
    expect(propLowestPoint(size, 1, rotation)).toBeCloseTo(-Math.SQRT1_2 / 2, 6);
    expect(lowestPointOf(template, 1, [0, 0, 0])).toBeCloseTo(0, 9);
  });
});
