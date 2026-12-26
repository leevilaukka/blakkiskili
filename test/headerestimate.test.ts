// The estimate in the website's header (web/src/lib/ui/headerestimate-core.ts).

import { describe, expect, test } from "bun:test";
import { estimateFeed, inHeader, STALE_MS } from "../web/src/lib/ui/headerestimate-core.ts";

describe("where the header has the estimate", () => {
  test("every page while above zero; home only once its own has scrolled away", () => {
    expect(inHeader(0.76, "/log", false)).toBe(true);
    expect(inHeader(0.76, "/", false)).toBe(false);
    expect(inHeader(0.76, "/", true)).toBe(true);
  });
  test("not when unknown, at 0,00, or on a year review", () => {
    expect(inHeader(null, "/log", false)).toBe(false);
    expect(inHeader(0, "/log", false)).toBe(false);
    expect(inHeader(0.004, "/log", false)).toBe(false);
    expect(inHeader(0.76, "/year", false)).toBe(false);
    expect(inHeader(0.76, "/groups/abc/year", false)).toBe(false);
  });
});

function setup() {
  const s = { now: 1_000_000, shown: null as number | null, asks: [] as { resolve: (n: number) => void; reject: () => void }[], kept: [] as number[] };
  const feed = estimateFeed({
    ask: () => new Promise((resolve, reject) => s.asks.push({ resolve: (n) => resolve({ permille: n, keep: () => s.kept.push(n) }), reject: () => reject(new Error("offline")) })),
    set: (n) => (s.shown = n),
    now: () => s.now,
  });
  return { s, feed };
}

describe("keeping it up to date", () => {
  test("an answer asked for before a drink never replaces the one after it", async () => {
    const { s, feed } = setup();
    const before = feed.refresh();
    const after = feed.refresh();
    s.asks[1]!.resolve(0.9);
    await after;
    s.asks[0]!.resolve(0.5);
    await before;
    expect(s.shown).toBe(0.9);
    expect(s.kept).toEqual([0.9]);
  });
  test("nor one the page got itself, nor another account's", async () => {
    const { s, feed } = setup();
    const a = feed.refresh();
    feed.take(0.7);
    s.asks[0]!.resolve(0.5);
    await a;
    expect(s.shown).toBe(0.7);
    const b = feed.refresh();
    feed.reset();
    s.asks[1]!.resolve(0.5);
    await b;
    expect(s.shown).toBeNull();
    expect(s.kept).toEqual([]);
  });
  test("a page change asks only for an older number", () => {
    const { s, feed } = setup();
    feed.take(0.7);
    void feed.refresh(10_000);
    expect(s.asks.length).toBe(0);
    s.now += 10_001;
    void feed.refresh(10_000);
    expect(s.asks.length).toBe(1);
  });
  test("offline the number stays a while, then goes", async () => {
    const { s, feed } = setup();
    feed.take(0.7);
    s.now += 60_000;
    const a = feed.refresh();
    s.asks[0]!.reject();
    await a;
    expect(s.shown).toBe(0.7);
    s.now += STALE_MS;
    void feed.refresh();
    expect(s.shown).toBeNull();
  });
});
