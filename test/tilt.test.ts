// The loading drinks stay level in a tilted phone (web/src/lib/ui/tilt.ts).

import { describe, expect, test } from "bun:test";
import { levelAngle, MAX_TILT, settled, slosh } from "../web/src/lib/ui/tilt-core.ts";

describe("a drink in a tilted phone", () => {
  test("upright it is level; turned one way, it leans the other", () => {
    expect(levelAngle(90, 0, 0)).toBeCloseTo(0);
    expect(levelAngle(60, 0, 0)).toBeCloseTo(0);
    expect(levelAngle(60, 12, 0)).toBeLessThan(-2); // the right edge down
    expect(levelAngle(60, -12, 0)).toBeCloseTo(-levelAngle(60, 12, 0));
  });

  test("on its side with the page turned along, it is level again", () => {
    expect(levelAngle(0, -80, 90)).toBeCloseTo(0);
    expect(levelAngle(0, 80, 270)).toBeCloseTo(0);
    expect(Math.abs(levelAngle(0, -80, 0))).toBe(MAX_TILT); // the rotation locked: as far as it goes
  });

  test("lying flat, a small wobble hardly moves it", () => {
    for (const gamma of [-1, 1]) expect(Math.abs(levelAngle(0, gamma, 0))).toBeLessThan(2);
  });

  test("it sloshes past level, never too far, and settles", () => {
    let s = { angle: 0, speed: 0 };
    let most = 0;
    for (let i = 0; i < 60 * 4; i++) {
      s = slosh(s, 12, 1 / 60);
      most = Math.max(most, s.angle);
    }
    expect(most).toBeGreaterThan(13);
    expect(most).toBeLessThanOrEqual(MAX_TILT);
    expect(settled(s, 12)).toBe(true);
  });
});
