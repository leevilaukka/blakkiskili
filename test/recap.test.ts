import { describe, expect, test } from "bun:test";
import { sharedDrinks } from "../src/lib/groupyear.ts";
import { drinkName, hourSpan, nightWindow, summarizeNight, type RecapDrink } from "../src/lib/recap.ts";
import { buildPermilleChart, type ChartSeries } from "../src/lib/chart.ts";
import { HOUR_MS } from "../src/lib/units.ts";
import { findPreset, KALJA033, KALJA05 } from "../src/lib/catalog.ts";

const at = (iso: string) => Date.parse(iso);

describe("/yhteenveto's night", () => {
  test("runs noon to noon; until 18:00 it is last night, from then on tonight's", () => {
    const friday = at("2026-11-06T12:00:00+02:00");
    const saturday = at("2026-11-07T12:00:00+02:00");
    expect(nightWindow(at("2026-11-07T10:00:00+02:00"))).toEqual({ from: friday, to: at("2026-11-07T10:00:00+02:00") });
    expect(nightWindow(at("2026-11-07T01:30:00+02:00"))).toEqual({ from: friday, to: at("2026-11-07T01:30:00+02:00") });
    // After noon the night is over, and stays the one shown until 18:00.
    expect(nightWindow(at("2026-11-07T14:00:00+02:00"))).toEqual({ from: friday, to: saturday });
    expect(nightWindow(at("2026-11-07T17:59:00+02:00"))).toEqual({ from: friday, to: saturday });
    expect(nightWindow(at("2026-11-07T18:00:00+02:00"))).toEqual({ from: saturday, to: at("2026-11-07T18:00:00+02:00") });
  });

  test("follows the Helsinki clock over a DST change", () => {
    // Clocks went back at 04:00 on 25.10.2026: the night is 25 hours long.
    const w = nightWindow(at("2026-10-25T14:00:00+02:00"));
    expect(w).toEqual({ from: at("2026-10-24T12:00:00+03:00"), to: at("2026-10-25T12:00:00+02:00") });
    expect(w.to - w.from).toBe(25 * HOUR_MS);
  });

  const drink = (userId: string, description: string, time: string, alcoholMg = 12_000): RecapDrink => ({
    userId,
    description,
    alcoholMg,
    createdAt: at(`2026-11-06T${time}:00+02:00`),
  });

  test("totals and the busiest hour", () => {
    const s = summarizeNight([
      drink("a", "🍺 Karhu 4,6 (33 cl)", "21:10"),
      drink("b", "🍺 Karhu 4,6 (50 cl)", "21:40", 18_000),
      drink("a", "🍺 Karhu 4,6 (33 cl)", "22:05"),
      drink("b", "Lonkero", "22:20"),
      drink("a", "Lonkero", "22:50"),
      drink("b", "🍸 Gin (4 cl)", "23:30"),
    ]);
    expect(s).toMatchObject({ drinks: 6, people: 2 });
    expect(s.standardDrinks).toBeCloseTo(78 / 12);
    expect(s.busiestHour).toEqual({ start: at("2026-11-06T22:00:00+02:00"), drinks: 3 });
    expect(hourSpan(s.busiestHour!.start)).toBe("22–23");
    expect(hourSpan(at("2026-11-06T23:00:00+02:00"))).toBe("23–24");
  });

  test("equally busy hours: the earliest", () => {
    const s = summarizeNight(["D", "C", "B", "A"].flatMap((n, i) => [drink("a", n, `2${i}:00`), drink("b", n, `2${i}:30`)]));
    expect(s.busiestHour!.start).toBe(at("2026-11-06T20:00:00+02:00"));
  });

  test("drinks: those at least two had, most people first, equals by name, at most three; none with fewer than three who drank", () => {
    const shared = (drinks: RecapDrink[]) => sharedDrinks(drinks, drinkName, "fi");
    const two = ["D", "C", "B", "A"].flatMap((n) => [drink("a", n, "20:00"), drink("b", n, "20:30")]);
    expect(shared(two)).toEqual([]);
    const own = Array.from({ length: 5 }, () => drink("c", "Oma", "21:00")); // had the most, but by one
    expect(shared([...two, ...own])).toEqual(["A", "B", "C"].map((name) => ({ name, people: 2 })));
    expect(shared([...two, ...own, drink("c", "D", "22:00")])[0]).toEqual({ name: "D", people: 3 });
  });

  test("drink names drop the serving size and are kept short", () => {
    expect(drinkName("🍷 Viini (12 cl)")).toBe("🍷 Viini");
    expect(drinkName("🍺 Olut (33,3 cl)")).toBe("🍺 Olut");
    expect(drinkName("Oma juoma - 33cl 4.7%")).toBe("Oma juoma - 33cl 4.7%");
    expect([...drinkName("x".repeat(100))]).toHaveLength(40);
  });

  test("/kalja033 and /kalja05 count as the menu's preset of the same beer", () => {
    expect(drinkName("/kalja033")).toBe("🍺 33cl 4.7%");
    expect(drinkName("/kalja05")).toBe("🍺 50cl 4.7%");
    // English accounts' presets count as the Finnish ones.
    expect(drinkName("Cider 33cl 4.7%")).toBe("Siideri 33cl 4.7%");
    expect(drinkName("Long drink 33cl 5.3%")).toBe("Lonkero 33cl 5.3%");
    // The same beer, not just the same name.
    for (const [shortcut, preset] of [[KALJA033, "b33a"], [KALJA05, "b50"]] as const) {
      expect(findPreset(preset)).toMatchObject({ mg: shortcut.mg, kcal: shortcut.kcal });
    }
    const drinks = [drink("a", "/kalja033", "21:00"), drink("b", "🍺 33cl 4.7%", "21:30"), drink("c", "/kalja05", "22:00")];
    expect(sharedDrinks(drinks, drinkName, "fi")).toEqual([{ name: "🍺 33cl 4.7%", people: 2 }]);
  });
});

describe("the chart of a past night", () => {
  const night = { from: at("2026-11-06T12:00:00+02:00"), to: at("2026-11-07T12:00:00+02:00") };
  const person = (id: string, name: string, times: string[]): ChartSeries => ({
    id,
    name,
    body: { weight: 75, height: 180, gender: "mies" },
    drinks: times.map((t) => ({ createdAt: at(t), alcoholMg: 14_000 })),
  });

  test("ends where the night does, has no forecast or 'nyt', and the legend gives peaks", () => {
    const series = [
      person("a", "Aino", ["2026-11-06T21:00:00+02:00", "2026-11-06T22:00:00+02:00", "2026-11-06T23:00:00+02:00"]),
      person("b", "Bertta", ["2026-11-06T22:00:00+02:00"]),
    ];
    const r = buildPermilleChart({ title: "Perjantai-ilta feat. <Kilta>", series, now: at("2026-11-07T14:00:00+02:00"), named: true, range: night })!;
    expect(r.svg).not.toContain(">nyt<");
    expect(r.svg).not.toContain("ennuste");
    expect(r.svg).not.toContain("stroke-dasharray");
    expect(r.svg).toContain("&lt;Kilta&gt;");
    expect(r.svg).toContain("6.11. klo 12:00 – 7.11. klo 12:00");
    // Both are back at zero at noon, so the values are their peaks, highest first.
    const values = [...r.svg.matchAll(/<tspan[^>]*>([\d.]+)‰</g)].map((m) => Number(m[1]));
    expect(values).toHaveLength(2);
    expect(values[0]).toBeGreaterThan(values[1]!);
    expect(values[1]).toBeGreaterThan(0.2);
  });

  test("a night still going is drawn up to now", () => {
    const series = [person("a", "Aino", ["2026-11-06T23:00:00+02:00"])];
    const r = buildPermilleChart({ title: "t", series, now: at("2026-11-07T00:00:00+02:00"), named: true, range: { from: night.from, to: at("2026-11-07T00:00:00+02:00") } })!;
    expect(r.svg).toContain("– 7.11. klo 00:00");
    expect(r.svg).toContain(">Aino <tspan");
  });
});
