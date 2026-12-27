import { afterEach, describe, expect, test } from "bun:test";
import { nightOf } from "../src/lib/hangover.ts";
import { DAY_MS, HOUR_MS } from "../src/lib/units.ts";
import { DRINKS_LATER_MS, monthsBefore } from "../src/services/olddrinks.ts";
import type { Me, OldDrinksView } from "../shared/api.ts";
import { OLD_DRINKS_MONTHS } from "../shared/olddrinks.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const BODY = { weight: 80, height: 180, gender: "mies" as const };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function world() {
  const w = setup();
  const [alice, bob] = [1, 2].map((n) => w.services.accounts.register(tg(n), { name: `p${n}`, ...BODY }).profile) as [any, any];
  const { drinks, calibration, hangovers, oldDrinks } = w.services;
  const reading = (id: string, at: number) =>
    calibration.add(id, BODY, { measuredAt: at, value: 0.5, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
  /** An evening of three drinks from `at`, a reading after them and the morning's rating. */
  const evening = (id: string, at: number) => {
    for (const h of [0, 1, 2]) drinks.add(id, 24_000, "Olut", { at: at + h * HOUR_MS });
    reading(id, at + 4 * HOUR_MS);
    hangovers.rate(id, nightOf(at).key, 2);
  };
  const left = (id: string) => ({ drinks: drinks.since(id, 0).length, readings: calibration.list(id).length, mornings: hangovers.ratings(id).length });
  return { ...w, alice, bob, evening, left, reading, drinks, calibration, hangovers, oldDrinks };
}

describe("months back", () => {
  const back = (from: string, months: number) => new Date(monthsBefore(Date.parse(from), months)).toISOString();
  test("the same day and time, or the shorter month's last day", () => {
    expect(back("2026-12-28T10:30:00.000Z", 14)).toBe("2025-10-28T10:30:00.000Z");
    expect(back("2027-04-30T10:00:00.000Z", 14)).toBe("2026-02-28T10:00:00.000Z");
    expect(back("2028-02-29T10:00:00.000Z", 24)).toBe("2026-02-28T10:00:00.000Z");
    expect(back("2027-01-31T00:00:00.000Z", 60)).toBe("2022-01-31T00:00:00.000Z");
  });

  test("the shortest age leaves the whole previous year for January's review", () => {
    expect(monthsBefore(Date.parse("2027-01-31T22:00:00Z"), Math.min(...OLD_DRINKS_MONTHS))).toBeLessThan(Date.parse("2026-01-01T00:00:00Z") - DRINKS_LATER_MS);
  });
});

describe("old drinks deleted automatically", () => {
  test("off unless chosen: nothing is ever deleted", () => {
    const w = world();
    w.evening(w.alice.id, w.clock.now - 3000 * DAY_MS);
    expect(w.oldDrinks.get(w.alice.id)).toBeNull();
    expect(w.oldDrinks.purge()).toEqual({ accounts: 0, drinks: 0, readings: 0, mornings: 0 });
    expect(w.left(w.alice.id)).toEqual({ drinks: 3, readings: 1, mornings: 1 });
  });

  test("choosing an age deletes what is older at once, as announced, and only one's own", () => {
    const w = world();
    for (const id of [w.alice.id, w.bob.id]) {
      w.evening(id, w.clock.now - 1500 * DAY_MS);
      w.evening(id, w.clock.now - 800 * DAY_MS);
      w.evening(id, w.clock.now - 100 * DAY_MS);
    }
    const due = w.oldDrinks.due(w.alice.id, 24);
    expect(due).toEqual({ drinks: 6, readings: 2, mornings: 2 });
    expect(w.left(w.alice.id).drinks).toBe(9); // asking deletes nothing
    expect(w.oldDrinks.set(w.alice.id, 24)).toEqual(due);
    expect(w.oldDrinks.get(w.alice.id)).toBe(24);
    expect(w.left(w.alice.id)).toEqual({ drinks: 3, readings: 1, mornings: 1 });
    expect(w.left(w.bob.id)).toEqual({ drinks: 9, readings: 3, mornings: 3 });
  });

  test("the job deletes what grows too old, and nothing after it is turned off", () => {
    const w = world();
    w.evening(w.alice.id, w.clock.now - 10 * DAY_MS);
    w.evening(w.bob.id, w.clock.now - 10 * DAY_MS);
    w.oldDrinks.set(w.alice.id, 14);
    w.oldDrinks.set(w.bob.id, 14);
    expect(w.oldDrinks.set(w.bob.id, null)).toEqual({ drinks: 0, readings: 0, mornings: 0 });
    expect(w.oldDrinks.purge().accounts).toBe(0);
    w.clock.now += 450 * DAY_MS;
    expect(w.oldDrinks.purge()).toEqual({ accounts: 1, drinks: 3, readings: 1, mornings: 1 });
    expect(w.left(w.alice.id)).toEqual({ drinks: 0, readings: 0, mornings: 0 });
    expect(w.left(w.bob.id)).toEqual({ drinks: 3, readings: 1, mornings: 1 });
  });

  test("a reading or morning that is kept has every drink its numbers are worked out from", () => {
    const w = world();
    const limit = monthsBefore(w.clock.now, 14);
    // Something every 5 hours over the weeks around the limit, so that it always cuts through a night.
    for (let at = limit - 14 * DAY_MS; at < limit + 7 * DAY_MS; at += 5 * HOUR_MS) {
      w.drinks.add(w.alice.id, 18_000, "Olut", { at });
      w.reading(w.alice.id, at + HOUR_MS);
      w.hangovers.rate(w.alice.id, nightOf(at).key, 1);
    }
    const items = () => new Map(w.calibration.items(w.alice.id).map((i) => [i.id, i.comparisons]));
    const mornings = () => new Map(w.hangovers.nights(w.services.accounts.get(w.alice.id)!).map((n) => [n.night.key, n]));
    const before = { items: items(), mornings: mornings() };
    w.oldDrinks.set(w.alice.id, 14);
    const after = { items: items(), mornings: mornings() };
    expect(after.items.size).toBeGreaterThan(20);
    expect(after.items.size).toBeLessThan(before.items.size);
    expect(after.mornings.size).toBeGreaterThan(5);
    expect(after.mornings.size).toBeLessThan(before.mornings.size);
    for (const [id, c] of after.items) expect(c).toEqual(before.items.get(id)!);
    for (const [key, n] of after.mornings) expect(n).toEqual(before.mornings.get(key)!);
  });

  test("the choice is in the personal-data export", () => {
    const w = world();
    const account = () => (w.services.accounts.exportGdpr(w.alice.id)!["account.json"] as any).account.deletesOldDrinksAfterMonths;
    expect(account()).toBeNull();
    w.oldDrinks.set(w.alice.id, 36);
    expect(account()).toBe(36);
  });
});

describe("on the website", () => {
  test("what would go, the choice in /api/me, and ages that aren't offered refused", async () => {
    const w = world();
    const app = serveTestApp({ services: w.services, botToken: "123:T", botUsername: "kili_bot", origin: ORIGIN, adminIds: [] });
    cleanups.push(app.close);
    const cookie = `__Host-kili=${w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken}`;
    const call = (method: string, path: string, body?: unknown) =>
      app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1" }, body: body === undefined ? undefined : JSON.stringify(body) }));
    const me = async () => ((await (await call("GET", "/api/me")).json()) as Me).deleteOldMonths;
    const PATH = "/api/account/old-drinks";
    w.evening(w.alice.id, w.clock.now - 800 * DAY_MS);

    const view = (await (await call("GET", PATH)).json()) as OldDrinksView;
    expect(view.months).toBeNull();
    expect(view.due.map((d) => [d.months, d.drinks])).toEqual([[14, 3], [24, 3], [36, 0], [60, 0]]);
    for (const months of [0, 1, 12, -14, "14", 14.5, true, undefined]) expect((await call("PUT", PATH, { months })).status).toBe(400);
    expect(await me()).toBeNull();
    expect(w.left(w.alice.id).drinks).toBe(3);

    expect(await (await call("PUT", PATH, { months: 24 })).json()).toEqual({ months: 24, deleted: { drinks: 3, readings: 1, mornings: 1 } });
    expect(await me()).toBe(24);

    // Later the session alone isn't enough to delete, but is to stop deleting.
    w.clock.now += HOUR_MS;
    expect((await call("PUT", PATH, { months: 14 })).status).toBe(403);
    expect(await me()).toBe(24);
    expect((await call("PUT", PATH, { months: null })).status).toBe(200);
    expect(await me()).toBeNull();
  });
});
