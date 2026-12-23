import { describe, expect, it } from "vite-plus/test";

import { createDots, stepDots } from "./sendDots.logic";

function settle(dots: ReturnType<typeof createDots>, pointer: { x: number; y: number } | null) {
  for (let frame = 0; frame < 400; frame++) {
    if (!stepDots(dots, pointer)) return frame;
  }
  return null;
}

describe("sendDots", () => {
  it("parts around the pointer, then comes home and stops drawing", () => {
    const dots = createDots(120, 56, 10);
    const pointer = { x: 60, y: 28 };
    const nearest = () =>
      Math.min(
        ...Array.from(dots.x, (x, index) => Math.hypot(x - pointer.x, dots.y[index]! - pointer.y)),
      );

    expect(stepDots(dots, null)).toBe(false);
    expect(settle(dots, pointer)).not.toBeNull();
    expect(nearest()).toBeGreaterThan(8);
    expect(settle(dots, null)).not.toBeNull();
    expect(dots.x).toEqual(dots.homeX);
    expect(dots.y).toEqual(dots.homeY);
  });

  it("burns brightest on the rim", () => {
    const dots = createDots(120, 56, 10);
    const lightAt = (x: number, y: number) => {
      let best = 0;
      for (let index = 1; index < dots.count; index++) {
        const distance = (i: number) => Math.hypot(dots.homeX[i]! - x, dots.homeY[i]! - y);
        if (distance(index) < distance(best)) best = index;
      }
      return dots.light[best]!;
    };
    expect(lightAt(60, 10)).toBeGreaterThan(lightAt(60, 28) * 3);
  });
});
