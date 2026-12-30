import { afterEach, describe, expect, test } from "bun:test";
import { groupYear, groupYearBounds, previousBounds, type GroupYearDrink } from "../src/lib/groupyear.ts";
import type { GroupYear, GroupYearAnswer } from "../shared/api.ts";
import { asReview, groupQuipOf, groupSlidesOf, groupType } from "../web/src/lib/year/year.ts";
import { elative } from "../web/src/lib/i18n/year.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const at = (iso: string) => Date.parse(iso);
const drink = (userId: string, iso: string, description = "🍺 Karhu 4,6 (33 cl)", mg = 12_000): GroupYearDrink => ({ userId, alcoholMg: mg, description, createdAt: at(iso), productId: null });
const now = at("2027-01-05T12:00:00+02:00");

const drinks: GroupYearDrink[] = [
  // Vappu eve, Thursday 30.4.: three people, one after midnight, sizes of the same beer
  drink("a", "2026-04-30T20:00:00+03:00"),
  drink("b", "2026-04-30T21:00:00+03:00", "🍺 Karhu 4,6 (50 cl)"),
  drink("c", "2026-05-01T02:40:00+03:00", "Salainen kotiviini"),
  // Friday 5.6.: more alcohol, but one person's
  drink("a", "2026-06-05T20:00:00+03:00", "Oma juoma - 4cl 40%", 90_000),
  // Saturday 7.11.: two people
  drink("a", "2026-11-07T19:00:00+02:00", "Lonkero", 30_000),
  drink("b", "2026-11-07T19:30:00+02:00", "Lonkero", 30_000),
];
const review = (list = drinks, when = now) => groupYear(list, 2026, when, "fi", null);

describe("groupYear", () => {
  const r = review()!;

  test("nights are noon to noon and count members", () => {
    expect([r.people, r.drinks, r.nights, r.days]).toEqual([3, 6, 3, 365]);
    expect(r.sharedNight).toEqual({ date: "2026-04-30", people: 3, drinks: 3 });
    expect(r.perNight[119]).toBe(3); // 30.4.; the drink after midnight too
    expect(r.perNight[120]).toBe(0);
    expect(r.weekdays).toEqual([0, 0, 0, 3, 1, 2, 0]);
    expect(r.months[3]).toBeCloseTo(3);
  });

  test("nothing that is one member's is singled out", () => {
    expect(r.biggestNight?.date).toBe("2026-11-07"); // not the lone 5.6.
    expect(r.top.map((t) => [t.name, t.people])).toEqual([["🍺 Karhu 4,6", 2], ["Lonkero", 2]]);
    expect(r.distinct).toBe(4);
    expect(r.latest).toEqual({ date: "2026-05-01", time: "02:40" });
    expect(JSON.stringify(r)).not.toContain("kotiviini");
    expect(review(drinks.filter((d) => d.userId !== "c"))).toBeNull();
  });

  test("the year runs from noon on 1 January, and is compared up to the same night", () => {
    expect(groupYearBounds(2026)).toEqual({ from: at("2026-01-01T12:00:00+02:00"), to: at("2027-01-01T12:00:00+02:00") });
    expect(previousBounds(2026, now)).toEqual({ ...groupYearBounds(2025), toDate: false });
    const going = previousBounds(2026, at("2026-12-24T18:00:00+02:00"));
    expect(going).toEqual({ from: at("2025-01-01T12:00:00+02:00"), to: at("2025-12-25T12:00:00+02:00"), toDate: true });
    expect(groupYear(drinks, 2026, now, "fi", { standardDrinks: 5, people: 2, toDate: false })!.previous).toBeNull();
    expect(review(drinks, at("2026-12-24T18:00:00+02:00"))!.days).toBe(358);
  });

  test("the cards, the type and the quips", () => {
    const many: GroupYear = { ...r, nights: 40, previous: { standardDrinks: 5, people: 3, toDate: false } };
    expect(groupSlidesOf(many)).toEqual(["intro", "drinks", "nights", "months", "week", "kinds", "top", "big", "late", "compare", "persona", "summary"]);
    expect(groupSlidesOf({ ...many, sharedNight: null })).not.toContain("nights");
    expect(asReview(many, [2026]).top[0]!.count).toBe(2);
    expect(groupQuipOf("nights", many)).toBe("vappu");
    expect(groupQuipOf("late", many)).toBe("group_late");
    expect(groupQuipOf("big", { ...many, biggestNight: { date: "2026-04-30", drinks: 3, standardDrinks: 3 } })).toBeNull();
    expect(groupType(r).id).toBe("rare");
    expect(groupType({ ...many, people: 4, sharedNight: { ...r.sharedNight!, people: 4 } }).id).toBe("together");
    expect(groupType({ ...many, weekdays: [0, 0, 0, 1, 5, 5, 0] })).toMatchObject({ id: "weekend", values: { pct: 91 } });
    expect(groupType({ ...many, latest: { date: "2026-05-01", time: "04:10" } }).id).toBe("owl");
  });

  test("Finnish endings", () => {
    expect([3, 8, 10, 11, 12, 13, 20, 26, 100, 250].map(elative)).toEqual(["3:sta", "8:sta", "10:stä", "11:stä", "12:sta", "13:sta", "20:stä", "26:sta", "100:sta", "250:stä"]);
  });
});

describe("GET /api/groups/:group/year/:year", () => {
  const ORIGIN = "https://kili.test";
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  test("for members only, without names, and only with enough of them drinking", async () => {
    const { services } = setup();
    const clock = services.deps.now();
    const year = new Date(clock).getUTCFullYear();
    const people = ["Aada", "Beeda", "Ceeda", "Outsider"].map((name, i) => services.accounts.register(tg(i + 1), { name, weight: 75, height: 178, gender: "mies" }).profile);
    const group = services.groups.createWeb(people[0]!.id, "Kerho");
    if (group === "limit") throw new Error("unexpected");
    const code = services.groups.createInvite(group.id, people[0]!.id).code;
    for (const p of people.slice(1, 3)) services.groups.redeemInvite(code, p.id);
    const app = serveTestApp({ services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
    apps.push(app);
    const get = (who: number, y: number | string = year) =>
      app(new Request(`${ORIGIN}/api/groups/${group.id}/year/${y}`, { headers: { cookie: `__Host-kili=${services.webSessions.createSession(people[who]!.id, null).sessionToken}` } }), "1.1.1.1");
    const body = async (res: Response) => (await res.json()) as GroupYearAnswer;
    const add = (who: number) => services.drinks.add(people[who]!.id, 12_000, "Lonkero", { at: clock - 60_000 });

    add(0);
    add(1);
    add(3); // not in the group
    expect(await body(await get(0))).toEqual({ name: "Kerho", year, years: [], review: null, minPeople: 3 });
    add(2);
    const answer = await body(await get(1));
    expect(answer.years).toEqual([year]);
    expect(answer.review).toMatchObject({ people: 3, drinks: 3, top: [{ name: "Lonkero", people: 3 }] });
    for (const p of people) {
      expect(JSON.stringify(answer)).not.toContain(p.id);
      expect(JSON.stringify(answer)).not.toContain("eeda");
    }
    expect((await get(3)).status).toBe(404);
    expect((await get(0, year + 1)).status).toBe(404);
    expect((await get(0, 1999)).status).toBe(404);
    // someone who left no longer counts
    services.groups.leaveGroup(people[2]!.id, group.id);
    expect((await body(await get(0))).review).toBeNull();
  });
});
