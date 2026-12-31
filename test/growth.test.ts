// Whether people and groups stay: src/lib/growth.ts and src/services/growth.ts.

import { describe, expect, test } from "bun:test";
import type { AdminRate } from "../shared/api.ts";
import { activeWithin, cameBack, cohorts, dayAndNight, dayStart, knownFrom, monthSplit, staying, type Member } from "../src/lib/growth.ts";
import { nightOf } from "../src/lib/hangover.ts";
import { legacyHash } from "../src/lib/ids.ts";
import { DAY_MS, MINUTE_MS } from "../src/lib/units.ts";
import { GROWTH_KEEP_MS } from "../src/services/growth.ts";
import { setup, tg } from "./helpers.ts";

const day = (date: string) => Date.parse(date) / DAY_MS;
const at = (text: string) => Date.parse(text);
/** Five alike, as fewer give no share. */
const five = (m: Member) => Array.from({ length: 5 }, () => m);
const rate = (known: number, active: number | null): AdminRate => ({ known, active });

describe("days", () => {
  test("a day and a night are Helsinki's, also when the clocks change", () => {
    expect(dayAndNight(at("2026-11-30T21:59:00Z"))).toEqual({ day: day("2026-11-30"), night: day("2026-11-30") });
    expect(dayAndNight(at("2026-11-30T22:00:00Z"))).toEqual({ day: day("2026-12-01"), night: day("2026-11-30") });
    for (const from of ["2026-03-28T00:00Z", "2026-10-24T00:00Z", "2026-12-31T00:00Z"]) {
      for (let t = at(from); t < at(from) + 3 * DAY_MS; t += 15 * MINUTE_MS) {
        const { day: d, night } = dayAndNight(t);
        expect(night).toBe(day(nightOf(t).key));
        expect(dayStart(d) <= t && t < dayStart(d + 1)).toBe(true);
      }
    }
  });
});

describe("coming back", () => {
  const joined = day("2026-11-05");

  test("the 30 days from day N on: their first and last day count, the days around them don't", () => {
    const today = joined + 200;
    for (const [after, back] of [[6, 0], [7, 5], [36, 5], [37, 0]] as const) {
      expect(cameBack(five({ joined, days: [joined, joined + after] }), 7, today)).toEqual(rate(5, back));
    }
  });

  test("nobody counts before their time is over, not even one who is back already", () => {
    const members = five({ joined, days: [joined, joined + 40] });
    expect(cameBack(members, 30, joined + 59)).toEqual(rate(0, null));
    expect(cameBack(members, 30, joined + 60)).toEqual(rate(5, 5));
    // One who joined later is left out, not counted as gone.
    expect(cameBack([...members, { joined: joined + 1, days: [] }], 30, joined + 60)).toEqual(rate(5, 5));
  });

  test("too few to tell gives no share", () => {
    expect(cameBack(five({ joined, days: [] }).slice(1), 7, joined + 100)).toEqual(rate(4, null));
  });
});

describe("when a share is known", () => {
  test("the day the fifth one's time is over, by when they joined and not in which order", () => {
    const members = [9, 0, 3, 1, 2, 4].map((d) => ({ joined: day("2026-11-05") + d, days: [] }));
    const from = knownFrom(members, 7)!;
    expect(from).toBe(day("2026-11-05") + 4 + 37);
    expect(cameBack(members, 7, from - 1)).toEqual(rate(4, null));
    expect(cameBack(members, 7, from)).toEqual(rate(5, 0));
    expect(knownFrom(members.slice(2), 7)).toBeNull();
  });
});

describe("cohorts", () => {
  test("weeks begin on Monday and months on the 1st, by the day of joining", () => {
    const members = ["2026-11-29", "2026-11-30", "2026-12-01"].map((d) => ({ joined: day(d), days: [] })); // Sunday, Monday, Tuesday
    const today = day("2027-01-15");
    expect(cohorts(members, "week", today).map((c) => [c.at, c.n])).toEqual([[at("2026-11-23T00:00+02:00"), 1], [at("2026-11-30T00:00+02:00"), 2]]);
    expect(cohorts(members, "month", today).map((c) => [c.at, c.n])).toEqual([[at("2026-11-01T00:00+02:00"), 2], [at("2026-12-01T00:00+02:00"), 1]]);
  });

  test("months after joining, someone who skips one is still there in the next", () => {
    const [cohort] = cohorts(five({ joined: day("2026-11-30"), days: [day("2026-11-30"), day("2027-01-31")] }), "month", day("2027-02-01"));
    expect(cohort!.months).toEqual([0, 5, 0]);
  });

  test("deleted accounts are told of beside those who are left, also when nobody is", () => {
    const got = cohorts([{ joined: day("2026-12-05"), days: [] }], "month", day("2026-12-31"), new Map([["2026-11", 3], ["2026-12", 1]]));
    expect(got.map((c) => [c.n, c.deleted])).toEqual([[0, 3], [1, 1]]);
  });
});

test("each month's active ones are new, still there or back, once each", () => {
  const days = ["2026-11-05", "2026-11-20", "2026-12-31", "2027-05-01"].map(day);
  const split = monthSplit([{ joined: days[0]!, days }], days[0]!, day("2027-05-02"));
  expect(split.at).toHaveLength(7);
  expect(split.joined).toEqual([1, 0, 0, 0, 0, 0, 0]);
  expect(split.kept).toEqual([0, 1, 0, 0, 0, 0, 0]);
  expect(split.returned).toEqual([0, 0, 0, 0, 0, 0, 1]);
});

test("someone who comes for the feasts alone is quiet between them, and has returned", () => {
  const feasts = ["2026-12-31", "2027-04-30", "2027-06-25"].map(day);
  const s = staying([{ joined: feasts[0]!, days: feasts }, { joined: feasts[0]!, days: [] }], feasts[0]!, day("2027-09-01"));
  expect(s).toMatchObject({ active: 0, quiet: 1, never: 1, returned: 1, activeMonths: [0, 0, 1, 0] });
});

test("active in the days up to each day, as counting them one by one gives", () => {
  let seed = 5;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const members = Array.from({ length: 40 }, () => ({ joined: 100, days: [...new Set(Array.from({ length: 12 }, () => 100 + Math.floor(random() * 90)))].sort((a, b) => a - b) }));
  for (const length of [1, 7, 30]) {
    const slow = Array.from({ length: 90 }, (_, i) => members.filter((m) => m.days.some((d) => d <= 100 + i && d > 100 + i - length)).length);
    expect(activeWithin(members, length, 100, 189)).toEqual(slow);
  }
});

function world(start = "2026-11-05T16:00:00Z") {
  const w = setup(at(start));
  const { services, clock } = w;
  let n = 0;
  return {
    ...w,
    join: () => services.accounts.register(tg((n += 1)), { name: "Salainen", weight: 80, height: 180, gender: "mies" }).profile.id,
    drink: (id: string, when: string) => services.drinks.add(id, 12_000, "Olut", { at: at(when) }),
    group: (owner: string, ...members: string[]) => {
      const g = services.groups.createWeb(owner, "Salaseura") as { id: string };
      for (const m of members) services.groups.redeemInvite(services.groups.createInvite(g.id, owner).code, m);
      return g.id;
    },
    on: (when: string) => void (clock.now = at(when)),
    view: (from?: string, to?: string) => services.growth.view(from ? at(from) : undefined, to ? at(to) : undefined),
  };
}

describe("from the database", () => {
  test("an import counts from joining here, and its old drinks not as activity", async () => {
    const w = world();
    const id = legacyHash(1);
    await w.services.importer.import(`userid,nick,weight,gender,height,created\n${id},A,80,mies,180,2024-02-01T10:00:00.000Z\n`, 1, "A");
    await w.services.importer.import(`userid,alcohol,created,description\n${id},12000,2024-05-01T18:30:00.000Z,Olut\n`, 1, "A");
    const v = w.view();
    expect(v).toMatchObject({ first: at("2026-11-05T00:00+02:00"), accounts: 1, drinks: 0, drinksBefore: 1, active: { day: 0, week: 0, month: 0 } });
    expect(v.origins.find((o) => o.by === "import")).toMatchObject({ key: "yes", n: 1, logged: 0 });
    // The other tabs' numbers of new accounts say the same.
    expect(w.services.stats.global().newUsers7).toBe(1);
    expect(w.services.stats.trends().timed.counts.users.reduce((a, b) => a + b)).toBe(1);
  });

  test("a person counts once however many drinks, and a drink from earlier on the first day counts", () => {
    const w = world();
    const [a] = [w.join(), w.join()];
    for (const t of ["2026-11-05T14:00Z", "2026-11-05T14:01Z", "2026-11-05T15:50Z"]) w.drink(a, t);
    expect(w.view()).toMatchObject({ drinks: 3, drinksBefore: 0, active: { day: 1, week: 1, month: 1 }, people: { active: 1, never: 1 }, period: { days: 1, now: { accounts: 2, active: 1, drinks: 3, evenings: 1 }, before: null } });
  });

  test("a night past midnight is two days but one evening", () => {
    const w = world();
    const a = w.join();
    w.on("2026-11-07T12:00Z");
    w.drink(a, "2026-11-06T21:30Z");
    w.drink(a, "2026-11-06T22:30Z");
    const v = w.view("2026-11-05T22:00Z");
    expect(v.period.now.evenings).toBe(1);
    expect(v.series.counts.day).toEqual([1, 1]);
  });

  test("a period is compared with as many days before it, only if there were so many", () => {
    const w = world();
    w.join();
    w.on("2026-11-20T12:00Z");
    w.join();
    expect(w.view("2026-11-13T12:00Z").period).toMatchObject({ days: 8, now: { accounts: 1 }, before: { accounts: 1 } }); // 13.-20.11. and 5.-12.11.
    expect(w.view("2026-11-12T12:00Z").period.before).toBeNull();
  });

  test("a group is active when two members drink on the same night, each since joining it", () => {
    const w = world();
    const [a, b, c] = [w.join(), w.join(), w.join()];
    const other = w.group(a); // shares a member, whose drinks alone don't make it active
    w.group(a, b);
    w.on("2026-11-08T12:00Z");
    w.group(b, c);
    w.drink(a, "2026-11-06T19:00Z");
    w.drink(b, "2026-11-07T00:30Z"); // the same night, the next day
    w.drink(c, "2026-11-06T20:00Z"); // before being in the group with b
    expect(other).toBeTruthy();
    const v = w.view();
    expect(v.groups).toMatchObject({ total: 3, active: 1, active7: 1, never: 2, membersPerActive: 2 });
    expect(v.period.now.groups).toBe(1);
  });

  test("two different nights aren't one, even on the same day", () => {
    const w = world();
    const [a, b] = [w.join(), w.join()];
    w.group(a, b);
    w.on("2026-11-08T12:00Z");
    w.drink(a, "2026-11-06T23:00Z"); // 01:00 on the 7th
    w.drink(b, "2026-11-07T18:00Z"); // 20:00 on the 7th
    expect(w.view().groups).toMatchObject({ active: 0, never: 1 });
  });

  test("groups that bring people are told of without a name or an id", () => {
    const w = world();
    const owner = w.join();
    const g = w.group(owner, w.join(), w.join());
    w.on("2026-11-07T18:00Z");
    w.services.groups.redeemInvite(w.services.groups.createInvite(g, owner).code, w.join()); // came with the group too
    const v = w.view();
    // Created on the 5th: only the month is told.
    expect(v.bringers).toEqual([{ kind: "web", created: at("2026-11-01T00:00+02:00"), members: 4, brought: 4, stayed: rate(0, null), knownFrom: null }]);
    const text = JSON.stringify(v);
    for (const secret of [g, owner, "Sala"]) expect(text).not.toContain(secret);
  });

  test("a deleted account leaves only its months", () => {
    const w = world();
    const a = w.join();
    w.join();
    w.on("2026-12-01T12:00Z");
    w.services.accounts.delete(a);
    w.services.accounts.delete(a); // no longer there: not counted again
    expect(w.db.query("SELECT * FROM account_deletions").all()).toEqual([{ joined: "2026-11", deleted: "2026-12", uses: 1 }]);
    expect(w.view()).toMatchObject({ accounts: 1, people: { months: [{ n: 1, deleted: 1 }] } });
  });

  test("a group's own use is noted once a night, and goes with the group", () => {
    const w = world("2026-11-30T20:00:00Z");
    const a = w.join();
    const g = w.group(a);
    expect(w.view().groups.used).toBeNull();
    w.services.growth.groupUsed(g);
    w.on("2026-11-30T23:00:00Z"); // past midnight, the same night
    w.services.growth.groupUsed(g);
    w.services.growth.groupUsed("nobody said moro there");
    expect(w.db.query("SELECT night FROM group_use_nights").all()).toEqual([{ night: "2026-11-30" }]);
    w.on("2026-12-01T20:00:00Z");
    w.services.growth.groupUsed(g);
    expect(w.view().groups.used).toEqual({ since: at("2026-11-30T00:00+02:00"), last7: 1, last30: 1, months2: 1 });
    w.services.groups.deleteWeb(g);
    expect(w.db.query("SELECT * FROM group_use_nights").all()).toEqual([]);
  });

  test("statistics never get in the way of using a group", () => {
    const w = world();
    const g = w.group(w.join());
    w.db.run("DROP TABLE group_use_nights");
    expect(() => w.services.growth.groupUsed(g)).not.toThrow();
  });

  test("the drinks are read again only after a while, or on another day", () => {
    const w = world();
    const a = w.join();
    expect(w.view().drinks).toBe(0);
    w.drink(a, "2026-11-05T15:00Z");
    expect(w.view("2026-11-05T10:00Z").drinks).toBe(0);
    w.clock.now += GROWTH_KEEP_MS;
    expect(w.view().drinks).toBe(1);
  });

  test("works before anyone has joined, and over ranges with nobody in them", () => {
    const w = world();
    expect(w.view()).toMatchObject({ accounts: 0, people: { months: [], weeks: [] }, origins: [], bringers: [] });
    w.join();
    w.clock.now += GROWTH_KEEP_MS;
    const v = w.view("2025-01-01T00:00Z", "2025-02-01T00:00Z");
    expect(v.series.counts.accounts.every((n) => n === 0)).toBe(true);
    expect(v.period.now).toEqual({ accounts: 0, active: 0, drinks: 0, evenings: 0, groups: 0 });
  });
});
