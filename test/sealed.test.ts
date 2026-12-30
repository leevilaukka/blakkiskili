// The encrypted columns and their two formats (src/lib/sealed.ts): what one release writes the
// other must read, wherever it is read, and a value opens only where it was sealed.

import { Database } from "bun:sqlite";
import { describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "../src/db/index.ts";
import { createCrypto, type Crypto } from "../src/lib/ids.ts";
import { pad, SEALED, unpad, type SealedColumn, type SealFormat } from "../src/lib/sealed.ts";
import { LIMITS } from "../src/services/accounts.ts";
import { createServices, type Services } from "../src/services/index.ts";
import { TEST_SECRET, tg } from "./helpers.ts";
import { lived, NOW } from "./support/lived.ts";

const COLUMNS = Object.keys(SEALED) as SealedColumn[];
const v0 = createCrypto(TEST_SECRET, { writes: 0 });
const v1 = createCrypto(TEST_SECRET, { writes: 1 });
const isV1 = (s: string) => s.startsWith("v1.");

function app(writes: SealFormat) {
  const crypto = writes === 1 ? v1 : v0;
  const db = openDatabase(":memory:", crypto);
  return { db, services: createServices({ db, crypto, now: () => NOW }) };
}
/** The same database under the release that writes the other format. */
const under = (db: Database, crypto: Crypto) => createServices({ db, crypto, now: () => NOW });

/** Something in every encrypted column. */
function full(services: Services, db: Database) {
  const people = lived(services, db);
  const { alice, bob } = people;
  services.accounts.updateName(bob, "Pertti", "Pertti Pitkänimi");
  services.identities.setNames(services.identities.key(tg(1)), "aliisa", "Aliisa Å. Mäkelä");
  services.identities.followNames(alice, "telegram");
  services.groups.rememberChat(-100);
  services.groups.joinDiscord(alice, "80351110224678912", "Palvelin");
  const web = services.groups.groupIdsOf(alice).map((id) => services.groups.get(id)!).find((g) => g.kind === "web")!;
  services.groups.setNote(web.id, { text: "Sauna klo 20", onScreen: true });
  services.groups.startJam(web.id, alice, null, "Ovella");
  return { ...people, web: web.id };
}

/** All that is read from encrypted columns, through the services. */
function read(s: Services, { alice, bob, web }: ReturnType<typeof full>) {
  const chat = s.deps.crypto.groupKey(-100);
  return {
    exports: [alice, bob].map((id) => s.accounts.exportGdpr(id)),
    csv: [alice, bob].map((id) => s.accounts.exportCsv(id, 1)),
    profiles: [alice, bob].map((id) => s.accounts.get(id)),
    contacts: [alice, bob].map((id) => s.identities.contacts(id)),
    names: [alice, bob].map((id) => s.identities.followable(id)),
    members: s.groups.groupIdsOf(alice).map((id) => s.groups.members(id)),
    group: [s.groups.get(chat), s.groups.telegramChatId(chat), s.groups.discordGuildId(s.groups.discordGroupId("80351110224678912")), s.groups.extras(web), s.groups.jams(web)],
    stats: s.stats.groupById(chat, "count"),
    calibration: [alice, bob].map((id) => s.calibration.overview(id)),
    ratings: s.hangovers.ratings(alice),
    push: [alice, bob].map((id) => s.push.list(id)),
    pending: s.pending.get(s.identities.key(tg(1))),
    products: [s.customProducts.adders(), s.customProducts.reported()],
  };
}

type Value = { row: string; value: string };
const valuesOf = (db: Database, column: SealedColumn) => {
  const [table, name] = column.split(".") as [string, string];
  return db.query(`SELECT ${SEALED[column].row} AS row, ${name} AS value FROM ${table} WHERE ${name} IS NOT NULL`).all() as Value[];
};

/** Writes every value again in the format `to` writes. */
function reseal(db: Database, to: Crypto) {
  for (const column of COLUMNS) {
    const [table, name] = column.split(".") as [string, string];
    for (const { n, row, value } of db.query(`SELECT rowid AS n, ${SEALED[column].row} AS row, ${name} AS value FROM ${table} WHERE ${name} IS NOT NULL`).all() as (Value & { n: number })[]) {
      db.query(`UPDATE ${table} SET ${name} = ? WHERE rowid = ?`).run(to.seal(column, row, to.open(column, row, value)), n);
    }
  }
}

describe("the encrypted columns", () => {
  test("every one is in SEALED", () => {
    const { db } = app(0);
    const tables = (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    const encrypted = tables.flatMap((t) => (db.query(`PRAGMA table_info("${t}")`).all() as { name: string }[]).filter((c) => c.name.endsWith("_enc")).map((c) => `${t}.${c.name}`));
    expect([...encrypted, "pending.state"].sort()).toEqual([...COLUMNS].sort());
  });

  for (const writes of [0, 1] as const) {
    test(`format ${writes}: what the services write is sealed for its own place, in every column`, () => {
      const { db, services } = app(writes);
      full(services, db);
      for (const column of COLUMNS) {
        const values = valuesOf(db, column);
        if (writes === 1 || column !== "bac_model_history.params_enc") expect(`${column} ${values.length > 0}`).toBe(`${column} true`);
        for (const { row, value } of values) {
          expect(isV1(value)).toBe(writes === 1);
          expect(typeof v0.open(column, row, value)).toBe("string");
        }
      }
      if (writes === 1) expect(db.query("SELECT count(*) AS n FROM bac_model_history WHERE dose_factor IS NOT NULL OR model_version IS NOT NULL").get()).toEqual({ n: 0 });
    });
  }

  test("a release that writes format 0 works on a database written in format 1, and the other way round", () => {
    for (const [from, other] of [[0, v1], [1, v0]] as const) {
      const { db, services } = app(from);
      const people = full(services, db);
      const before = read(services, people);
      expect(read(under(db, other), people)).toEqual(before);
      reseal(db, other);
      for (const column of COLUMNS) for (const { value } of valuesOf(db, column)) expect(isV1(value)).toBe(from === 0);
      expect(read(services, people)).toEqual(before);

      // and goes on writing its own beside it
      const id = people.alice;
      services.accounts.updateWeight(id, 99);
      expect(services.identities.setNames(services.identities.key(tg(1)), "uusi", null)).toBe(true);
      expect(services.calibration.setModel(id, "default")).toBe("ok");
      const mixed = read(services, people);
      expect(mixed.profiles[0]).toMatchObject({ weight: 99, height: 170, name: "uusi", fullName: null });
      expect(read(under(db, other), people)).toEqual(mixed);
    }
  });
});

describe("migration 58", () => {
  /** The columns there were then: API tokens came in migration 60, feedback in 70. */
  const COLUMNS_58 = COLUMNS.filter((c) => !c.startsWith("api_tokens.") && !c.startsWith("feedback."));

  /** A database file as the release before it left it, in use. */
  function before58(path: string) {
    const db = new Database(path, { create: true, strict: true });
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA foreign_keys = ON");
    migrate(db, { to: 57, crypto: v0 });
    const services = under(db, v0);
    const people = full(services, db);
    // back on the default model before that
    db.query("INSERT INTO bac_model_history (user_id, from_at) VALUES (?, 5)").run(people.alice);
    return { db, services, people };
  }
  const inFile = (work: (path: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "kili-test-"));
    try {
      work(join(dir, "kili.sqlite"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("seals everything again: the same data for this release and the one before, and nothing of the old values left in the file", () => {
    inFile((path) => {
      const old = before58(path);
      // This release's code also reads a column and tables that came after (migrations 59 to 70).
      old.db.run("ALTER TABLE users ADD COLUMN delete_old_months INTEGER");
      old.db.run("CREATE TABLE api_tokens (token_hash, account_id, name_enc, can_read_drinks, can_log, can_edit_favorites, can_add_products, created_at, expires_at, last_used_at)");
      old.db.run("CREATE TABLE feedback (id, user_id, kind, content_enc, created_at)");
      const before = read(old.services, old.people);
      old.db.run("ALTER TABLE users DROP COLUMN delete_old_months");
      old.db.run("DROP TABLE api_tokens");
      old.db.run("DROP TABLE feedback");
      const values = COLUMNS_58.flatMap((c) => valuesOf(old.db, c)).map((v) => v.value);
      expect(values.length).toBeGreaterThan(COLUMNS_58.length);
      expect(values.some(isV1)).toBe(false);
      old.db.close();

      const db = openDatabase(path, v1);
      for (const column of COLUMNS_58) {
        const now = valuesOf(db, column);
        expect(`${column} ${now.length > 0}`).toBe(`${column} true`);
        for (const { row, value } of now) {
          expect(isV1(value)).toBe(true);
          v1.open(column, row, value);
        }
      }
      expect(db.query("SELECT count(*) AS n FROM bac_model_history WHERE dose_factor IS NOT NULL OR elimination_rate IS NOT NULL OR model_version IS NOT NULL").get()).toEqual({ n: 0 });
      expect(db.query("SELECT count(*) AS n FROM bac_model_history WHERE params_enc IS NULL").get()).toEqual({ n: 1 }); // the default model's
      expect(read(under(db, v1), old.people)).toEqual(before);
      expect(read(under(db, v0), old.people)).toEqual(before);
      db.close();
      const file = readFileSync(path).toString("latin1");
      expect(values.filter((v) => file.includes(v))).toEqual([]);
    });
  });

  test("the lengths no longer tell sex or weight", () => {
    const { db, services } = app(1);
    [["mies", 85], ["mies", 105], ["nainen", 60], ["nainen", 100]].forEach(([gender, weight], i) =>
      services.accounts.register(tg(i + 1), { name: "x".repeat(i + 1), weight: weight as number, height: 170, gender: gender as "mies" }),
    );
    expect(db.query("SELECT DISTINCT length(body_enc) AS body, length(name_enc) AS name FROM users").all()).toHaveLength(1);
  });

  test("a value that doesn't open stays as it was, and is told of without being shown", () => {
    inFile((path) => {
      const { db, people } = before58(path);
      const broken = v0.seal("mixes.name_enc", people.alice, "Booli").slice(0, -4);
      db.query("UPDATE mixes SET name_enc = ? WHERE user_id = ?").run(broken, people.alice);
      db.close();
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      try {
        const after = openDatabase(path, v1);
        expect(after.query("SELECT name_enc AS v FROM mixes WHERE user_id = ?").get(people.alice)).toEqual({ v: broken });
        expect(isV1(valuesOf(after, "mixes.parts_enc")[0]!.value)).toBe(true);
        after.close();
        expect(warn.mock.calls).toEqual([["Migration 58: 1 of 2 value(s) of mixes.name_enc don't open, left as they were"]]);
      } finally {
        warn.mockRestore();
      }
    });
  });
});

describe("format 1", () => {
  test("opens only in the column and row it was sealed for, and only whole", () => {
    const sealed = v1.seal("users.body_enc", "a", "salaisuus");
    expect(v1.open("users.body_enc", "a", sealed)).toBe("salaisuus");
    expect(sealed).toMatch(/^v1\.[\w-]{8}\.[\w-]{16}\.[\w-]{22}\.[\w-]+$/);
    expect(() => v1.open("users.body_enc", "b", sealed)).toThrow();
    expect(() => v1.open("calibration_observations.body_enc", "a", sealed)).toThrow(); // the same key
    expect(() => v1.open("users.name_enc", "a", sealed)).toThrow();
    const [v, id, iv, tag, body] = sealed.split(".") as [string, string, string, string, string];
    expect(() => v1.open("users.body_enc", "a", [v, id, iv, tag.slice(0, 6), body].join("."))).toThrow(); // a tag cut short
    expect(() => v1.open("users.body_enc", "a", [iv, tag, body].join("."))).toThrow(); // passed off as format 0
    expect(() => createCrypto("another-secret-another-secret-another").open("users.body_enc", "a", sealed)).toThrow("another secret");
    expect(v1.seal("users.full_name_enc", "a", null)).toBeNull();
  });

  test("values shorter than the block are all as long", () => {
    expect(new Set([0, 1, 30, 63].map((n) => v1.seal("users.name_enc", "a", "x".repeat(n)).length)).size).toBe(1);
    // the longest body data there is fits in one
    const longest = JSON.stringify({ weight: LIMITS.weight.max, height: LIMITS.height.max, gender: "nainen" });
    expect(longest.length).toBeLessThan(SEALED["users.body_enc"].block);
  });

  test("padding comes off as it went on, for any length and ending", () => {
    for (const plain of ["", "a", "x".repeat(63), "x".repeat(64), "x".repeat(65), "ää\u0000", "\u0080\u0000\u0000"]) {
      const bytes = Buffer.from(plain, "utf8");
      const padded = pad(bytes, 64);
      expect(padded.length % 64).toBe(0);
      expect(unpad(padded).toString("utf8")).toBe(plain);
      expect(v1.open("mixes.name_enc", "a", v1.seal("mixes.name_enc", "a", plain))).toBe(plain);
    }
    expect(() => unpad(Buffer.alloc(64))).toThrow("Malformed");
  });

  test("a start with another secret than a database was written with is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "kili-test-"));
    try {
      const path = join(dir, "kili.sqlite");
      const db = openDatabase(path, v1);
      under(db, v1).accounts.register(tg(1), { name: "a", weight: 70, height: 170, gender: "mies" });
      db.close();
      expect(() => openDatabase(path, createCrypto("another-secret-another-secret-another"))).toThrow("APP_SECRET");
      openDatabase(path, v0).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
