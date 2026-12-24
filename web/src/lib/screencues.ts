// When an event screen or a cast makes a sound (screensound.ts plays them). No browser APIs, so bun tests it.

import type { ScreenView } from "#shared/api.ts";
import type { screenCountdown } from "./countdown.ts";
import type { NewYear } from "./newyear.ts";

const FINAL_S = 10;

export type Members = readonly Pick<ScreenView["members"][number], "name" | "standardDrinks12h">[];
export type Count = ReturnType<typeof screenCountdown>;
export type Cue = { tick: number } | "midnight" | "begins";

/**
 * Whether someone on the screen logged a drink between two updates: their last 12 hours grew. Not
 * when the people changed: someone who joined brought their drinks along, and "Nimetön 2" may be
 * another one now.
 */
export function drankBetween(before: Members, after: Members): boolean {
  const sums = (list: Members) => {
    const by = new Map<string, number>();
    for (const m of list) by.set(m.name, (by.get(m.name) ?? 0) + m.standardDrinks12h);
    return by;
  };
  if (before.length !== after.length) return false;
  const was = sums(before);
  const is = [...sums(after)];
  return is.length === was.size && is.every(([name]) => was.has(name)) && is.some(([name, n]) => n > was.get(name)! + 0.05);
}

/** What the countdowns sound now, having shown `was` a moment ago. New Year's goes first. */
export function countdownCue(was: { year: NewYear | null; event: Count }, now: { year: NewYear | null; event: Count }): Cue | null {
  if (now.year?.phase === "new") return was.year?.phase === "final" ? "midnight" : null;
  if (now.year?.phase === "final") return was.year?.phase === "final" && was.year.left === now.year.left ? null : { tick: now.year.left };
  const [before, left] = [was.event, now.event].map((c) => (c && "seconds" in c ? c.seconds : null));
  if (left != null) return left <= FINAL_S && left !== before ? { tick: left } : null;
  // gone from its last seconds: it began (moved or removed, it would go from anywhere)
  return now.event === null && before != null && before <= 2 ? "begins" : null;
}
