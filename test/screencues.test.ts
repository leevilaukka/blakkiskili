// When an event screen makes a sound (web/src/lib/screen/screencues.ts); the sounds themselves need a browser.
import { describe, expect, test } from "bun:test";
import { countdownCue, drankBetween } from "../web/src/lib/screen/screencues.ts";

const m = (name: string, standardDrinks12h: number) => ({ name, standardDrinks12h });

describe("a drink's clink", () => {
  test("when someone's drinks grow, not when they wear off or nothing changed", () => {
    expect(drankBetween([m("a", 1), m("b", 0)], [m("a", 1), m("b", 1)])).toBe(true);
    expect(drankBetween([m("a", 3), m("b", 0)], [m("a", 1), m("b", 1)])).toBe(true); // another's old ones fell off
    expect(drankBetween([m("a", 2), m("b", 1)], [m("b", 1), m("a", 1)])).toBe(false);
    expect(drankBetween([], [])).toBe(false);
  });
  test("not when people come, go or change how they are shown", () => {
    expect(drankBetween([m("a", 1)], [m("a", 1), m("b", 4)])).toBe(false);
    expect(drankBetween([m("a", 1), m("b", 4)], [m("a", 1)])).toBe(false);
    expect(drankBetween([m("a", 1), m("b", 4)], [m("a", 1), m("Nimetön 1", 4)])).toBe(false);
  });
  test("two people of the same name count together", () => {
    expect(drankBetween([m("a", 1), m("a", 2)], [m("a", 2), m("a", 1)])).toBe(false);
    expect(drankBetween([m("a", 1), m("a", 2)], [m("a", 2), m("a", 2)])).toBe(true);
  });
});

describe("a countdown's sounds", () => {
  const none = { year: null, event: null };
  const event = (seconds: number) => ({ year: null, event: { seconds } });
  test("the event's last ten seconds, once each, and its start", () => {
    expect(countdownCue(event(12), event(11))).toBeNull();
    expect(countdownCue(event(11), event(10))).toEqual({ tick: 10 });
    expect(countdownCue(event(10), event(10))).toBeNull();
    expect(countdownCue(event(1), none)).toBe("begins");
    expect(countdownCue(event(300), none)).toBeNull(); // removed
    expect(countdownCue(none, { year: null, event: { h: 3, m: 0 } })).toBeNull();
  });
  test("New Year goes before an event at midnight", () => {
    const at = (left: number) => ({ year: { phase: "final" as const, left }, event: { seconds: left } });
    expect(countdownCue(at(4), at(3))).toEqual({ tick: 3 });
    expect(countdownCue(at(1), { year: { phase: "new", year: 2027 }, event: null })).toBe("midnight");
    expect(countdownCue(none, { year: { phase: "new", year: 2027 }, event: null })).toBeNull(); // opened after midnight
  });
});
