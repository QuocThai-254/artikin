import { describe, expect, it } from "vitest";
import { FINE_SCALE_RATE, SCALE_REACH_PX, formatMeters, scaleDragSize, startScaleDrag } from "./uniform-scale";

const LIMITS = { min: 0.3, max: 60 };

describe("uniform scale drag (SCALE-04)", () => {
  // A 1.75 m figure 200 px tall on screen: pivot at its feet, handle above its head.
  const drag = startScaleDrag(1.75, [400, 500], [400, 300], [402, 298]);

  it("follows the pointer one to one at first, then compounds", () => {
    expect(scaleDragSize(drag, [402, 298], LIMITS)).toBe(1.75);
    // 2 px up: the 200 px tall figure grows by about 2 px.
    const grown = scaleDragSize(drag, [402, 296], LIMITS);
    expect((grown / 1.75) * 200 - 200).toBeCloseTo(2, 1);
    expect(scaleDragSize(drag, [402, 98], LIMITS)).toBeCloseTo(1.75 * Math.E, 9);
    expect(scaleDragSize(drag, [402, 498], LIMITS)).toBeCloseTo(1.75 / Math.E, 9);
    // Sideways moves don't resize.
    expect(scaleDragSize(drag, [602, 298], LIMITS)).toBe(1.75);
  });

  it("takes fine steps with Shift and rounds to two significant digits with Ctrl", () => {
    expect(scaleDragSize(drag, [402, 98], { ...LIMITS, fine: true })).toBeCloseTo(1.75 * Math.exp(FINE_SCALE_RATE), 9);
    expect(scaleDragSize(drag, [402, 296], { ...LIMITS, snap: true })).toBe(1.8);
    expect(scaleDragSize(drag, [402, 98], { ...LIMITS, snap: true })).toBe(4.8);
  });

  it("stays within the limits, also for huge or invalid moves", () => {
    expect(scaleDragSize(drag, [402, -1e6], LIMITS)).toBe(60);
    expect(scaleDragSize(drag, [402, 1e6], LIMITS)).toBe(0.3);
    expect(scaleDragSize(drag, [402, Number.NaN], LIMITS)).toBe(0.3);
  });

  it("grows upward when the handle sits on the pivot, at a bounded rate", () => {
    const fromAbove = startScaleDrag(10, [300, 300], [300, 300.5], [300, 300]);
    expect(fromAbove.direction).toEqual([0, -1]);
    expect(fromAbove.reach).toBe(SCALE_REACH_PX.min);
    expect(scaleDragSize(fromAbove, [300, 300 - SCALE_REACH_PX.min], LIMITS)).toBeCloseTo(10 * Math.E, 9);
    const huge = startScaleDrag(10, [300, 2000], [300, 0], [300, 0]);
    expect(huge.reach).toBe(SCALE_REACH_PX.max);
  });

  it("formats the readout with three significant digits", () => {
    expect(formatMeters(24.568)).toBe("24.6 m");
    expect(formatMeters(1.75)).toBe("1.75 m");
    expect(formatMeters(60)).toBe("60 m");
    expect(formatMeters(0.3)).toBe("0.3 m");
  });
});
