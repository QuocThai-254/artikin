import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";

import { armPickRaycast, installPropPickArming, isPropPickArmed } from "./prop-picking";

let uninstall: (() => void) | null = null;

afterEach(() => {
  uninstall?.();
  uninstall = null;
  document.body.replaceChildren();
});

function element(): HTMLDivElement {
  const el = document.createElement("div");
  document.body.append(el);
  return el;
}

describe("static model picking (ADR-074)", () => {
  it("is armed only while a press, release or click is being dispatched", () => {
    uninstall = installPropPickArming();
    const el = element();
    const during: Record<string, boolean> = {};
    for (const type of ["pointerdown", "pointermove", "pointerup", "click", "wheel"]) {
      el.addEventListener(type, () => {
        during[type] = isPropPickArmed();
      });
      el.dispatchEvent(new Event(type, { bubbles: true }));
      expect(isPropPickArmed(), `after ${type}`).toBe(false);
    }
    expect(during).toEqual({
      pointerdown: true,
      pointermove: false,
      pointerup: true,
      click: true,
      wheel: false,
    });
  });

  it("disarms by the next task when a handler stops the event", async () => {
    uninstall = installPropPickArming();
    const el = element();
    el.addEventListener("pointerdown", (e) => e.stopPropagation());
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(isPropPickArmed()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isPropPickArmed()).toBe(false);
  });

  it("lets a mesh be hit only then", () => {
    uninstall = installPropPickArming();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    mesh.updateMatrixWorld();
    armPickRaycast(mesh);
    const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(raycaster.intersectObject(mesh)).toEqual([]);
    const el = element();
    let hits = 0;
    el.addEventListener("click", () => {
      hits = raycaster.intersectObject(mesh).length;
    });
    el.dispatchEvent(new Event("click", { bubbles: true }));
    expect(hits).toBeGreaterThan(0);
    expect(raycaster.intersectObject(mesh)).toEqual([]);
  });
});
