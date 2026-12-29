import { describe, expect, test } from "bun:test";
import { setup } from "./helpers.ts";
import { legacyHash } from "../src/lib/ids.ts";
import { chartLabel } from "../src/services/accounts.ts";
import { DAY_MS, HOUR_MS } from "../src/lib/units.ts";

const TG_ID = 123456789;
const profile = { name: "testuser", weight: 80, height: 180, gender: "mies" as const };

describe("crypto", () => {
  test("ids are keyed hashes, names are encrypted and decrypt back", () => {
    const { crypto, db, services } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    expect(uid).not.toBe(legacyHash(TG_ID));
    expect(crypto.identityKey("telegram", TG_ID)).toBe(uid);
    expect(crypto.groupKey(TG_ID)).not.toBe(uid);
    services.accounts.upsert(uid, { ...profile, name: "Mörkö <b>" });
    const row = db.query("SELECT name_enc FROM users").get() as { name_enc: string };
    expect(row.name_enc).not.toContain("Mörkö");
    expect(services.accounts.get(uid)!.name).toBe("Mörkö <b>");
  });

  test("full name is stored encrypted, null until set, and kept when only the nick is updated", () => {
    const { crypto, db, services } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    expect(services.accounts.get(uid)!.fullName).toBeNull();
    services.accounts.updateName(uid, "nick", "Matti Meikäläinen");
    const row = db.query("SELECT full_name_enc FROM users").get() as { full_name_enc: string };
    expect(row.full_name_enc).not.toContain("Matti");
    services.accounts.updateName(uid, "nick2");
    expect(services.accounts.get(uid)!.fullName).toBe("Matti Meikäläinen");
  });

  test("chart name defaults to the full name and can be switched to the username", () => {
    const { crypto, services } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    services.accounts.updateName(uid, "nick", "Matti Meikäläinen");
    const p = () => services.accounts.get(uid)!;
    expect(p().chartName).toBe("full");
    expect(chartLabel(p())).toBe("Matti Meikäläinen");
    services.accounts.updateChartName(uid, "username");
    expect(chartLabel(p())).toBe("nick");
  });
});

describe("drinks", () => {
  test("add, last, undo", () => {
    const { crypto, services, clock } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    services.drinks.add(uid, 12379, "beer");
    clock.now += 60_000;
    services.drinks.add(uid, 15000, "wine");
    expect(services.drinks.last(uid)!.description).toBe("wine");
    expect(services.drinks.undoLast(uid)!.description).toBe("wine");
    expect(services.drinks.last(uid)!.description).toBe("beer");
  });

  test("identical drinks in the same millisecond are both kept", () => {
    const { crypto, services } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    services.drinks.add(uid, 1000, "shot");
    services.drinks.add(uid, 1000, "shot");
    expect(services.drinks.since(uid, 0)).toHaveLength(2);
  });

  test("late logging spreads drinks from `hours` ago to now", () => {
    const { crypto, services, clock } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    services.drinks.addLate(uid, [{ description: "a", mg: 1 }, { description: "b", mg: 2 }, { description: "c", mg: 3 }], 2);
    const times = services.drinks.since(uid, 0).map((d) => (clock.now - d.createdAt) / HOUR_MS);
    expect(times).toEqual([2, 1, 0]);
  });

  test("recentUnique skips repeats and late-logged drinks", () => {
    const { crypto, services, clock } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    for (const d of ["beer", "wine", "beer", "Jälkikellotus 33cl 4.7%"]) {
      services.drinks.add(uid, 1000, d);
      clock.now += 1000;
    }
    expect(services.drinks.recentUnique(uid, 2, ["Jälkikellotus", "Late entry"]).map((d) => d.description)).toEqual(["beer", "wine"]);
  });

  test("ebac reacts to drinks", () => {
    const { crypto, services, clock } = setup();
    const uid = crypto.identityKey("telegram", TG_ID);
    services.accounts.upsert(uid, profile);
    services.drinks.add(uid, 12379, "beer");
    clock.now += HOUR_MS;
    expect(services.drinks.ebac(uid).permilles).toBeGreaterThan(0.05);
  });
});

describe("groups", () => {
  test("join, list, leave", () => {
    const { crypto, services, clock } = setup();
    const a = crypto.identityKey("telegram", 1);
    const b = crypto.identityKey("telegram", 2);
    services.accounts.upsert(a, { ...profile, name: "alice" });
    services.accounts.upsert(b, { ...profile, name: "bob" });
    services.groups.join(a, -100);
    services.groups.join(b, -100);
    services.drinks.add(a, 30000, "x");
    clock.now += HOUR_MS;
    const list = services.groups.memberStatuses(-100);
    expect(list.map((s) => s.name)).toEqual(["alice"]); // bob hasn't drunk
    expect(list[0]!.permilles).toBeGreaterThan(0);
    expect(list[0]!.std12h).toBeCloseTo(2.5, 5);
    services.groups.leave(a, -100);
    expect(services.groups.memberStatuses(-100)).toEqual([]);
    expect(services.groups.memberStatuses(-200)).toEqual([]);
  });

  test("deleting an account removes everything", () => {
    const { crypto, services, db } = setup();
    const a = crypto.identityKey("telegram", 1);
    services.accounts.upsert(a, profile);
    services.groups.join(a, -100);
    services.drinks.add(a, 1000, "x");
    services.pending.set(a, { kind: "customDrink" });
    services.accounts.delete(a);
    for (const table of ["users", "drinks", "group_members", "pending"]) {
      expect((db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0);
    }
  });
});

describe("stats", () => {
  test("returns anonymous average and median distributions", () => {
    const { crypto, services } = setup();
    const a = crypto.identityKey("telegram", 1);
    const b = crypto.identityKey("telegram", 2);
    const c = crypto.identityKey("telegram", 3);
    for (const id of [a, b, c]) services.accounts.upsert(id, profile);
    services.groups.join(a, -100);
    services.groups.join(b, -100);
    services.groups.join(c, -200);
    services.drinks.add(a, 1000, "first");
    services.drinks.add(a, 1000, "second");
    services.drinks.add(b, 1000, "third");

    expect(services.stats.distributions30()).toEqual({
      drinksPerActiveUser30: { average: 1.5, median: 1.5, sampleSize: 2 },
      membersPerGroup: { average: 1.5, median: 1.5, sampleSize: 2 },
    });
  });

  test("daily activity is bucketed by Helsinki days, not UTC days", () => {
    const { crypto, services, clock } = setup();
    const a = crypto.identityKey("telegram", 1);
    services.accounts.upsert(a, profile);
    // 00:30 on Nov 7 in Helsinki (EET) is still Nov 6 in UTC.
    clock.now = Date.parse("2026-11-06T23:30:00Z");
    services.drinks.add(a, 1000, "after midnight in Helsinki", { at: Date.parse("2026-11-06T22:30:00Z") });
    services.groups.createWeb(a, "after midnight too");
    const days = services.stats.dailyActivity(30);
    expect(days.at(-1)).toEqual({ day: "2026-11-07", drinks: 1, newUsers: 0, newGroups: { telegram: 0, discord: 0, web: 1 } });
    expect(days.at(-2)?.newGroups).toEqual({ telegram: 0, discord: 0, web: 0 });
    expect(days.at(-2)?.day).toBe("2026-11-06");
    expect(days.at(-2)?.drinks).toBe(0);
  });

  test("trends cover any range in steps that fit it, over the change of clocks too", () => {
    const { crypto, db, services, clock } = setup();
    const a = crypto.identityKey("telegram", 1);
    clock.now = Date.parse("2026-03-20T10:00:00Z");
    services.accounts.upsert(a, profile);
    clock.now = Date.parse("2026-03-30T09:20:00Z"); // summer time began on Sunday the 29th
    const add = (at: string) => services.drinks.add(a, 1000, at, { at: Date.parse(at) });
    add("2026-03-28T21:59:00Z"); // 23.59 on the 28th
    add("2026-03-28T22:00:00Z"); // 00.00 on the 29th, a day of 23 hours
    add("2026-03-29T20:59:00Z"); // 23.59 on the 29th
    add("2026-03-29T21:00:00Z"); // 00.00 on the 30th
    services.groups.createWeb(a, "kilit");
    db.run("INSERT INTO local_account_usage (day, event, uses) VALUES ('2026-03-28', 'used', 5), ('2026-03-30', 'used', 3), ('2026-03-30', 'started', 2)");

    const days = services.stats.trends(Date.parse("2026-03-24T12:00:00Z"));
    expect(days.timed.step).toBe("day");
    expect(days.timed.at.slice(-3).map((at) => new Date(at).toISOString())).toEqual(["2026-03-27T22:00:00.000Z", "2026-03-28T22:00:00.000Z", "2026-03-29T21:00:00.000Z"]);
    expect(days.timed.counts.drinks).toEqual([0, 0, 0, 0, 1, 2, 1]);
    expect(days.timed.counts.web.at(-1)).toBe(1);
    expect(days.timed.counts.telegram.at(-1)).toBe(0);
    expect(days.daily.counts.localUsed.slice(-3)).toEqual([5, 0, 3]);

    // One day of 23 hours, and its one daily count
    const hours = services.stats.trends(days.timed.at[5], days.timed.at[6]);
    expect(hours.timed).toMatchObject({ step: "hour", end: days.timed.at[6]! });
    expect(hours.timed.at).toHaveLength(23);
    expect([hours.timed.counts.drinks[0], hours.timed.counts.drinks[22]]).toEqual([1, 1]);
    expect(hours.daily).toMatchObject({ step: "day", at: [days.timed.at[5]!], end: days.timed.at[6]! });

    // Weeks from Monday; the browsers used are an average of the days begun
    const weeks = services.stats.trends(clock.now - 200 * DAY_MS);
    expect(weeks.timed.step).toBe("week");
    expect(weeks.timed.counts.drinks.slice(-2)).toEqual([3, 1]);
    expect(weeks.daily.counts.localUsed.slice(-2)).toEqual([0.7, 3]);
    expect(weeks.daily.counts.localStarted.at(-1)).toBe(2);

    const months = services.stats.trends(Date.parse("2020-01-15T00:00:00Z"));
    expect(months.timed).toMatchObject({ step: "month", end: Date.parse("2026-03-31T21:00:00Z") });
    expect(months.timed.at).toHaveLength(6 * 12 + 3);
    expect(months.timed.counts.drinks.at(-1)).toBe(4);

    // Everything: from the first account
    expect(services.stats.trends().first).toBe(Date.parse("2026-03-20T10:00:00Z"));
    expect(services.stats.trends().timed.at[0]).toBe(Date.parse("2026-03-19T22:00:00Z"));
  });

  test("group top list and totals", () => {
    const { crypto, services } = setup();
    const a = crypto.identityKey("telegram", 1);
    const b = crypto.identityKey("telegram", 2);
    services.accounts.upsert(a, { ...profile, name: "alice" });
    services.accounts.upsert(b, { ...profile, name: "bob" });
    services.groups.join(a, -100);
    services.groups.join(b, -100);
    services.drinks.add(a, 12000, "x");
    services.drinks.add(b, 12000, "x");
    services.drinks.add(b, 12000, "y");
    const g = services.stats.group(-100, "count", 7);
    expect(g.top).toEqual([{ name: "bob", value: 2 }, { name: "alice", value: 1 }]);
    expect(g.grams).toBe(36);
    expect(g.dayCount).toBe(7);
    expect(services.stats.global().drinks).toBe(3);
    expect(services.stats.global().top).toEqual([2, 1]);
  });
});

describe("pending", () => {
  test("expires after a day", () => {
    const { services, clock } = setup();
    services.pending.set("u", { kind: "editWeight" });
    expect(services.pending.get("u")).toEqual({ kind: "editWeight" });
    clock.now += 25 * HOUR_MS;
    expect(services.pending.get("u")).toBeNull();
  });
});
