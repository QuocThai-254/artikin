"use client";

/**
 * Picking for static models (ADR-074). R3F raycasts every interactive object on every pointer move
 * (hover). A heavy file can have hundreds of thousands of triangles, so its meshes only answer the
 * events that select or drag: press, release and the click family, and only while such an event is
 * being dispatched. A capture-phase listener on the window arms picking before R3F handles the
 * event; a bubble-phase one disarms it afterwards (a timer does it if a handler stopped the event).
 * Other raycasts, e.g. moves, never meet static models, so they have no hover highlight.
 */

import * as THREE from "three";

const PICK_EVENTS = ["pointerdown", "pointerup", "click", "dblclick", "contextmenu"] as const;
const NEVER_PICK = ["pointermove", "wheel"] as const;

let armed = false;
let installs = 0;
let target: Window | null = null;
let disarmTimer: ReturnType<typeof setTimeout> | null = null;

function arm() {
  armed = true;
  disarmTimer ??= setTimeout(disarm, 0);
}

function disarm() {
  armed = false;
  if (disarmTimer !== null) clearTimeout(disarmTimer);
  disarmTimer = null;
}

/** Starts watching pointer events (once per page; reference-counted). Returns the uninstaller. */
export function installPropPickArming(win: Window = window): () => void {
  if (installs++ === 0) {
    target = win;
    for (const type of PICK_EVENTS) {
      win.addEventListener(type, arm, { capture: true, passive: true });
      win.addEventListener(type, disarm, { passive: true });
    }
    for (const type of NEVER_PICK)
      win.addEventListener(type, disarm, { capture: true, passive: true });
  }
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--installs > 0 || !target) return;
    for (const type of PICK_EVENTS) {
      target.removeEventListener(type, arm, { capture: true });
      target.removeEventListener(type, disarm);
    }
    for (const type of NEVER_PICK) target.removeEventListener(type, disarm, { capture: true });
    target = null;
    disarm();
  };
}

/** Whether the event being handled may pick static models (exported for tests). */
export function isPropPickArmed(): boolean {
  return armed;
}

/** Gives a mesh three's exact raycast, but only while picking is armed. */
export function armPickRaycast(mesh: THREE.Mesh): void {
  mesh.raycast = function raycast(raycaster, intersects) {
    if (armed) THREE.Mesh.prototype.raycast.call(this, raycaster, intersects);
  };
}
