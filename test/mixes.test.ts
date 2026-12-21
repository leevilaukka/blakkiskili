// Mixed drinks: the recipe checks and totals (src/lib/mix.ts), the API (src/server/api/mixes.ts),
// logging one, and the data export.

import { afterEach, describe, expect, test } from "bun:test";
import { checkMix, MAX_MIXES, mixTotals, type MixPart } from "../src/lib/mix.ts";
import { alcoholMgFromClPercent } from "../src/lib/units.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const gin: MixPart = { name: "Gin", cl: 4, percent: 37.5, kcal100: 220, productId: "123456" };
const tonic: MixPart = { name: "Tonic", cl: 16, percent: 0, kcal100: 35, productId: null };

describe("a mix's totals and checks", () => {
  test("alcohol from the parts with strength, energy only when every part's is known", () => {
    expect(mixTotals([gin, tonic])).toEqual({ cl: 20, alcoholMg: alcoholMgFromClPercent(4, 37.5), kcal: 88 + 56 });
    expect(mixTotals([gin, { ...tonic, kcal100: null }]).kcal).toBeNull();
    // two spirits: their alcohol adds up
    expect(mixTotals([gin, { ...gin, name: "Vermutti", cl: 2, percent: 15 }]).alcoholMg).toBe(alcoholMgFromClPercent(4, 37.5) + alcoholMgFromClPercent(2, 15));
  });

  test("a request becomes a clean recipe, or says why not", () => {
    expect(checkMix({ name: "  Gin\ttonic ", parts: [gin, tonic] })).toEqual({ name: "Gin tonic", parts: [gin, tonic] });
    expect(checkMix({ name: "Pelkkä tonic", parts: [tonic] })).toBe("no_alcohol");
    expect(checkMix({ name: "Ämpäri", parts: [{ ...gin, cl: 100, percent: 60 }] })).toBe("too_much");
    for (const bad of [
      null,
      { name: "", parts: [gin] },
      { name: "x".repeat(61), parts: [gin] },
      { name: "Tyhjä", parts: [] },
      { name: "Liikaa", parts: Array(9).fill(tonic) },
      { name: "Iso", parts: [gin, { ...tonic, cl: 100 }, { ...tonic, cl: 100 }, { ...tonic, cl: 47 }] },
      { name: "Väärä", parts: [{ ...gin, percent: 100 }] },
      { name: "Väärä", parts: [{ ...gin, cl: 0 }] },
      { name: "Väärä", parts: [{ ...gin, kcal100: -1 }] },
      { name: "Väärä", parts: [{ ...gin, productId: "../x" }] },
      { name: "Väärä", parts: [{ ...gin, name: "" }] },
    ]) {
      expect(checkMix(bad)).toBe("invalid_mix");
    }
  });
});

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world() {
  const w = setup();
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
  const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 80, height: 180, gender: "mies" }).profile;
  const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN, auth: { passkeys: false, local: false } });
  apps.push(app);
  const cookieOf = (id: string, login: number) => `__Host-kili=${w.services.webSessions.createSession(id, w.services.identities.key(tg(login))).sessionToken}`;
  const cookies = { alice: cookieOf(alice.id, 1), bob: cookieOf(bob.id, 2) };
  const call = async (who: keyof typeof cookies, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { cookie: cookies[who] };
    if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...w, alice, bob, call };
}

describe("the mixes API", () => {
  test("save, list, edit, log, delete; someone else's is not found", async () => {
    const w = world();
    const saved = await w.call("alice", "POST", "/api/mixes", { name: "Gin tonic", parts: [gin, tonic] });
    expect(saved.status).toBe(200);
    const id = saved.body.saved as number;
    expect(saved.body.mixes).toEqual([{ id, name: "Gin tonic", parts: [gin, tonic], cl: 20, standardDrinks: alcoholMgFromClPercent(4, 37.5) / 12000, kcal: 144 }]);
    expect(saved.body.max).toBe(MAX_MIXES);

    // a stronger one: the change is what logging adds from now on
    const edited = await w.call("alice", "PUT", `/api/mixes/${id}`, { name: "Tupla gin tonic", parts: [{ ...gin, cl: 8 }, tonic] });
    expect(edited.body.mixes[0].name).toBe("Tupla gin tonic");
    const logged = await w.call("alice", "POST", "/api/drinks", { kind: "mix", id });
    expect(logged.status).toBe(201);
    expect(logged.body).toMatchObject({ description: "Tupla gin tonic", alcoholMg: alcoholMgFromClPercent(8, 37.5), kcal: 176 + 56, productId: null });

    expect((await w.call("bob", "GET", "/api/mixes")).body.mixes).toEqual([]);
    expect((await w.call("bob", "POST", "/api/drinks", { kind: "mix", id })).status).toBe(404);
    expect((await w.call("bob", "PUT", `/api/mixes/${id}`, { name: "Oma", parts: [gin] })).status).toBe(404);
    expect((await w.call("bob", "DELETE", `/api/mixes/${id}`)).status).toBe(404);

    expect((await w.call("alice", "POST", "/api/mixes", { name: "Tonic", parts: [tonic] })).body).toMatchObject({ error: "no_alcohol" });
    expect((await w.call("alice", "POST", "/api/mixes", { name: "", parts: [gin] })).status).toBe(400);

    expect((await w.call("alice", "DELETE", `/api/mixes/${id}`)).body.mixes).toEqual([]);
    expect((await w.call("alice", "POST", "/api/drinks", { kind: "mix", id })).status).toBe(404);
  });

  test("at most MAX_MIXES each", async () => {
    const w = world();
    for (let i = 0; i < MAX_MIXES; i++) w.services.mixes.save(w.alice.id, { name: `Drinkki ${i}`, parts: [gin] });
    const full = await w.call("alice", "POST", "/api/mixes", { name: "Yksi liikaa", parts: [gin] });
    expect([full.status, full.body.error]).toEqual([409, "mixes_full"]);
  });

  test("the data export has them, and deleting the account takes them", () => {
    const w = world();
    w.services.mixes.save(w.alice.id, { name: "Gin tonic", parts: [gin, tonic] });
    const gdpr = w.services.accounts.exportGdpr(w.alice.id)!["mixed-drinks.json"] as any;
    expect(gdpr.mixedDrinks).toEqual([
      { id: expect.any(Number), name: "Gin tonic", parts: [gin, tonic], alcoholMg: alcoholMgFromClPercent(4, 37.5), kcal: 144, createdAt: expect.any(String), updatedAt: expect.any(String) },
    ]);
    w.services.accounts.delete(w.alice.id);
    expect(w.db.query("SELECT count(*) AS n FROM mixes").get()).toEqual({ n: 0 });
  });
});
