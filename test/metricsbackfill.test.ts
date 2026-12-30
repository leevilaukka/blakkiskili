// The usage counts' history for Prometheus: src/ops/metricsbackfill.ts.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DAY_MS, HOUR_MS } from "../src/lib/units.ts";
import { backfill, RECENT_MS, STEP_MS } from "../src/ops/metricsbackfill.ts";
import { setup, tg } from "./helpers.ts";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const END = NOW - RECENT_MS;

function world() {
  const s = setup();
  const { db } = s.services.deps;
  const account = (n: number, at: number) => {
    const { id } = s.services.accounts.register(tg(n), { name: "Alice", weight: 80, height: 180, gender: "mies" }).profile;
    // created_at as an import from the original bot leaves it: it mustn't count
    db.query("UPDATE users SET accepted_terms_at = ?1, created_at = ?1 - 86400000000 WHERE id = ?2").run(at, id);
    return id;
  };
  const group = (owner: string, at: number) => {
    const { id } = s.services.groups.createWeb(owner, "Salainen") as { id: string };
    db.query("UPDATE groups SET created_at = ? WHERE id = ?").run(at, id);
    return id;
  };
  const lines = (days = 365, now = NOW) => [...backfill(db, { now, days, instance: "a:1", job: "blakkiskili" })];
  /** A series' values by the hours before the end. */
  const at = (all: string[], name: string, labels: string, hours: number) =>
    Number(all.find((l) => l.startsWith(`${name}{instance="a:1",job="blakkiskili"${labels}} `) && l.endsWith(` ${(END - hours * HOUR_MS) / 1000}`))?.split(" ")[1]);
  return { ...s, account, group, lines, at };
}

describe("the usage counts' history", () => {
  test("at each moment what there was by then, and drinks and their drinkers go out of the window again", () => {
    const w = world();
    const a = w.account(1, END - 40 * DAY_MS);
    const b = w.account(2, END - 10 * DAY_MS);
    w.group(a, END - 5 * DAY_MS);
    for (const h of [100, 99, 2]) w.services.drinks.add(a, 12_000, "Kotiviini", { at: END - h * HOUR_MS });
    w.services.drinks.add(b, 12_000, "Kotiviini", { at: END - 99 * HOUR_MS });
    const all = w.lines();
    const row = (name: string, labels = "") => [101, 99, 98, 24, 0].map((h) => w.at(all, name, labels, h));
    expect(row("kili_accounts")).toEqual([2, 2, 2, 2, 2]);
    expect(w.at(all, "kili_accounts", "", 11 * 24)).toBe(1);
    expect(w.at(all, "kili_groups", ',kind="web"', 6 * 24)).toBe(0);
    expect(row("kili_groups", ',kind="web"')).toEqual([1, 1, 1, 1, 1]);
    expect(row("kili_groups", ',kind="discord"')).toEqual([0, 0, 0, 0, 0]);
    expect(row("kili_drinks")).toEqual([0, 3, 3, 3, 4]);
    expect(row("kili_recent_drinks", ',days="1"')).toEqual([0, 3, 3, 0, 1]);
    expect(row("kili_active_accounts", ',days="1"')).toEqual([0, 2, 2, 0, 1]);
    expect(row("kili_active_accounts", ',days="7"')).toEqual([0, 2, 2, 2, 2]);
  });

  test("the same numbers as the bot itself serves for a moment", () => {
    const w = world();
    const now = w.services.deps.now();
    const ids = Array.from({ length: 12 }, (_, i) => w.account(i + 1, now - (60 - i) * DAY_MS));
    for (let i = 0; i < 300; i++) w.services.drinks.add(ids[(i * i) % 12]!, 12_000, "x", { at: now - Math.floor((i / 300) ** 2 * 50 * DAY_MS) - 1 });
    // As if asked later, so that its last moment is about now.
    const all = w.lines(365, now + RECENT_MS + STEP_MS);
    const last = new Map(all.filter((l) => !l.startsWith("#")).map((l) => [l.split(" ")[0]!, Number(l.split(" ")[1])]));
    const u = w.services.stats.usage();
    const series = (name: string, labels = "") => last.get(`${name}{instance="a:1",job="blakkiskili"${labels}}`);
    expect([series("kili_accounts"), series("kili_drinks")]).toEqual([u.accounts, u.drinks]);
    for (const { days, n } of u.activeAccounts) expect([days, series("kili_active_accounts", `,days="${days}"`)]).toEqual([days, n]);
    for (const { days, n } of u.recentDrinks) expect([days, series("kili_recent_drinks", `,days="${days}"`)]).toEqual([days, n]);
  });

  test("the format: every metric's type once, times that rise, an end; no further than asked, not into the latest hours, nothing of who", () => {
    const w = world();
    const id = w.account(1, END - 40 * DAY_MS);
    const group = w.group(id, END - DAY_MS);
    w.services.drinks.add(id, 12_000, "Kotiviini", { at: END - DAY_MS });
    const all = w.lines(3);
    expect(all.at(-1)).toBe("# EOF");
    const types = all.filter((l) => l.startsWith("# TYPE"));
    expect(new Set(types).size).toBe(types.length);
    const times = new Map<string, number[]>();
    for (const l of all.filter((x) => !x.startsWith("#"))) {
      const [, series, at] = /^(\S+) \d+ (\d+)$/.exec(l)!;
      times.set(series!, [...(times.get(series!) ?? []), Number(at) * 1000]);
    }
    for (const at of times.values()) {
      expect([at[0], at.at(-1)]).toEqual([END - 3 * DAY_MS, END]);
      expect(at.every((t, i) => i === 0 || t - at[i - 1]! === STEP_MS)).toBe(true);
    }
    for (const secret of [id, group, "Alice", "Salainen", "Kotiviini"]) expect(all.join("\n")).not.toContain(secret);
    // As the bot serves them: another name or label would be a line of its own.
    const live = readFileSync(new URL("../src/ops/metrics.ts", import.meta.url), "utf8");
    for (const t of types) expect(live).toContain(`"${t.split(" ")[2]}"`);
  });

  test("nobody yet: only the empty format", () => {
    expect(world().lines().filter((l) => !l.startsWith("#"))).toEqual([]);
  });
});
