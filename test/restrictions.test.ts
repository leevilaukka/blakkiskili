import { describe, expect, test } from "bun:test";
import { RateLimiter, type Escalation } from "../src/bot/ratelimit.ts";
import { restrictionText, suspendedView } from "../src/bot/restricted.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { setup, tg } from "./helpers.ts";

function world() {
  const w = setup();
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
  const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
  return { ...w, alice, bob, r: w.services.restrictions };
}

describe("Restrictions", () => {
  test("set, in force until they end, then pruned", () => {
    const { r, alice, bob, clock } = world();
    expect(r.blocking(alice.id, "products")).toBeNull();
    expect(r.set(alice.id, "products", clock.now + HOUR_MS)).toBe(true);
    expect(r.blocking(alice.id, "products")).toEqual({ scope: "products", until: clock.now + HOUR_MS, createdAt: clock.now });
    expect(r.blocking(alice.id, "reports")).toBeNull();
    expect(r.blocking(alice.id, "all")).toBeNull();
    expect(r.blocking(bob.id, "products")).toBeNull();

    clock.now += HOUR_MS;
    expect(r.blocking(alice.id, "products")).toBeNull();
    expect(r.list()).toEqual([]);
    expect(r.prune()).toBe(1);
    expect(r.prune()).toBe(0);
  });

  test("'all' covers every scope, and the longer one wins", () => {
    const { r, alice, clock } = world();
    r.set(alice.id, "products", clock.now + 2 * HOUR_MS);
    r.set(alice.id, "all", clock.now + HOUR_MS);
    expect(r.blocking(alice.id, "reports")?.scope).toBe("all");
    expect(r.blocking(alice.id, "products")).toMatchObject({ scope: "products", until: clock.now + 2 * HOUR_MS });
    r.set(alice.id, "all", null); // replaces the timed one: until lifted
    expect(r.blocking(alice.id, "products")).toMatchObject({ scope: "all", until: null });
    expect(r.forAccount(alice.id).map((x) => x.scope)).toEqual(["all", "products"]);

    expect(r.lift(alice.id, "all")).toBe(true);
    expect(r.lift(alice.id, "all")).toBe(false);
    expect(r.blocking(alice.id, "all")).toBeNull();
  });

  test("refuses times already past and unknown accounts; goes with the account", () => {
    const { r, alice, clock, services } = world();
    expect(r.set(alice.id, "all", clock.now)).toBe(false);
    expect(r.set("no-such-account", "all", null)).toBe(false);
    r.set(alice.id, "reports", null);
    expect(r.list()).toEqual([{ accountId: alice.id, scope: "reports", until: null, createdAt: clock.now }]);
    services.accounts.delete(alice.id);
    expect(r.list()).toEqual([]);
  });

  test("are in the account's data export", () => {
    const { r, alice, clock, services } = world();
    r.set(alice.id, "products", clock.now + HOUR_MS);
    const data = services.accounts.exportGdpr(alice.id)!["account.json"] as any;
    expect(data.restrictions).toEqual([{ scope: "products", until: new Date(clock.now + HOUR_MS).toISOString(), createdAt: new Date(clock.now).toISOString() }]);
  });

  test("stop adding, changing and reporting user-added products", () => {
    const { r, alice, bob, services } = world();
    const beer = { ean: "4006381333948", kind: "olut" as const, name: "Kalja", sizeL: 0.33, abv: 4.7, kcal100: null };
    expect(services.customProducts.save(beer, alice.id, false).ok).toBe(true);

    r.set(alice.id, "products", null);
    expect(services.customProducts.save({ ...beer, name: "Muutettu" }, alice.id, false)).toMatchObject({ ok: false, reason: "restricted", restriction: { scope: "products" } });
    expect(services.customProducts.save({ ...beer, ean: "4006381333955" }, alice.id, false)).toMatchObject({ ok: false, reason: "restricted" });
    expect(services.customProducts.save({ ...beer, ean: "4006381333962" }, bob.id, false).ok).toBe(true); // others can

    r.set(bob.id, "reports", null);
    expect(services.customProducts.report(beer.ean, bob.id, "väärä prosentti")).toMatchObject({ ok: false, reason: "restricted", restriction: { scope: "reports" } });
    expect(services.customProducts.report(beer.ean, alice.id, "väärä prosentti")).toMatchObject({ ok: true });

    // Removing their own still works: it only takes their contribution away.
    expect(services.customProducts.delete(beer.ean, alice.id, false)).toBe(true);
  });

  test("texts say what and until when", () => {
    const at = Date.parse("2026-12-15T16:00:00Z"); // 18.00 in Helsinki
    expect(restrictionText({ scope: "products", until: at, createdAt: 0 })).toContain("tuotteiden lisäämisen ja muokkaamisen 15.12.2026 18:00 asti");
    expect(restrictionText({ scope: "reports", until: null, createdAt: 0 })).toContain("virheilmoitusten lähettämisen toistaiseksi");
    const view = suspendedView({ scope: "all", until: null, createdAt: 0 });
    expect(view.text).toContain("/tiedot");
    expect(view.keyboard.flat().map((b) => (b as { callback_data: string }).callback_data)).toEqual(["m:h", "m:ad"]);
  });
});

describe("RateLimiter cooldowns", () => {
  const escalation: Escalation = { strikes: 2, withinMs: 10 * MINUTE_MS, firstMs: 10 * MINUTE_MS, maxMs: 30 * MINUTE_MS, resetMs: 24 * HOUR_MS };
  const flood = (l: RateLimiter, n = 4) => Array.from({ length: n }, () => l.hit("u"));

  test("without an escalation, floods are only limited", () => {
    let t = 0;
    const l = new RateLimiter(2, MINUTE_MS, () => t);
    for (let i = 0; i < 5; i++) {
      expect(flood(l)).toEqual(["ok", "ok", "warn", "drop"]);
      t += MINUTE_MS;
    }
    expect(l.cooldownLeft("u")).toBe(0);
  });

  test("repeated floods earn a cooldown that doubles up to the max, and a quiet day resets it", () => {
    let t = 0;
    const l = new RateLimiter(2, MINUTE_MS, () => t, escalation);
    expect(flood(l)).toEqual(["ok", "ok", "warn", "drop"]);
    t += MINUTE_MS;
    expect(flood(l)).toEqual(["ok", "ok", "cooldown", "drop"]);
    expect(l.cooldownLeft("u")).toBe(10 * MINUTE_MS);
    expect(l.hit("other")).toBe("ok"); // only them

    t += 9 * MINUTE_MS;
    expect(l.hit("u")).toBe("drop"); // still in it, nothing gets through
    t += MINUTE_MS;
    expect(flood(l, 2)).toEqual(["ok", "ok"]);

    // Again: twice as long, then the max
    expect(flood(l, 2)).toEqual(["warn", "drop"]);
    t += MINUTE_MS;
    expect(flood(l, 3)).toEqual(["ok", "ok", "cooldown"]);
    expect(l.cooldownLeft("u")).toBe(20 * MINUTE_MS);
    t += 20 * MINUTE_MS;
    flood(l);
    t += MINUTE_MS;
    flood(l);
    expect(l.cooldownLeft("u")).toBe(30 * MINUTE_MS);

    // Quiet for a day after it: back to the first length, and one flood is only a warning
    t += 30 * MINUTE_MS + 24 * HOUR_MS;
    expect(flood(l)).toEqual(["ok", "ok", "warn", "drop"]);
    t += MINUTE_MS;
    expect(flood(l)).toEqual(["ok", "ok", "cooldown", "drop"]);
    expect(l.cooldownLeft("u")).toBe(10 * MINUTE_MS);
  });

  test("floods far apart don't add up", () => {
    let t = 0;
    const l = new RateLimiter(2, MINUTE_MS, () => t, escalation);
    for (let i = 0; i < 4; i++) {
      expect(flood(l)).toEqual(["ok", "ok", "warn", "drop"]);
      t += 11 * MINUTE_MS;
    }
  });
});
