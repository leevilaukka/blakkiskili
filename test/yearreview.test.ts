import { afterEach, describe, expect, test } from "bun:test";
import { findPreset } from "../src/lib/catalog.ts";
import { kindOf, kindOfProduct, yearReview, yearsWithDrinks, type ReviewDrink } from "../src/lib/yearreview.ts";
import type { YearReview } from "../shared/api.ts";
import { change, easterSunday, holidayOf, homeCardYear, persona, pie, quipOf, slidesOf, yearOver } from "../web/src/lib/year/year.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

/** A Helsinki wall-clock time (winter, UTC+2; summer, UTC+3) as epoch ms. */
const hki = (iso: string) => {
  const month = Number(iso.slice(5, 7));
  const summer = month >= 4 && month <= 10;
  return Date.parse(`${iso}${summer ? "+03:00" : "+02:00"}`);
};
const drink = (iso: string, description: string, mg = 12_000, extra: Partial<ReviewDrink> = {}): ReviewDrink => ({
  alcoholMg: mg,
  description,
  createdAt: hki(iso),
  productId: null,
  kcal: 100,
  ...extra,
});

describe("yearReview", () => {
  const karhu33 = "🍺 Karhu 4,6 (33 cl)";
  const karhu50 = "🍺 Karhu 4,6 (50 cl)";
  const drinks: ReviewDrink[] = [
    // the year before: one night by this date, and one after it
    drink("2025-02-01T21:00:00", karhu33),
    drink("2025-12-31T22:00:00", karhu33),
    // New Year's Eve after midnight: 2026, and Wednesday's night (31.12.2025 was a Wednesday)
    drink("2026-01-01T00:30:00", karhu33, 12_000, { productId: "123" }),
    // Friday 6.2.2026, on to 02:40 Saturday
    drink("2026-02-06T20:00:00", karhu50, 18_000, { productId: "456" }),
    drink("2026-02-06T22:00:00", findPreset("lonk")!.nameEn!, 15_000, { kcal: null }),
    drink("2026-02-07T02:40:00", "/kalja033"),
    // Saturday 14.3.2026
    drink("2026-03-14T19:00:00", findPreset("lonk")!.name, 15_000),
  ];
  const now = hki("2026-12-19T12:00:00");
  const r = yearReview(drinks, 2026, now, "fi", yearsWithDrinks(drinks.map((d) => d.createdAt)));

  test("totals, nights and days of the year only", () => {
    expect(r.years).toEqual([2026, 2025]);
    expect(r.drinks).toBe(5);
    expect(r.standardDrinks).toBeCloseTo(72 / 12);
    expect(r.alcoholLitres).toBeCloseTo(72 / 789.24);
    expect(r.kcal).toBe(400);
    expect(r.kcalUnknown).toBe(1);
    expect(r.nights).toBe(3);
    expect(r.drinkingDays).toBe(4); // 1.1., 6.2., 7.2., 14.3.
    expect(r.days).toBe(353); // to 19.12. so far
    expect(r.months.slice(0, 4).map((m) => Math.round(m * 100) / 100)).toEqual([1, 3.75, 1.25, 0]);
    // only up to 19.12.2025, as 2026 is still going
    expect(r.previous).toEqual({ standardDrinks: 1, nights: 1, toDate: true });
    expect(yearReview(drinks, 2026, hki("2027-01-05T12:00:00"), "fi", []).previous).toEqual({ standardDrinks: 2, nights: 2, toDate: false });
    expect(r.perDay).toHaveLength(365);
    expect([r.perDay[0], r.perDay[36], r.perDay[37], r.perDay[38]]).toEqual([1, 2.8, 1, 0]); // 1.1., 6.2. (33 g), 7.2., 8.2.
  });

  test("a night is its evening's: weekdays, the biggest night and the latest drink", () => {
    expect(r.weekdays).toEqual([0, 0, 1, 0, 1, 1, 0]); // Wed (NYE), Fri, Sat
    expect(r.biggestNight).toEqual({ date: "2026-02-06", drinks: 3, standardDrinks: 45 / 12 });
    expect(r.latest).toEqual({ date: "2026-02-07", time: "02:40", name: "🍺 33cl 4.7%" });
    expect(r.first).toEqual({ date: "2026-01-01", time: "00:30", name: "🍺 Karhu 4,6" });
    expect(r.usualStart).toBe(0); // 00:30, 20:00 and 19:00 each once: the earliest hour
    expect(r.longestBreak).toEqual({ days: 35, from: "2026-01-02", to: "2026-02-05" });
  });

  test("a product's sizes, a preset in either language and the old shortcuts count as one", () => {
    expect(r.top).toEqual([
      { name: "🍺 Karhu 4,6", count: 2, productId: "456" },
      { name: "Lonkero 33cl 5.3%", count: 2, productId: null },
      { name: "🍺 33cl 4.7%", count: 1, productId: null },
    ]);
    expect(r.distinct).toBe(3);
    const en = yearReview(drinks, 2026, now, "en", [2026]);
    expect(en.top.map((t) => t.name)).toContain("Long drink 33cl 5.3%");
  });

  test("a drink in the morning is not a night's latest", () => {
    const morning = yearReview([drink("2026-03-14T23:10:00", "Olut"), drink("2026-03-15T10:30:00", "Mimosa")], 2026, now, "fi", [2026]);
    expect(morning.latest).toEqual({ date: "2026-03-14", time: "23:10", name: "Olut" });
    expect(yearReview([drink("2026-03-15T09:00:00", "Mimosa")], 2026, now, "fi", [2026]).latest).toBeNull();
  });

  test("drinks by kind: presets, products' words and emojis, custom drinks by strength, and what the server knows", () => {
    expect(r.kinds).toEqual([
      { kind: "beer", count: 3 },
      { kind: "longdrink", count: 2 },
    ]);
    const kinds = ["🍺 Karhu 4,6 (33 cl)", "🍺 Hartwall Original Long Drink (33 cl)", "Siideri 33cl 4.7%", "Cider 33cl 4.7%", "🍷 16cl 12%", "🥂 Freixenet (12 cl)", "🥃 Koskenkorva (4 cl)", "Oma juoma - 4cl 40%", "Custom drink - 33cl 4.7%", "/kalja05", "🍹 20cl 12%"];
    expect(kinds.map(kindOf)).toEqual(["beer", "longdrink", "cider", "cider", "wine", "sparkling", "spirits", "spirits", "other", "beer", "other"]);
    const known = yearReview([drink("2026-05-01T20:00:00", "🍺 Fizz (33 cl)", 12_000, { productId: "1" })], 2026, now, "fi", [2026], (d) => (d.productId ? "cider" : null));
    expect(known.kinds).toEqual([{ kind: "cider", count: 1 }]);
    expect(
      [
        { type: "Panimotuotteet", subtype: "juomasekoitukset" },
        { type: "Panimotuotteet", subtype: "siiderit" },
        { type: "Panimotuotteet", subtype: "Lager" },
        { type: "Viinit", subtype: "kuohuviinit ja samppanjat" },
        { type: "Välituotteet", subtype: "portviinit" },
        { type: "Väkevät", subtype: "viskit" },
        { type: "Muut", subtype: null },
      ].map(kindOfProduct),
    ).toEqual(["longdrink", "cider", "beer", "sparkling", "wine", "spirits", "other"]);
  });

  test("a past year has all its days, and a year without drinks is empty", () => {
    const past = yearReview(drinks, 2025, now, "fi", [2026, 2025]);
    expect(past.days).toBe(365);
    expect(past.nights).toBe(2);
    expect(past.previous).toBeNull();
    const none = yearReview([], 2024, now, "fi", []);
    expect(none).toMatchObject({ drinks: 0, nights: 0, biggestNight: null, latest: null, first: null, usualStart: null, longestBreak: null, top: [] });
  });
});

describe("GET /api/year/:year", () => {
  const ORIGIN = "https://kili.test";
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  test("answers the signed-in account's year, and nothing for a future year or without a session", async () => {
    const { services } = setup(hki("2026-12-19T12:00:00"));
    const me = services.accounts.register(tg(1), { name: "n", weight: 80, height: 180, gender: "mies" }).profile.id;
    const other = services.accounts.register(tg(2), { name: "o", weight: 80, height: 180, gender: "mies" }).profile.id;
    services.drinks.add(me, 12_000, "🍺 Karhu 4,6 (33 cl)", { at: hki("2026-06-12T21:00:00") });
    services.drinks.add(me, 12_000, "🍺 Karhu 4,6 (33 cl)", { at: hki("2025-06-12T21:00:00") });
    services.drinks.add(other, 12_000, "secret", { at: hki("2026-06-12T21:00:00") });

    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(me, null).sessionToken}`;
    const get = (path: string, withCookie = true) => app(new Request(`${ORIGIN}${path}`, { headers: withCookie ? { cookie } : {} }));

    const res = await get("/api/year/2026");
    expect(res.status).toBe(200);
    const r = (await res.json()) as YearReview;
    expect(r).toMatchObject({ year: 2026, years: [2026, 2025], drinks: 1, nights: 1, previous: { nights: 1 } });
    expect(r.top).toEqual([{ name: "🍺 Karhu 4,6", count: 1, productId: null }]);
    expect((await get("/api/year/2027")).status).toBe(404);
    expect((await get("/api/year/abc")).status).toBe(404);
    expect((await get("/api/year/2026", false)).status).toBe(401);
  });

  test("counts opened, finished and shared per year and day, without who", async () => {
    const { services, clock } = setup(hki("2026-12-19T12:00:00"));
    const me = services.accounts.register(tg(1), { name: "n", weight: 80, height: 180, gender: "mies" }).profile.id;
    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(me, null).sessionToken}`;
    const post = (path: string, body: unknown, withCookie = true) =>
      app(new Request(`${ORIGIN}${path}`, { method: "POST", headers: { ...(withCookie ? { cookie } : {}), origin: ORIGIN, "x-kili": "1", "content-type": "application/json" }, body: JSON.stringify(body) }));

    for (const event of ["opened", "opened", "finished", "shared"]) expect((await post("/api/year/2026/event", { event })).status).toBe(200);
    expect((await post("/api/year/2025/event", { event: "opened" })).status).toBe(200);
    clock.now += 24 * 3600_000;
    expect((await post("/api/year/2026/event", { event: "finished" })).status).toBe(200);
    expect((await post("/api/year/2026/event", { event: "peeked" })).status).toBe(400);
    expect((await post("/api/year/2027/event", { event: "opened" })).status).toBe(400);
    expect((await post("/api/year/2026/event", { event: "opened" }, false)).status).toBe(401); // no local accounts here

    expect(services.stats.yearReviewUsage()).toEqual([
      { year: 2026, opened: 2, finished: 2, shared: 1 },
      { year: 2025, opened: 1, finished: 0, shared: 0 },
    ]);
    const rows = services.deps.db.query("SELECT * FROM year_review_usage ORDER BY year, day, event").all() as Record<string, unknown>[];
    expect(Object.keys(rows[0]!).sort()).toEqual(["day", "event", "uses", "year"]); // nothing about who

    // A group's review is counted apart from people's own.
    for (const event of ["opened", "finished"]) expect((await post("/api/year/2026/event", { event, group: true })).status).toBe(200);
    expect((await post("/api/year/2026/event", { event: "opened", group: "a group's id" })).status).toBe(400);
    expect(services.stats.yearReviewUsage(true)).toEqual([{ year: 2026, opened: 1, finished: 1, shared: 0 }]);
    expect(services.stats.yearReviewUsage()[0]).toEqual({ year: 2026, opened: 2, finished: 2, shared: 1 });
    const groupRow = services.deps.db.query("SELECT * FROM group_year_review_usage").get() as Record<string, unknown>;
    expect(Object.keys(groupRow).sort()).toEqual(["day", "event", "uses", "year"]); // nor which group
  });
});

describe("the review's cards (web/src/lib/year/year.ts)", () => {
  const base = yearReview([], 2026, hki("2026-12-19T12:00:00"), "fi", []);
  const review = (over: Partial<YearReview>): YearReview => ({ ...base, ...over });

  test("which cards a year gets", () => {
    expect(slidesOf(base)).toEqual(["empty"]);
    const few = review({ drinks: 3, nights: 2, days: 353, drinkingDays: 2, top: [{ name: "x", count: 3, productId: null }], kinds: [{ kind: "beer", count: 3 }], latest: { date: "2026-02-01", time: "23:00", name: "x" }, kcal: 300 });
    expect(slidesOf(few)).toEqual(["intro", "drinks", "nights", "sober", "kinds", "top", "late", "energy", "persona", "summary"]);
    const many = review({ ...few, nights: 40, biggestNight: { date: "2026-02-01", drinks: 6, standardDrinks: 7 }, previous: { standardDrinks: 1, nights: 1, toDate: true } });
    expect(slidesOf(many)).toEqual(["intro", "drinks", "nights", "sober", "months", "week", "kinds", "top", "big", "late", "energy", "compare", "persona", "summary"]);
  });

  test("drinker types, in their order", () => {
    expect(persona(review({ nights: 3 })).id).toBe("rare");
    const regular = { nights: 40, drinks: 100, weekdays: [6, 6, 6, 6, 6, 5, 5], distinct: 10, top: [{ name: "Karhu", count: 30, productId: null }] };
    expect(persona(review({ ...regular, top: [{ name: "Karhu", count: 60, productId: null }] }))).toMatchObject({ id: "loyal", values: { name: "Karhu", pct: 60 } });
    expect(persona(review({ ...regular, distinct: 35 })).id).toBe("explorer");
    expect(persona(review({ ...regular, weekdays: [1, 1, 1, 1, 18, 17, 1] })).id).toBe("weekend");
    expect(persona(review({ ...regular, latest: { date: "2026-02-01", time: "03:10", name: "x" } })).id).toBe("owl");
    expect(persona(review({ ...regular, latest: { date: "2026-02-01", time: "01:10", name: "x" }, usualStart: 16 })).id).toBe("early");
    expect(persona(review(regular)).id).toBe("steady");
  });

  test("the pie's slices fill the ring, and the change from last year", () => {
    const slices = pie([{ kind: "beer", count: 3 }, { kind: "wine", count: 1 }], 100, 2);
    expect(slices.map((s) => [s.kind, s.share, s.start, s.length])).toEqual([["beer", 0.75, 0, 73], ["wine", 0.25, 75, 23]]);
    expect(pie([{ kind: "beer", count: 5 }], 100)[0]!.length).toBe(100);
    expect([change(154, 100), change(50, 100), change(101, 100), change(5, 0)]).toEqual([54, -50, null, null]);
  });
});

describe("quips (web/src/lib/year/year.ts)", () => {
  const base = yearReview([], 2026, hki("2026-12-19T12:00:00"), "fi", []);
  const review = (over: Partial<YearReview>): YearReview => ({ ...base, ...over });
  const big = (date: string) => quipOf("big", review({ biggestNight: { date, drinks: 5, standardDrinks: 6 } }));

  test("holidays by the night's date: Vappu, Midsummer, Easter by the year, and the party season's weekends", () => {
    expect(holidayOf("2026-04-30")).toBe("vappu");
    expect(holidayOf("2026-06-19")).toBe("juhannus"); // Midsummer Eve 2026 is Friday 19 June
    expect(holidayOf("2026-06-20")).toBe("juhannus");
    expect(holidayOf("2027-06-25")).toBe("juhannus"); // and 25 June in 2027
    expect(easterSunday(2026).toISOString().slice(0, 10)).toBe("2026-04-05");
    expect(easterSunday(2027).toISOString().slice(0, 10)).toBe("2027-03-28");
    expect(holidayOf("2026-04-04")).toBe("easter");
    expect(holidayOf("2026-12-04")).toBe("pikkujoulut"); // a Friday
    expect(holidayOf("2026-12-03")).toBeNull(); // a Thursday
    expect(holidayOf("2026-12-31")).toBe("newyear");
    expect(holidayOf("2026-08-15")).toBeNull();
  });

  test("each card's quip from its numbers", () => {
    expect(big("2026-04-30")).toBe("vappu");
    expect(big("2026-03-11")).toBe("weeknight"); // a Wednesday
    expect(big("2026-03-14")).toBeNull(); // an ordinary Saturday
    expect(quipOf("late", review({ latest: { date: "x", time: "04:30", name: "x" } }))).toBe("dawn");
    expect(quipOf("late", review({ latest: { date: "x", time: "02:15", name: "x" } }))).toBe("small_hours");
    expect(quipOf("late", review({ latest: { date: "x", time: "23:40", name: "x" } }))).toBe("before_midnight");
    expect(quipOf("late", review({ latest: { date: "x", time: "01:00", name: "x" } }))).toBeNull();
    expect(quipOf("months", review({ months: [1, 1, 1, 1, 9, 1, 1, 1, 1, 1, 1, 1] }))).toBe("month_4");
    expect(quipOf("sober", review({ days: 353, drinkingDays: 80, longestBreak: { days: 39, from: "2026-01-02", to: "2026-02-09" } }))).toBe("dry_january");
    expect(quipOf("sober", review({ days: 353, drinkingDays: 80, longestBreak: { days: 61, from: "2026-03-01", to: "2026-04-30" } }))).toBe("two_months_off");
    expect(quipOf("kinds", review({ kinds: [{ kind: "longdrink", count: 3 }] }))).toBe("kind_longdrink");
    expect(quipOf("kinds", review({ kinds: [{ kind: "other", count: 3 }] }))).toBeNull();
    expect(quipOf("compare", review({ standardDrinks: 50, previous: { standardDrinks: 100, nights: 1, toDate: false } }))).toBe("less");
    expect(quipOf("summary", review({}))).toBeNull();
  });
});

describe("the home page's card (web/src/lib/year/year.ts)", () => {
  test("offers the year that ended for the first two weeks of January only", () => {
    expect(homeCardYear(new Date(2027, 0, 1, 0, 5))).toBe(2026);
    expect(homeCardYear(new Date(2027, 0, 14, 23, 59))).toBe(2026);
    expect(homeCardYear(new Date(2027, 0, 15, 0, 1))).toBeNull();
    expect(homeCardYear(new Date(2026, 11, 31, 23, 59))).toBeNull();
    expect(homeCardYear(new Date(2026, 5, 1))).toBeNull();
  });

  test("a year still going is a preview: not counted, not seen", () => {
    expect(yearOver(2026, new Date(2026, 11, 31, 23, 59))).toBe(false);
    expect(yearOver(2026, new Date(2027, 0, 1, 0, 1))).toBe(true);
    expect(yearOver(2025, new Date(2026, 11, 19))).toBe(true);
  });
});
