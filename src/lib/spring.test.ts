import { describe, expect, it } from "vitest";

import { Spring } from "./spring";

describe("Spring", () => {
  it("overshoots, then settles exactly on its target", () => {
    const s = new Spring(0);
    s.target = 100;
    let peak = 0;
    let frames = 0;
    while (s.step(1 / 60) && frames++ < 600) peak = Math.max(peak, s.x);
    expect(peak).toBeGreaterThan(105);
    expect(s.x).toBe(100);
    expect(frames).toBeLessThan(180);
  });

  it("stays stable on slow frames", () => {
    const s = new Spring(0, 520, 22);
    s.target = 50;
    for (let i = 0; i < 200; i++) s.step(0.04);
    expect(s.x).toBe(50);
  });
});
