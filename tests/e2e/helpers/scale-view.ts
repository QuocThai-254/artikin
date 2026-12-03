import { expect, type Page } from "@playwright/test";

import { projectTarget, type ProjectTarget } from "./artikin";
import { type EditorPage, setSwitch } from "./editor";
import type { Region } from "./pixels";

/**
 * View checks for scenes of very different sizes (ADR-075, ARCHITECTURE §9.14; TEST_PLAN §4.29). A
 * figure's silhouette comes from two screenshots, the figure shown and hidden, with the floor, the
 * grid and the shadows off; other screenshot pairs are then compared inside and around it.
 */

export interface SilhouetteShots {
  /** The figure shown and hidden, everything else the same. */
  shown: Buffer;
  hidden: Buffer;
  /** The pair compared inside and around the silhouette (grid on / off, shadows on / off). */
  a: Buffer;
  b: Buffer;
}

export interface SilhouetteMetrics {
  /** Pixels of the figure. */
  silhouette: number;
  /** Lowest silhouette row (canvas pixels), -1 without a silhouette. */
  lowestRow: number;
  /** Pixels at least 1 px inside the silhouette that differ between `a` and `b`. */
  changedInside: number;
  /** Tallest run (px) of such pixels going up from the silhouette's lower edge in any column. */
  bottomBand: number;
  /** Changed pixels inside the silhouette that are not in those runs. */
  changedAbove: number;
  /** Pixels at least 2 px outside the silhouette that are darker in `a` than in `b`. */
  darkenedOutside: number;
  /** Smallest distance (px) from the silhouette's floor contact to such a pixel; -1 when there is none. */
  contactGap: number;
  /** The floor-contact pixels' bounding box (canvas pixels of the region), or null. */
  contactBox: { left: number; right: number; top: number; bottom: number } | null;
  /** Up to 12 changed pixels inside the silhouette, outside the bottom runs (x, y in the region). */
  changedSamples: Array<[number, number]>;
  /** 90th percentile of the luma drop of the darkened pixels within 120 px of the floor contact (0 without any). */
  shadowDepth: number;
  /** The same within 12 px of the floor contact: how dark the shadow is where it meets the feet. */
  contactDepth: number;
}

export interface SilhouetteOptions {
  /** Only this part of the screenshots (canvas pixels). */
  region?: Region;
  /** RGB distance (sum of channels) that counts as the figure. */
  maskThreshold?: number;
  /** Luma difference that counts as changed. */
  changeThreshold?: number;
  /** Luma drop that counts as darkened. */
  darkThreshold?: number;
  /** Columns whose silhouette ends within this share of its height above the lowest row are floor contact. */
  contactShare?: number;
}

export function silhouetteMetrics(
  page: Page,
  shots: SilhouetteShots,
  options: SilhouetteOptions = {},
): Promise<SilhouetteMetrics> {
  const settings = {
    region: options.region ?? null,
    maskThreshold: options.maskThreshold ?? 30,
    changeThreshold: options.changeThreshold ?? 10,
    darkThreshold: options.darkThreshold ?? 6,
    contactShare: options.contactShare ?? 0.06,
  };
  return page.evaluate(
    async ({ images, settings: s }) => {
      async function read(base64: string) {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("2D canvas unavailable");
        context.drawImage(bitmap, 0, 0);
        const r = s.region ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height };
        return {
          data: context.getImageData(r.x, r.y, r.width, r.height).data,
          w: r.width,
          h: r.height,
        };
      }
      const [shown, hidden, a, b] = await Promise.all(images.map(read));
      if (!shown || !hidden || !a || !b) throw new Error("four screenshots expected");
      const { w, h } = shown;
      const n = w * h;
      const ch = (d: Uint8ClampedArray, i: number, c: number) => d[i * 4 + c] ?? 0;
      const luma = (d: Uint8ClampedArray, i: number) =>
        0.2126 * ch(d, i, 0) + 0.7152 * ch(d, i, 1) + 0.0722 * ch(d, i, 2);
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) {
        const distance =
          Math.abs(ch(shown.data, i, 0) - ch(hidden.data, i, 0)) +
          Math.abs(ch(shown.data, i, 1) - ch(hidden.data, i, 1)) +
          Math.abs(ch(shown.data, i, 2) - ch(hidden.data, i, 2));
        mask[i] = distance > s.maskThreshold ? 1 : 0;
      }
      const at = (m: Uint8Array, x: number, y: number) =>
        x >= 0 && y >= 0 && x < w && y < h ? (m[y * w + x] ?? 0) : 0;
      const near = (m: Uint8Array, x: number, y: number, radius: number) => {
        for (let dy = -radius; dy <= radius; dy += 1)
          for (let dx = -radius; dx <= radius; dx += 1) if (at(m, x + dx, y + dy)) return true;
        return false;
      };
      const changed = new Uint8Array(n);
      const darkened: Array<[number, number, number]> = [];
      let silhouette = 0;
      let changedInside = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x;
          const delta = luma(a.data, i) - luma(b.data, i);
          if (mask[i]) {
            silhouette += 1;
            const inner =
              at(mask, x - 1, y) && at(mask, x + 1, y) && at(mask, x, y - 1) && at(mask, x, y + 1);
            if (inner && Math.abs(delta) > s.changeThreshold) {
              changed[i] = 1;
              changedInside += 1;
            }
          } else if (delta < -s.darkThreshold && !near(mask, x, y, 1)) {
            darkened.push([x, y, -delta]);
          }
        }
      }
      const bottoms: number[] = [];
      let lowestRow = -1;
      let highestRow = h;
      for (let x = 0; x < w; x += 1) {
        let bottom = -1;
        for (let y = h - 1; y >= 0; y -= 1) {
          if (mask[y * w + x]) {
            bottom = y;
            break;
          }
        }
        for (let y = 0; y < highestRow; y += 1) {
          if (mask[y * w + x]) {
            highestRow = y;
            break;
          }
        }
        bottoms.push(bottom);
        lowestRow = Math.max(lowestRow, bottom);
      }
      const contactRows = Math.max(4, Math.round((lowestRow - highestRow) * s.contactShare));
      let bottomBand = 0;
      let inRuns = 0;
      const inRun = new Uint8Array(n);
      const contacts: Array<[number, number]> = [];
      bottoms.forEach((bottom, x) => {
        if (bottom < 0) return;
        if (bottom >= lowestRow - contactRows) contacts.push([x, bottom]);
        // The run starts on the first inner rows above the edge (antialiased edge rows allowed).
        let run = 0;
        let started = false;
        for (let y = bottom - 1; y >= 0 && mask[y * w + x]; y -= 1) {
          if (changed[y * w + x]) {
            started = true;
            run += 1;
            inRun[y * w + x] = 1;
          } else if (started || y < bottom - 2) {
            break;
          }
        }
        if (run > 0) {
          bottomBand = Math.max(bottomBand, run + 1);
          inRuns += run;
        }
      });
      const changedSamples: Array<[number, number]> = [];
      for (let i = 0; i < n && changedSamples.length < 12; i += 1) {
        if (changed[i] && !inRun[i]) changedSamples.push([i % w, Math.floor(i / w)]);
      }
      let contactGap = -1;
      let shadowDepth = 0;
      let contactDepth = 0;
      let contactBox: { left: number; right: number; top: number; bottom: number } | null = null;
      if (contacts.length > 0) {
        // Only darkened pixels near the contact can be the nearest ones worth measuring.
        const xs = contacts.map(([x]) => x);
        const ys = contacts.map(([, y]) => y);
        contactBox = {
          left: Math.min(...xs),
          right: Math.max(...xs),
          top: Math.min(...ys),
          bottom: Math.max(...ys),
        };
        const reach = 120;
        const candidates = darkened.filter(
          ([x, y]) =>
            x >= (contactBox?.left ?? 0) - reach &&
            x <= (contactBox?.right ?? 0) + reach &&
            y >= (contactBox?.top ?? 0) - reach &&
            y <= (contactBox?.bottom ?? 0) + reach,
        );
        const nearDrops: number[] = [];
        for (const [dx, dy, drop] of candidates) {
          let nearest = Number.POSITIVE_INFINITY;
          for (const [cx, cy] of contacts)
            nearest = Math.min(nearest, Math.hypot(dx - cx, dy - cy));
          if (contactGap < 0 || nearest < contactGap) contactGap = nearest;
          if (nearest <= 12) nearDrops.push(drop);
        }
        const percentile90 = (values: number[]) => {
          const sorted = [...values].sort((p, q) => p - q);
          return sorted.length > 0 ? (sorted[Math.floor(sorted.length * 0.9)] ?? 0) : 0;
        };
        shadowDepth = percentile90(candidates.map(([, , drop]) => drop));
        contactDepth = percentile90(nearDrops);
      }
      return {
        silhouette,
        lowestRow: lowestRow < 0 ? -1 : lowestRow + (s.region?.y ?? 0),
        changedInside,
        bottomBand,
        changedAbove: changedInside - inRuns,
        darkenedOutside: darkened.length,
        contactGap: contactGap < 0 ? -1 : Math.round(contactGap * 10) / 10,
        contactBox,
        changedSamples,
        shadowDepth: Math.round(shadowDepth * 10) / 10,
        contactDepth: Math.round(contactDepth * 10) / 10,
      };
    },
    {
      images: [shots.shown, shots.hidden, shots.a, shots.b].map((png) => png.toString("base64")),
      settings,
    },
  );
}

export interface TextureMetrics {
  /** Share of pixels darker in `a` than in `b` by more than 12 luma. */
  darkerRatio: number;
  /** Share of horizontally or vertically adjacent pixel pairs that differ by more than 16 luma, in `a` and in `b`. */
  edgesA: number;
  edgesB: number;
}

/**
 * Shadow acne shows as fine dark stripes over lit surfaces: many pixels darker with shadows on, and
 * many more sharp luma steps between neighbours than with shadows off.
 */
export function textureMetrics(
  page: Page,
  a: Buffer,
  b: Buffer,
  region: Region,
): Promise<TextureMetrics> {
  return page.evaluate(
    async ({ images, region: r }) => {
      async function read(base64: string) {
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("2D canvas unavailable");
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(r.x, r.y, r.width, r.height).data;
      }
      const [first, second] = await Promise.all(images.map(read));
      if (!first || !second) throw new Error("two screenshots expected");
      const luma = (d: Uint8ClampedArray, i: number) =>
        0.2126 * (d[i * 4] ?? 0) + 0.7152 * (d[i * 4 + 1] ?? 0) + 0.0722 * (d[i * 4 + 2] ?? 0);
      const edges = (d: Uint8ClampedArray) => {
        let count = 0;
        let pairs = 0;
        for (let y = 0; y < r.height; y += 1) {
          for (let x = 0; x < r.width; x += 1) {
            const i = y * r.width + x;
            if (x + 1 < r.width) {
              pairs += 1;
              if (Math.abs(luma(d, i) - luma(d, i + 1)) > 16) count += 1;
            }
            if (y + 1 < r.height) {
              pairs += 1;
              if (Math.abs(luma(d, i) - luma(d, i + r.width)) > 16) count += 1;
            }
          }
        }
        return pairs > 0 ? count / pairs : 0;
      };
      let darker = 0;
      const pixels = r.width * r.height;
      for (let i = 0; i < pixels; i += 1) if (luma(first, i) - luma(second, i) < -12) darker += 1;
      return { darkerRatio: darker / pixels, edgesA: edges(first), edgesB: edges(second) };
    },
    { images: [a.toString("base64"), b.toString("base64")], region },
  );
}

/** A square of the canvas around a screen point, clamped to the canvas. */
export async function regionAt(
  editor: EditorPage,
  point: { x: number; y: number },
  size: number,
): Promise<Region> {
  const box = await editor.canvasBox();
  const width = Math.min(size, Math.floor(box.width));
  const height = Math.min(size, Math.floor(box.height));
  const x = Math.round(point.x - box.x - width / 2);
  const y = Math.round(point.y - box.y - height / 2);
  return {
    x: Math.max(0, Math.min(Math.floor(box.width) - width, x)),
    y: Math.max(0, Math.min(Math.floor(box.height) - height, y)),
    width,
    height,
  };
}

/**
 * A screenshot of the 3D view for pixel comparisons: render on demand idle, toasts hidden. A toast
 * that closes between two shots would otherwise count as a change (it covers the canvas' lower right
 * corner, e.g. over a figure's silhouette).
 */
export async function viewShot(editor: EditorPage): Promise<Buffer> {
  await editor.waitForIdle();
  return editor.canvas.screenshot({
    style: "[data-sonner-toaster] { visibility: hidden !important; }",
  });
}

/** Waits until nothing (a toast, a panel) covers a page point of the 3D view, then returns it. */
export async function uncovered<P extends { x: number; y: number }>(
  page: Page,
  point: P,
): Promise<P> {
  await expect
    .poll(
      () =>
        page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === "CANVAS", {
          x: point.x,
          y: point.y,
        }),
      { message: "the point is on the 3D view", timeout: 15_000 },
    )
    .toBe(true);
  return point;
}

/** Shows or hides an outliner item (figure, bulb or static model) and waits for the document. */
export async function setItemVisible(
  editor: EditorPage,
  id: string,
  visible: boolean,
): Promise<void> {
  const toggle = editor.outlinerItem(id).getByTestId("outliner-item-visibility");
  // `aria-pressed` is true while the item is hidden.
  if ((await toggle.getAttribute("aria-pressed")) !== String(!visible)) await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", String(!visible));
  await editor.shortcut("Escape");
  await editor.waitForIdle();
}

/** Sets the floor and grid switches of the Scene panel. */
export async function setFloor(editor: EditorPage, floor: boolean, grid: boolean): Promise<void> {
  await setSwitch(editor.page.getByTestId("scene-floor-visible"), floor);
  await setSwitch(editor.page.getByTestId("scene-grid-visible"), grid);
  await expect
    .poll(async () => (await editor.getDocument()).environment.floor)
    .toMatchObject({ visible: floor, grid });
  await editor.waitForIdle();
}

/** Turns a bulb's shadow on or off through its panel, then clears the selection. */
export async function setCastShadow(
  editor: EditorPage,
  lightId: string,
  on: boolean,
): Promise<void> {
  await editor.selectInOutliner(lightId);
  await setSwitch(editor.page.getByTestId("light-cast-shadow"), on);
  await expect
    .poll(async () => (await editor.getDocument()).lights.find((l) => l.id === lightId)?.castShadow)
    .toBe(on);
  await editor.shortcut("Escape");
  await expect.poll(() => editor.getSelection()).toEqual({ kind: "none" });
  await editor.waitForIdle();
}

/** Inside the canvas with a margin (share of its size). */
export async function insideCanvas(
  editor: EditorPage,
  target: ProjectTarget,
  margin = 0.03,
): Promise<{ inside: boolean; where: string; visible: boolean }> {
  const point = await projectTarget(editor.page, target);
  expect(point, `project(${JSON.stringify(target)})`).not.toBeNull();
  const p = point ?? { x: 0, y: 0, visible: false };
  const box = await editor.canvasBox();
  const mx = box.width * margin;
  const my = box.height * margin;
  return {
    inside:
      p.x > box.x + mx &&
      p.x < box.x + box.width - mx &&
      p.y > box.y + my &&
      p.y < box.y + box.height - my,
    where: `${Math.round(p.x - box.x)},${Math.round(p.y - box.y)} of ${Math.round(box.width)}×${Math.round(box.height)}`,
    visible: p.visible,
  };
}
