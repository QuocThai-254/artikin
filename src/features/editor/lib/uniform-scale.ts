/**
 * Uniform scale drag (ARCHITECTURE §9.5): the math behind `UniformScaleHandle`. Pure; screen values
 * are CSS pixels with y pointing down.
 */

export type ScreenPoint = readonly [number, number];

/** The pivot–handle distance is clamped to this range (px) before it sets the drag's rate. */
export const SCALE_REACH_PX = { min: 60, max: 360 } as const;
/** Shift: fine steps at a quarter of the rate. */
export const FINE_SCALE_RATE = 0.25;

export interface ScaleDrag {
  /** Size (m) when the drag started. */
  size: number;
  /** Unit screen direction that grows the object. */
  direction: ScreenPoint;
  /** Pixels per factor e. */
  reach: number;
  /** Pointer position when the drag started. */
  start: ScreenPoint;
}

/**
 * Starts a drag of a handle shown at `handle` for an object that scales about `pivot` (screen points).
 * Dragging away from the pivot grows it (straight up when the two overlap, e.g. seen from above).
 */
export function startScaleDrag(size: number, pivot: ScreenPoint, handle: ScreenPoint, pointer: ScreenPoint): ScaleDrag {
  const dx = handle[0] - pivot[0];
  const dy = handle[1] - pivot[1];
  const length = Math.hypot(dx, dy);
  const usable = Number.isFinite(length) && length >= 1;
  const direction: ScreenPoint = usable ? [dx / length, dy / length] : [0, -1];
  const reach = Math.min(SCALE_REACH_PX.max, Math.max(SCALE_REACH_PX.min, usable ? length : SCALE_REACH_PX.min));
  return { size, direction, reach, start: pointer };
}

export interface ScaleDragOptions {
  /** Fine steps (Shift). */
  fine?: boolean;
  /** Round to two significant digits (Ctrl / ⌘). */
  snap?: boolean;
  min: number;
  max: number;
}

/**
 * The size for the pointer at `pointer`: `size · e^(along / reach)`, where `along` is how far the
 * pointer moved in the grow direction. At first the handle follows the pointer one to one (the
 * object's screen extent grows by as many pixels as the pointer moved); each further `reach` pixels
 * multiply the size by e, so a 0.3 m → 60 m change fits in a couple of drags.
 */
export function scaleDragSize(drag: ScaleDrag, pointer: ScreenPoint, options: ScaleDragOptions): number {
  const along = (pointer[0] - drag.start[0]) * drag.direction[0] + (pointer[1] - drag.start[1]) * drag.direction[1];
  const rate = options.fine ? FINE_SCALE_RATE : 1;
  let size = drag.size * Math.exp((along * rate) / drag.reach);
  if (!Number.isFinite(size)) size = along > 0 ? options.max : options.min;
  if (options.snap) size = Number(size.toPrecision(2));
  return Math.min(options.max, Math.max(options.min, size));
}

/** A size for the drag readout: three significant digits, e.g. "0.452 m", "1.75 m", "24.6 m". */
export function formatMeters(size: number): string {
  return `${Number(size.toPrecision(3))} m`;
}
