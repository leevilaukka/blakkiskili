// The site without a connection (web/src/lib/offline/): the copy GET /api/offline gives, and the
// estimate worked out from it, which must be the server's own once the waiting drinks are sent.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { findPreset } from "../src/lib/catalog.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import type { Dashboard, DrinkItem, OfflineCopy } from "../shared/api.ts";
import type { QueuedDrink } from "../web/src/lib/drinks/outbox-core.ts";
import { forgetCopy, MAX_AGE_MS, noteLogged, readCopy, saveCopy } from "../web/src/lib/offline/copy.ts";
import { offlineDashboard, waitingMg } from "../web/src/lib/offline/core.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world() {
  const w = setup();
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
  const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN });
  apps.push(app);
  const cookie = `__Host-kili=${w.services.webSessions.createSession(alice.id, w.services.identities.key(tg(1))).sessionToken}`;
  const call = async <T>(method: string, path: string, body?: unknown) =>
    (await (await app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN, "x-kili": "1", "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }))).json()) as T;
  const drink = (ago: number, id: string) => {
    const p = findPreset(id)!;
    return w.services.drinks.add(alice.id, p.mg, p.name, { at: w.clock.now - ago, kcal: p.kcal });
  };
  return { ...w, alice, call, drink };
}

const comparable = (d: Dashboard) => ({ // the line's colour (slot) too
  permille: d.permille,
  soberAt: d.soberAt,
  session: { ...d.session, kcal: null, unknownKcal: null, drinks: d.session.drinks.map(({ createdAt, alcoholMg }) => ({ createdAt, alcoholMg })) },
  chart: { ...d.chart, lines: d.chart.lines },
  calibration: d.calibration,
});

describe("the estimate without a connection", () => {
  for (const model of [false, true]) {
    test(`is the server's${model ? " with the account's own model" : ""}, 50 hours on and with drinks waiting`, async () => {
      const w = world();
      w.drink(80 * HOUR_MS, "b50"); // out of the window
      w.drink(9 * HOUR_MS, "s40"); // an earlier session, still burning
      w.drink(9 * HOUR_MS - 1, "s40");
      w.drink(30 * MINUTE_MS, "b33a");
      const copy = await w.call<OfflineCopy>("GET", "/api/offline");
      expect(copy.drinks).toHaveLength(3);
      expect(copy.me.weight).toBe(70);
      const favourite = copy.drinks[0]!;
      if (model) copy.model = [{ from: w.clock.now - HOUR_MS, params: { doseFactor: 1.1, eliminationRate: 0.12 } }];

      const start = w.clock.now;
      const at = (h: number) => start + h * HOUR_MS;
      const waiting: QueuedDrink[] = [
        { key: "k".repeat(16), owner: "o", label: "Olut", request: { kind: "preset", id: "b50", at: at(1), key: "k".repeat(16) } },
        { key: "l".repeat(16), owner: "o", label: "Oma", request: { kind: "custom", cl: 33, percent: 4.7, at: at(48), key: "l".repeat(16) } },
        { key: "m".repeat(16), owner: "o", label: "Shotti", standardDrinks: favourite.standardDrinks, request: { kind: "again", drinkId: favourite.id, at: at(49.5), key: "m".repeat(16) } },
      ];
      w.clock.now = at(50);
      const here = offlineDashboard(copy, waiting, w.clock.now);
      // Worked out again over its own answer (the home page does): each waiting drink still once.
      expect(offlineDashboard(copy, waiting, w.clock.now, here.session.drinks)).toEqual(here);
      for (const d of waiting) await w.call("POST", "/api/drinks", d.request);
      const server = await w.call<Dashboard>("GET", "/api/dashboard");
      expect(here.session.drinks).toHaveLength(2);
      expect(here.permille).toBeGreaterThan(0);
      if (!model) return void expect(comparable(here)).toEqual(comparable(server));
      expect(here.permille).not.toBe(server.permille);
      expect(here.calibration).toEqual({ doseFactor: 1.1, eliminationRate: 0.12, since: copy.model[0]!.from });
    });
  }

  test("a drink whose amount isn't known is left out, and two of one millisecond both count", async () => {
    const w = world();
    const copy = await w.call<OfflineCopy>("GET", "/api/offline");
    const one = (key: string, request: object): QueuedDrink => ({ key, owner: "o", label: key, request: { ...request, at: w.clock.now - HOUR_MS, key } as QueuedDrink["request"] });
    const unknown = one("a", { kind: "repeat" });
    expect(waitingMg(unknown)).toBeNull();
    expect(offlineDashboard(copy, [unknown, one("b", { kind: "preset", id: "b50" }), one("c", { kind: "preset", id: "b50" })], w.clock.now).session.drinks).toHaveLength(2);
  });

  test("a drink the server told of since the copy counts once", async () => {
    const w = world();
    w.drink(HOUR_MS, "b50");
    const copy = await w.call<OfflineCopy>("GET", "/api/offline");
    w.drink(30 * MINUTE_MS, "b50");
    const server = await w.call<Dashboard>("GET", "/api/dashboard");
    expect(comparable(offlineDashboard(copy, [], w.clock.now, server.session.drinks))).toEqual(comparable(server));
  });
});

describe("the copy in the browser", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  beforeEach(() => {
    const m = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } });
  });
  afterEach(() => {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  test("takes a logged drink of its own account only, and goes when forgotten or too old", async () => {
    const w = world();
    const copy = await w.call<OfflineCopy>("GET", "/api/offline");
    const owner = copy.me.outboxTag!;
    const drink = (await w.call<DrinkItem>("POST", "/api/drinks", { kind: "preset", id: "b50" }));
    saveCopy({ ...copy, at: Date.now() });
    noteLogged("another", drink);
    expect(readCopy()!.drinks).toHaveLength(0);
    saveCopy({ ...copy, at: Date.now() });
    noteLogged(owner, drink);
    noteLogged(owner, drink);
    expect(readCopy()!.drinks).toEqual([drink]);
    expect(readCopy()!.last).toEqual(drink);
    expect(readCopy(Date.now() + MAX_AGE_MS + 1)).toBeNull();
    expect(readCopy()).toBeNull(); // deleted, not only passed by
    saveCopy({ ...copy, at: Date.now() });
    forgetCopy();
    expect(readCopy()).toBeNull();
  });
});
