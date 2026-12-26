// The encrypted columns and their two formats (src/lib/sealed.ts): what one release writes the
// other must read, wherever it is read, and a value opens only where it was sealed.

import type { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/db/index.ts";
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
