import { describe, expect, test } from "bun:test";
import { setup, tg } from "./helpers.ts";
import { toCsv } from "../src/lib/csv.ts";
import { legacyHash } from "../src/lib/ids.ts";

const TG_ID = 62461364;
const OTHER_ID = 999;
const old = legacyHash(TG_ID);

// Files shaped exactly like the original bot's /data output.
const userCsv = (userid = old) =>
  toCsv(
    ["userid", "nick", "weight", "gender", "height", "read_terms", "read_announcements", "created"],
    [{ userid, nick: "oldnick", weight: 75, gender: "nainen", height: 168, read_terms: true, read_announcements: 12, created: new Date("2018-01-10T12:00:00Z") }],
  );
const drinksCsv = (userid = old) =>
  toCsv(
    ["id", "userid", "alcohol", "description", "created"],
    [
      { id: 1, userid, alcohol: 12379, description: "🍺 33cl 4.7%", created: new Date("2024-05-01T18:30:00Z") },
      { id: 2, userid, alcohol: 15000, description: "=evil", created: new Date("2024-05-01T19:00:00Z") },
      { id: 3, userid, alcohol: "garbage", description: "x", created: new Date("2024-05-01T19:30:00Z") },
    ],
  );
const legacyGroup = legacyHash(-1001234567890);
const groupsCsv = (userid = old) => toCsv(["userid", "groupid"], [{ userid, groupid: legacyGroup }]);

describe("importer", () => {
  test("imports profile, drinks and groups that belong to the sender", async () => {
    const { crypto, services } = setup();

    expect(await services.importer.import(userCsv(), TG_ID, "currentname")).toEqual({ ok: true, kind: "user", created: true });
    const p = services.accounts.byIdentity(crypto.identityKey("telegram", TG_ID))!;
    const uid = p.id;
    expect(p).toMatchObject({ name: "currentname", weight: 75, height: 168, gender: "nainen", acceptedTerms: true });
    expect(p.createdAt).toBe(Date.parse("2018-01-10T12:00:00Z"));

    expect(await services.importer.import(drinksCsv(), TG_ID, "")).toEqual({ ok: true, kind: "drinks", inserted: 2, duplicates: 0, invalid: 1 });
    const drinks = services.drinks.since(uid, 0);
    expect(drinks.map((d) => d.description)).toEqual(["🍺 33cl 4.7%", "=evil"]);

    expect(await services.importer.import(groupsCsv(), TG_ID, "")).toEqual({ ok: true, kind: "groups", groups: 1 });
  });

  test("re-importing doesn't duplicate drinks", async () => {
    const { crypto, services } = setup();
    await services.importer.import(userCsv(), TG_ID, "n");
    const uid = services.identities.accountOf(crypto.identityKey("telegram", TG_ID))!;
    await services.importer.import(drinksCsv(), TG_ID, "n");
    expect(await services.importer.import(drinksCsv(), TG_ID, "n")).toMatchObject({ inserted: 0, duplicates: 2 });
    expect(services.drinks.since(uid, 0)).toHaveLength(2);
  });

  test("rejects someone else's export", async () => {
    const { crypto, services } = setup();
    expect(await services.importer.import(userCsv(), OTHER_ID, "n")).toEqual({ ok: false, reason: "not_yours" });
    expect(services.accounts.byIdentity(crypto.identityKey("telegram", OTHER_ID))).toBeNull();
  });

  test("rejects a file that mixes in someone else's rows", async () => {
    const { services } = setup();
    await services.importer.import(userCsv(), TG_ID, "n");
    const mixed = drinksCsv() + `9,${legacyHash(OTHER_ID)},1000,x,2024-05-01T19:00:00.000Z\r\n`;
    expect(await services.importer.import(mixed, TG_ID, "n")).toEqual({ ok: false, reason: "not_yours" });
  });

  test("drinks need an account first; unknown files are rejected", async () => {
    const { services } = setup();
    expect(await services.importer.import(drinksCsv(), TG_ID, "n")).toEqual({ ok: false, reason: "no_account" });
    expect(await services.importer.import("foo,bar\r\n1,2\r\n", TG_ID, "n")).toEqual({ ok: false, reason: "unknown_format" });
    expect(services.importer.peek(drinksCsv())).toBe("drinks");
    const wide = Array.from({ length: 100 }, (_, i) => `c${i}`).join(",") + "\r\n";
    expect(await services.importer.import(wide, TG_ID, "n")).toEqual({ ok: false, reason: "too_big" });
  });

  test("imported group memberships are adopted when the group uses the bot", async () => {
    const { crypto, services } = setup();
    await services.importer.import(userCsv(), TG_ID, "n");
    await services.importer.import(groupsCsv(), TG_ID, "n");
    const uid = services.identities.accountOf(crypto.identityKey("telegram", TG_ID))!;
    expect(services.groups.legacyMembers(-42)).toEqual([]); // some other chat
    expect(services.groups.legacyMembers(-1001234567890)).toEqual([uid]);
    services.groups.adoptLegacyMember(uid, -1001234567890);
    expect(services.groups.isMember(uid, -1001234567890)).toBe(true);
    expect(services.groups.legacyMembers(-1001234567890)).toEqual([]); // only once
  });

  test("our own /data export can be re-imported", async () => {
    const { crypto, services } = setup();
    const uid = services.accounts.register(tg(TG_ID), { name: "n", weight: 70, height: 170, gender: "mies" }).profile.id;
    services.drinks.add(uid, 12379, "🍺 33cl 4.7%", { kcal: 132 });
    services.drinks.add(uid, 12000, "🍺 Karhu 4,6 (33 cl)", { at: 1, productId: "700001" });
    services.groups.join(uid, -5);
    const files = services.accounts.exportCsv(uid, TG_ID)!;
    services.accounts.delete(uid);

    expect(services.accounts.byIdentity(crypto.identityKey("telegram", TG_ID))).toBeNull();

    for (const f of files) {
      const r = await services.importer.import(f.csv, TG_ID, "n");
      expect(r.ok).toBe(true);
    }
    // A new account, linked to the same Telegram login
    const again = services.accounts.byIdentity(crypto.identityKey("telegram", TG_ID))!;
    expect(again.id).not.toBe(uid);
    // Product numbers and energy survive the round trip; unknown energy stays unknown
    expect(services.drinks.since(again.id, 0).map((d) => [d.productId, d.kcal])).toEqual([
      ["700001", null],
      [null, 132],
    ]);
    expect(again.weight).toBe(70);
  });
});

describe("a big file", () => {
  const ROWS = 40_000;
  const AT = Date.parse("2024-05-01T18:30:00Z");
  const bigCsv = (rows = ROWS, last = "Olut") =>
    `userid,alcohol,description,created\r\n${Array.from({ length: rows }, (_, i) => `${old},12000,${i === rows - 1 ? last : "Olut"},${new Date(AT - i * 60_000).toISOString()}`).join("\r\n")}\r\n`;
  const world = () => {
    const w = setup();
    const id = w.services.accounts.register(tg(TG_ID), { name: "n", weight: 70, height: 170, gender: "mies" }).profile.id;
    const count = () => (w.db.query("SELECT count(*) AS n FROM drinks WHERE user_id = ?").get(id) as { n: number }).n;
    return { ...w, id, count };
  };

  test("lets others work while it is read, and shows nothing of itself before it is all there", async () => {
    const { services, id, count } = world();
    const friend = services.accounts.register(tg(2), { name: "f", weight: 70, height: 170, gender: "mies" }).profile.id;
    const seen = new Set<number>();
    let turns = 0;
    let running = true;
    const others = (async () => {
      while (running) {
        await new Promise((resolve) => setImmediate(resolve));
        if (!running) break;
        turns += 1;
        seen.add(count());
        services.drinks.add(friend, 12_000, `Toisen ${turns}`);
      }
    })();
    const result = await services.importer.import(bigCsv(), TG_ID, "n");
    running = false;
    await others;
    expect(result).toEqual({ ok: true, kind: "drinks", inserted: ROWS, duplicates: 0, invalid: 0 });
    expect(turns).toBeGreaterThan(3);
    expect([...seen].filter((n) => n !== 0 && n !== ROWS)).toEqual([]);
    expect(services.drinks.since(friend, 0)).toHaveLength(turns);
    expect(count()).toBe(ROWS);
    expect(services.drinks.between(id, AT, AT + 1)).toHaveLength(1);
  });

  test("that fails at its last row leaves nothing, keeps what others wrote, and the next import works", async () => {
    const { db, services, count } = world();
    const friend = services.accounts.register(tg(2), { name: "f", weight: 70, height: 170, gender: "mies" }).profile.id;
    db.run("CREATE TRIGGER broken BEFORE INSERT ON drinks WHEN new.description = 'Rikki' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    const failing = services.importer.import(bigCsv(ROWS, "Rikki"), TG_ID, "n");
    setImmediate(() => services.drinks.add(friend, 12_000, "Toisen"));
    await expect(failing).rejects.toThrow("disk full");
    expect(count()).toBe(0);
    expect(services.drinks.since(friend, 0)).toHaveLength(1);
    expect(await services.importer.import(drinksCsv(), TG_ID, "n")).toMatchObject({ ok: true, inserted: 2 });
  });

  test("sent twice at once is imported once, one after the other", async () => {
    const { services, count } = world();
    const results = await Promise.all([1, 2].map(() => services.importer.import(bigCsv(), TG_ID, "n")));
    expect(results).toEqual([
      { ok: true, kind: "drinks", inserted: ROWS, duplicates: 0, invalid: 0 },
      { ok: true, kind: "drinks", inserted: 0, duplicates: ROWS, invalid: 0 },
    ]);
    expect(count()).toBe(ROWS);
  });

  test("of an account deleted while it was read isn't imported", async () => {
    const { db, services, id } = world();
    const importing = services.importer.import(bigCsv(), TG_ID, "n");
    setImmediate(() => services.accounts.delete(id));
    expect(await importing).toEqual({ ok: false, reason: "no_account" });
    expect(db.query("SELECT count(*) AS n FROM drinks").get()).toEqual({ n: 0 });
  });
});
