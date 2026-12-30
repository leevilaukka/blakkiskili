// The website's New Year look: its days, the greeting at midnight, and where its fireworks may go.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { clearOf, KINDS, lightAt, near, nextBurst, random, roomFor } from "../web/src/lib/ui/fireworks-core.ts";
import { isNewYear, newYearOf, NIGHT, untilNextLook, yearToGreet } from "../web/src/lib/ui/newyearlook.ts";

// The device's own time zone, whichever the tests run in.
const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).getTime();
const midnight = at(2027, 1, 1);

describe("the New Year look", () => {
  test("lasts December 31 and January 1", () => {
    expect(isNewYear(at(2026, 12, 31) - 1)).toBe(false);
    expect(isNewYear(at(2026, 12, 31))).toBe(true);
    expect(isNewYear(at(2027, 1, 2) - 1)).toBe(true);
    expect(isNewYear(at(2027, 1, 2))).toBe(false);
    expect(isNewYear(at(2027, 1, 31))).toBe(false);
    expect(isNewYear(at(2026, 12, 1))).toBe(false);
  });

  test("greets only a page that was open as the year changed, within a minute", () => {
    expect(yearToGreet(midnight - 1, midnight - 60_000)).toBeNull();
    expect(yearToGreet(midnight, midnight - 1)).toBe(2027);
    expect(yearToGreet(midnight + 59_000, midnight - 5000)).toBe(2027);
    expect(yearToGreet(midnight + 60_000, midnight - 5000)).toBeNull();
    expect(yearToGreet(midnight + 1000, midnight)).toBeNull(); // opened after it, or greeted already
  });

  test("celebrates the coming year on the eve", () => {
    expect(newYearOf(midnight - 1)).toBe(2027);
    expect(newYearOf(midnight)).toBe(2027);
  });

  test("the show's fireworks open, stay and go out, inside the window", () => {
    expect([lightAt(0, 500), lightAt(1750, 500), lightAt(2200, 500), lightAt(2650, 500)]).toEqual([1, 1, 0.5, 0]);
    const rnd = random(3);
    for (let i = 0; i < 200; i++) {
      const b = nextBurst(rnd, 390, 844, 5, KINDS[i % KINDS.length]!);
      expect(b.x > 0 && b.x < 390 && b.y > 0 && b.y < 844 && b.r > 0 && !!b.color).toBe(true);
    }
  });

  test("a picture gets a place of its own, or none", () => {
    const rnd = random(3);
    const year = { left: 0, right: 390, top: 200, bottom: 330 };
    for (let i = 0; i < 200; i++) {
      const at = roomFor(rnd, 390, 844, 100, [year]);
      if (at) expect(near(at.x, at.y, year)).toBeGreaterThan(50);
    }
    expect(roomFor(rnd, 390, 844, 100, [{ left: 0, right: 390, top: 0, bottom: 844 }])).toBeNull();
  });

  test("looks again at midnight, and at least every ten minutes", () => {
    expect(untilNextLook(midnight - 1500)).toBe(1500);
    expect(untilNextLook(midnight)).toBe(600_000);
  });

  test("app.css and app.html have the same night", () => {
    expect(readFileSync("web/src/app.css", "utf8")).toContain(`--color-night: ${NIGHT};`);
    expect(readFileSync("web/src/app.html", "utf8")).toContain(`night ? "${NIGHT}"`);
  });

  test("app.html's script picks the same days", () => {
    const pattern = /var night = \/(.+?)\/\.test/.exec(readFileSync("web/src/app.html", "utf8"))![1]!;
    for (let t = at(2026, 1, 1, 12); t < at(2027, 2, 1); t += 86_400_000) {
      const d = new Date(t);
      expect(new RegExp(pattern).test(`${d.getMonth()}-${d.getDate()}`)).toBe(isNewYear(t));
    }
  });

  test("fireworks keep clear of text and the header", () => {
    const text = { left: 0, top: 80, right: 200, bottom: 150 };
    const burst = { x: 260, y: 120, r: 90, color: "#ffffff", at: 0 };
    const [smaller] = clearOf([burst], [text], [], 60);
    expect(smaller!.r).toBeLessThan(near(260, 120, text));
    expect(clearOf([{ ...burst, kind: "willow" }], [text], [], 60)[0]!.r).toBeLessThan(smaller!.r); // it droops further
    expect(clearOf([{ ...burst, x: 100 }], [text], [], 60)).toEqual([]);
    expect(clearOf([{ ...burst, y: 70 }], [], [], 60)).toEqual([]);
    expect(clearOf([{ ...burst, x: 600, y: 300 }], [text], [], 60)[0]!.r).toBe(90);
    expect(clearOf([burst], [], [{ left: 265, top: 100, right: 300, bottom: 140 }], 60)).toEqual([]); // under a button
  });
});
