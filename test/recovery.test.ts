// What must survive the worst day: a migration stopped halfway, a backup restored into a working
// app, the wrong APP_SECRET, an account deleted with everything that is its own. All on databases
// made here.

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "../src/db/index.ts";
import { MIGRATIONS } from "../src/db/migrations.ts";
import { estimateFor } from "../src/lib/bac.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { writeSnapshot } from "../src/ops/backup.ts";
import { createServices, type Services } from "../src/services/index.ts";
import { RESEARCH_CONSENT_VERSION } from "../src/services/research.ts";
import { countQueries, serveTestApp, setup, TEST_SECRET, tg } from "./helpers.ts";

const crypto = createCrypto(TEST_SECRET);
const NOW = Date.parse("2026-12-20T20:00:00Z");
const ORIGIN = "https://kili.test";
const dirs: string[] = [];
const newDir = () => (dirs.push(mkdtempSync(join(tmpdir(), "kili-test-"))), dirs.at(-1)!);
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const versionOf = (db: Database) => (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
const tablesOf = (db: Database) => (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
/** The whole database: its schema and every row. */
const dump = (db: Database) => ({
  version: versionOf(db),
  schema: db.query("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all(),
  rows: Object.fromEntries(tablesOf(db).map((t) => [t, db.query(`SELECT * FROM "${t}"`).all()])),
});

/** A database as the first version of the bot left it, with two people in a group. */
function firstVersion(path = ":memory:") {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  migrate(db, { to: 1 });
  const user = db.query("INSERT INTO users (id, name_enc, weight, height, gender, accepted_terms_at, created_at, tg_id_enc, last_active_at) VALUES (?, ?, ?, 181, 'nainen', 1, ?, ?, 2000)");
  user.run(crypto.identityKey("telegram", 1), crypto.encrypt("alice"), 83, 1000, crypto.encrypt("1"));
  user.run(crypto.identityKey("telegram", 2), crypto.encrypt("bob"), 90, 1001, null);
  db.run("INSERT INTO groups (id, created_at) VALUES ('g', 5)");
  db.query("INSERT INTO group_members (user_id, group_id, joined_at) SELECT id, 'g', 6 FROM users").run();
  db.query("INSERT INTO drinks (user_id, alcohol_mg, description, created_at) SELECT id, 12000, 'Olut', 7 FROM users").run();
  return db;
}

/** That database, brought up to date, still has what was in it. */
function expectTheirData(db: Database) {
  expect(versionOf(db)).toBe(MIGRATIONS.length);
  expect(db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  const { accounts, drinks, groups, identities } = createServices({ db, crypto, now: () => NOW });
  for (const [n, name, weight] of [[1, "alice", 83], [2, "bob", 90]] as const) {
    const id = identities.accountOf(identities.key(tg(n)))!;
    expect(accounts.get(id)).toMatchObject({ name, weight, height: 181, gender: "nainen" });
    expect(drinks.since(id, 0)).toMatchObject([{ alcoholMg: 12_000, description: "Olut", createdAt: 7 }]);
    expect(groups.groupIdsOf(id)).toEqual(["g"]);
  }
}

describe("migrations", () => {
  test("each one that fails leaves the database as it was, and goes through the next time", () => {
    const db = firstVersion();
    const run = db.run.bind(db);
    for (let v = 2; v <= MIGRATIONS.length; v += 1) {
      const before = dump(db);
      db.run = ((sql: string, ...rest: []) => {
        if (sql === `PRAGMA user_version = ${v}`) throw new Error("disk full");
        return run(sql, ...rest);
      }) as typeof db.run;
      expect(() => migrate(db, { to: v, crypto })).toThrow("disk full");
      db.run = run;
      expect(dump(db)).toEqual(before);
      expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      migrate(db, { to: v, crypto });
      expect(versionOf(db)).toBe(v);
    }
    expectTheirData(db);
    // the same schema as a new database has
    expect(dump(db).schema).toEqual(dump(setup().db).schema);
    // again: nothing to do
    const done = dump(db);
    const queries = countQueries(db);
    expect(queries.during(() => migrate(db, { crypto }))).toBe(1); // the version
    expect(dump(db)).toEqual(done);
  });

  test("55 ends sessions 90 days after their sign-in, and asks those there to confirm", () => {
    const db = firstVersion();
    migrate(db, { to: 54, crypto });
    const day = 24 * 3_600_000;
    const add = db.query("INSERT INTO web_sessions (token_hash, account_id, created_at, last_seen_at, expires_at) SELECT ?, id, ?, ?, ? FROM users LIMIT 1");
    add.run("old", NOW - 80 * day, NOW, NOW + 30 * day);
    add.run("new", NOW, NOW, NOW + 30 * day);
    migrate(db, { crypto });
    expect(db.query("SELECT token_hash AS t, expires_at AS e, verified_at AS v FROM web_sessions ORDER BY t DESC").all()).toEqual([
      { t: "old", e: NOW + 10 * day, v: 0 },
      { t: "new", e: NOW + 30 * day, v: 0 },
    ]);
  });

  // 33 encrypts, 42 rebuilds the accounts' table (everything refers to it), the last one is the newest.
  for (const [moment, version] of [["commit", 33], ["commit", 42], ["commit", MIGRATIONS.length], ["vacuum", MIGRATIONS.length]] as const) {
    test(`the process killed ${moment === "commit" ? `in the middle of migration ${version}` : "between encrypting and rewriting the file"}: the next start finishes, no plaintext left`, () => {
      const path = join(newDir(), "kili.sqlite");
      firstVersion(path).close();
      const died = Bun.spawnSync([process.execPath, join(import.meta.dir, "support/migratekilled.ts"), path, moment, String(version)]);
      expect(died.signalCode).toBe("SIGKILL");
      expect(existsSync(`${path}-wal`)).toBe(true); // as left by a crash
      const db = openDatabase(path, crypto);
      expectTheirData(db);
      db.close();
      // the body data as it was before migration 33: '…nainen' in the rows, as text
      expect(readFileSync(path).toString("latin1")).not.toContain("nainen");
    });
  }
});

/** A year in the life of a few people: something in nearly every table. */
function lived(services: Services, db: Database) {
  const s = services;
  const [alice, bob] = [1, 2].map((n) => s.accounts.register(tg(n), { name: `p${n}`, weight: 70 + n, height: 170, gender: "mies" }).profile.id) as [string, string];
  const accounts = { alice, bob };
  for (const id of [alice, bob]) {
    const identity = s.identities.list(id)[0]!.id;
    s.groups.join(id, -100, "Ryhmä");
    for (let night = 1; night <= 3; night += 1) {
      const start = NOW - night * 48 * HOUR_MS;
      for (let i = 0; i < 4; i += 1) s.drinks.add(id, 14_000, "Olut", { at: start + i * 40 * MINUTE_MS });
      for (const h of [3.5, 4]) s.calibration.add(id, s.accounts.get(id)!, { measuredAt: start + h * HOUR_MS, value: 0.9 - (h - 3.5) * 0.3, unit: "permille", deviceMaker: "A", deviceModel: "B", notes: "muistiinpano" });
      s.hangovers.rate(id, `2026-12-1${8 - night * 2}`, 2);
    }
    expect(s.calibration.setModel(id, "calibrated", true)).toBe("ok");
    const drink = s.drinks.add(id, 24_000, "Avaimellinen", { at: NOW - HOUR_MS });
    s.drinks.setKey(id, drink.id, `logged-of-${id.slice(0, 8)}`);
    const gone = s.drinks.add(id, 12_000, "Peruttu");
    s.drinks.setKey(id, gone.id, `undone-of-${id.slice(0, 8)}`);
    s.drinks.delete(id, gone.id);
    s.favorites.add(id, drink);
    s.research.consent(id, RESEARCH_CONSENT_VERSION);
    s.restrictions.set(id, "products", null);
    s.pending.set(identity, { kind: "register", step: "height", weight: 77 });
    s.push.upsert(id, { endpoint: `https://push.example/${id}`, p256dh: "p", auth: "a" });
    s.identities.createLinkCode(id);
    s.webSessions.createLoginLink(id, identity);
    s.webSessions.createSession(id, identity);
    s.announcements.markSeen(id, [1]);
    s.customProducts.setTrusted(id, true);
    const web = s.groups.createWeb(id, `Bileet ${id.slice(0, 4)}`);
    if (web === "limit") throw new Error("limit");
    s.groups.createInvite(web.id, id);
    s.groups.startJam(web.id, id, HOUR_MS);
    s.screens.create({ groupId: web.id }, id);
    s.screens.create({ accountId: id }, id);
    s.passkeys.add(id, { id: `cred-${id.slice(0, 8)}`, publicKey: new Uint8Array([1, 2, 3]), counter: 0 });
    const sql = (q: string, ...args: (string | number)[]) => db.query(q).run(...args);
    sql("INSERT INTO mixes (user_id, name_enc, parts_enc, alcohol_mg, created_at, updated_at) VALUES (?, ?, ?, 9000, 1, 1)", id, crypto.encrypt("Sekoitus"), crypto.encrypt("[]"));
    sql("INSERT INTO legacy_group_memberships (user_id, legacy_group_id) VALUES (?, 'vanha')", id);
    sql("INSERT INTO custom_products (ean, kind, name, size_l, abv, added_by, created_at, updated_at) VALUES (?, 'olut', 'Oma', 0.33, 5, ?, 1, 1)", id === alice ? "1111" : "2222", id);
    sql("INSERT INTO custom_product_reports (ean, reported_by, message_enc, created_at) VALUES ('1111', ?, ?, 1)", id, crypto.encrypt("väärin"));
    sql("INSERT INTO activity_screens (token_hash, group_id, holder, identity, created_at, expires_at) VALUES (?, ?, ?, ?, 1, 9999999999999)", `token-${id === alice ? 1 : 2}`, web.id, `holder-${id === alice ? 1 : 2}`, identity);
  }
  return accounts;
}

describe("a backup, restored", () => {
  test("taken while the bot writes, put in place of a lost database: everything is there, and works", async () => {
    const dir = newDir();
    const live = openDatabase(join(dir, "kili.sqlite"), crypto);
    const before = createServices({ db: live, crypto, now: () => NOW });
    const { alice, bob } = lived(before, live);
    const cookie = `__Host-kili=${before.webSessions.createSession(alice, null).sessionToken}`;
    const snapshot = writeSnapshot(live, join(dir, "backups"));
    const kept = dump(live);
    const estimate = estimateFor(before.accounts.get(alice)!, before.drinks.since(alice, NOW - 72 * HOUR_MS), NOW);
    const calibrate = before.calibration.overview(alice);
    before.drinks.add(alice, 12_000, "after the backup");
    live.close();

    // A new server: only the snapshot and APP_SECRET (RUNBOOK §4).
    const path = join(newDir(), "kili.sqlite");
    copyFileSync(snapshot, path);
    const db = openDatabase(path, createCrypto(TEST_SECRET));
    expect(dump(db)).toEqual(kept);
    expect(db.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    const services = createServices({ db, crypto, now: () => NOW });
    // signed in by the same Telegram account, with the same numbers
    const id = services.identities.accountOf(services.identities.key(tg(1)))!;
    expect(id).toBe(alice);
    expect(estimateFor(services.accounts.get(id)!, services.drinks.since(id, NOW - 72 * HOUR_MS), NOW)).toEqual(estimate);
    expect(estimate.permilles).toBeGreaterThan(0);
    expect(services.calibration.overview(id)).toEqual(calibrate);
    expect(calibrate.items[0]!.notes).toBe("muistiinpano");
    expect(services.hangovers.ratings(id).map((r) => r.rating)).toEqual([2, 2, 2]);

    const app = serveTestApp({ services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
    try {
      const call = async (method: string, route: string, body?: unknown) => {
        const res = await app(new Request(`${ORIGIN}${route}`, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1" }, ...(body !== undefined && { body: JSON.stringify(body) }) }));
        return { status: res.status, data: (await res.json()) as any };
      };
      expect((await call("GET", "/api/me")).data).toMatchObject({ name: "p1" }); // the browser stays signed in
      const count = services.drinks.since(id, 0).length;
      const log = (key: string) => call("POST", "/api/drinks", { kind: "preset", id: "b33a", key });
      // A phone that was offline over the restore: neither a second drink nor one taken back.
      expect((await log(`logged-of-${id.slice(0, 8)}`)).status).toBe(200);
      expect((await log(`undone-of-${id.slice(0, 8)}`)).status).toBe(410);
      expect(services.drinks.since(id, 0)).toHaveLength(count);
      expect((await log("a-new-one-1234567")).status).toBe(201);
      expect(services.drinks.since(id, 0)).toHaveLength(count + 1);
      expect(services.groups.groupIdsOf(bob)).toHaveLength(2);
    } finally {
      app.close();
    }
    // and the restored one can be backed up again
    expect(statSync(writeSnapshot(db, join(dir, "again"))).size).toBeGreaterThan(0);
    db.close();
  });

  test("an older backup is brought up to date when it is opened", () => {
    const path = join(newDir(), "kili.sqlite");
    const old = firstVersion(path);
    const snapshot = writeSnapshot(old, join(newDir(), "backups"));
    old.close();
    rmSync(path);
    copyFileSync(snapshot, path);
    const db = openDatabase(path, crypto);
    expectTheirData(db);
    db.close();
  });

  test("with another APP_SECRET the start stops, and changes nothing", () => {
    for (const make of [(p: string) => firstVersion(p).close(), (p: string) => { const db = openDatabase(p, crypto); lived(createServices({ db, crypto, now: () => NOW }), db); db.close(); }]) {
      const path = join(newDir(), "kili.sqlite");
      make(path);
      const read = () => { const db = new Database(path, { readonly: true }); const all = dump(db); db.close(); return all; };
      const before = read();
      expect(() => openDatabase(path, createCrypto("another-secret-another-secret-another"))).toThrow("APP_SECRET");
      expect(read()).toEqual(before);
      openDatabase(path, crypto).close();
    }
    openDatabase(":memory:", createCrypto("a-new-server-a-new-server-a-new-server")).close(); // nobody yet
  });
});

describe("deleting an account", () => {
  test("every column that says whose a row is goes with the account", () => {
    const { db } = setup();
    // Without a foreign key, so cleared by Accounts.delete itself.
    const byHand = ["pending.user_id", "activity_screens.identity"];
    const owners = tablesOf(db).flatMap((t) => {
      const keys = db.query(`PRAGMA foreign_key_list("${t}")`).all() as { from: string; table: string; on_delete: string }[];
      const columns = (db.query(`PRAGMA table_info("${t}")`).all() as { name: string }[]).map((c) => c.name);
      return columns
        .filter((c) => /^(user_id|account_id|identity_id|identity|owner_id)$|_by$/.test(c))
        .map((c) => ({ column: `${t}.${c}`, key: keys.find((k) => k.from === c) }));
    });
    expect(owners.length).toBeGreaterThan(25);
    expect(owners.filter((o) => !o.key || !["CASCADE", "SET NULL"].includes(o.key.on_delete)).map((o) => o.column).sort()).toEqual(byHand.sort());
  });

  test("nothing anywhere names the account or its login afterwards, and the others keep all of theirs", () => {
    const { db, services } = setup(NOW);
    const { alice, bob } = lived(services, db);
    const identity = services.identities.list(alice)[0]!.id;
    const naming = (id: string) => tablesOf(db).filter((t) => JSON.stringify(db.query(`SELECT * FROM "${t}"`).all()).includes(id));
    // the world has something of hers in every table that can have
    const could = tablesOf(db).filter((t) => (db.query(`PRAGMA foreign_key_list("${t}")`).all() as { table: string }[]).some((k) => k.table === "users"));
    expect(naming(alice)).toEqual(expect.arrayContaining(could));
    const bobs = () => tablesOf(db).map((t) => [t, (db.query(`SELECT * FROM "${t}"`).all() as object[]).filter((r) => JSON.stringify(r).includes(bob))]);
    const before = bobs();
    services.accounts.delete(alice);
    expect(naming(alice)).toEqual([]);
    expect(naming(identity)).toEqual([]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    // (his report was of a product of hers, which stays without a name on it)
    expect(bobs()).toEqual(before);
  });

  test("while its own requests are still coming in: refused, and nothing of it is written", async () => {
    const { db, services } = setup(NOW);
    const { alice } = lived(services, db);
    const cookie = `__Host-kili=${services.webSessions.createSession(alice, null).sessionToken}`;
    const app = serveTestApp({ services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
    try {
      const requests: [string, string, unknown][] = [
        ["POST", "/api/drinks", { kind: "preset", id: "b33a", key: "in-flight-12345678" }],
        ["POST", "/api/calibration", { measuredAt: NOW - HOUR_MS, value: 0.5, unit: "permille" }],
        ["PUT", "/api/hangovers/2026-12-19", { rating: 3 }],
        ["PATCH", "/api/me", { weight: 90 }],
      ];
      // Each has got past the sign-in check and waits for the end of its body when the account goes.
      const sent = requests.map(([method, route, body]) => {
        const text = JSON.stringify(body);
        const answer = Promise.withResolvers<string>();
        const written = Promise.withResolvers<{ finish: () => void }>();
        void Bun.connect({
          hostname: "127.0.0.1",
          port: app.port!,
          socket: {
            open(s) {
              s.write(`${method} ${route} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nOrigin: ${ORIGIN}\r\nX-Kili: 1\r\nContent-Type: application/json\r\nContent-Length: ${text.length}\r\nConnection: close\r\n\r\n${text.slice(0, 1)}`);
              s.flush();
              written.resolve({ finish: () => void s.write(text.slice(1)) });
            },
            data: (_s, chunk) => answer.resolve(new TextDecoder().decode(chunk).split(" ")[1]!),
            close: () => answer.resolve("closed"),
          },
        });
        return { route: `${method} ${route}`, written: written.promise, answer: answer.promise };
      });
      const open = await Promise.all(sent.map((s) => s.written));
      // An answer to a request sent after them: they have all been read up to their bodies.
      await app(new Request(`${ORIGIN}/api/me`, { headers: { cookie } }));
      services.accounts.delete(alice);
      const others = dump(db);
      for (const o of open) o.finish();
      const statuses = Object.fromEntries(await Promise.all(sent.map(async (s) => [s.route, await s.answer] as const)));
      expect(dump(db)).toEqual(others);
      expect(statuses).toEqual(Object.fromEntries(sent.map((s) => [s.route, "401"])));
    } finally {
      app.close();
    }
  });
});
