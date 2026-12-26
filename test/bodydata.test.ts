import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBody } from "../src/db/body.ts";
import { migrate, openDatabase } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { DAY_MS } from "../src/lib/units.ts";
import { createServices } from "../src/services/index.ts";
import { setup, TEST_SECRET, tg } from "./helpers.ts";

const crypto = createCrypto(TEST_SECRET);
const columns = (db: Database, table: string) =>
  (db.query(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);

describe("body data is stored encrypted", () => {
  test("registering, changing and reading it back", () => {
    const { db, services } = setup();
    const { profile } = services.accounts.register(tg(1), { name: "a", weight: 81, height: 179, gender: "nainen" });
    const stored = db.query("SELECT body_enc FROM users").get() as { body_enc: string };
    expect(stored.body_enc).not.toContain('"weight"'); // not the number: random ciphertext holds any two characters now and then
    expect(stored.body_enc).not.toContain("nainen");
    expect(openBody(crypto, "users.body_enc", profile.id, stored.body_enc)).toEqual({ weight: 81, height: 179, gender: "nainen" });

    services.accounts.updateWeight(profile.id, 90);
    services.accounts.updateGender(profile.id, "mies");
    expect(services.accounts.get(profile.id)).toMatchObject({ weight: 90, height: 179, gender: "mies" });
    services.accounts.updateWeight("no-such-account", 90); // no-op, as before
  });

  test("pending typed input (registration's body data so far) is encrypted", () => {
    const { db, services } = setup();
    services.pending.set("k", { kind: "register", step: "height", weight: 77 });
    const { state } = db.query("SELECT state FROM pending").get() as { state: string };
    expect(state).not.toContain("register");
    expect(services.pending.get("k")).toEqual({ kind: "register", step: "height", weight: 77 });
  });

  test("a registration left unfinished is deleted after a day, without the person coming back", () => {
    const { db, services, clock } = setup();
    services.pending.set("gone", { kind: "register", step: "height", weight: 77 });
    clock.now += DAY_MS - 1;
    services.pending.set("here", { kind: "register", step: "height", weight: 88 });
    expect(services.pending.prune()).toBe(0);
    clock.now += 2;
    expect(services.pending.prune()).toBe(1);
    expect(db.query("SELECT user_id FROM pending").all()).toEqual([{ user_id: "here" }]);
    expect(services.pending.get("here")).toMatchObject({ weight: 88 });
  });

  test("the personal-data export has pending typed input as it was typed", () => {
    const { services } = setup();
    const { profile } = services.accounts.register(tg(1), { name: "a", weight: 81, height: 179, gender: "nainen" });
    services.pending.set(services.identities.key(tg(1)), { kind: "late", hours: 3, drinks: [{ cl: 33, vol: 4.7 }] });
    const { pendingTypedInput } = services.accounts.exportGdpr(profile.id)!["account.json"] as { pendingTypedInput: { state: unknown }[] };
    expect(pendingTypedInput.map((p) => p.state)).toEqual([{ kind: "late", hours: 3, drinks: [{ cl: 33, vol: 4.7 }] }]);
  });
});

describe("migration 33: body data encrypted", () => {
  test("existing accounts, readings and pending input keep their data, and no plaintext is left in the file", () => {
    const dir = mkdtempSync(join(tmpdir(), "kili-test-"));
    try {
      const path = join(dir, "old.sqlite");
      const db = new Database(path, { create: true, strict: true });
      db.run("PRAGMA journal_mode = WAL");
      db.run("PRAGMA foreign_keys = ON");
      migrate(db, { to: 32 });
      db.query(
        `INSERT INTO users (id, name_enc, weight, height, gender, accepted_terms_at, created_at, last_active_at, bac_model)
         VALUES ('u', ?, 83, 181, 'nainen', 1, 1000, 2000, 'calibrated'), ('v', ?, 60, 165, 'mies', NULL, 1001, 2001, 'default')`,
      ).run(crypto.encrypt("u"), crypto.encrypt("v"));
      db.run("INSERT INTO drinks (user_id, alcohol_mg, description, created_at) VALUES ('u', 12000, 'olut', 5)");
      db.run(
        `INSERT INTO calibration_observations (id, user_id, measured_at, value, unit, permille, weight, height, gender, created_at, updated_at)
         VALUES (7, 'u', 10, 0.4, 'permille', 0.4, 82, 181, 'nainen', 11, 12)`,
      );
      db.run(`INSERT INTO pending (user_id, state, updated_at) VALUES ('p', '{"kind":"register","step":"terms","weight":99,"height":201,"gender":"mies"}', 1)`);

      expect(() => migrate(db)).toThrow(/crypto/); // can't run without the keys
      migrate(db, { crypto });
      // Vacuumed: the dropped tables' plaintext isn't left in free pages, nor in the WAL
      expect(db.query("PRAGMA freelist_count").get()).toEqual({ freelist_count: 0 });
      expect(statSync(`${path}-wal`).size).toBe(0);
      expect(readFileSync(path).toString("latin1")).not.toContain("nainen");

      expect(columns(db, "users")).toContain("body_enc");
      for (const table of ["users", "calibration_observations"]) {
        expect(columns(db, table)).not.toContain("weight");
        expect(columns(db, table)).not.toContain("gender");
      }
      const services = createServices({ db, crypto, now: () => 3 });
      expect(services.accounts.get("u")).toMatchObject({ name: "u", weight: 83, height: 181, gender: "nainen", createdAt: 1000, bacModel: "calibrated", acceptedTerms: true });
      expect(services.accounts.get("v")).toMatchObject({ weight: 60, height: 165, gender: "mies", acceptedTerms: false });
      expect(services.calibration.get("u", 7)).toMatchObject({ value: 0.4, body: { weight: 82, height: 181, gender: "nainen" }, createdAt: 11 });
      expect(services.pending.get("p")).toMatchObject({ kind: "register", weight: 99, height: 201, gender: "mies" });
      expect(db.query("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('users_last_active', 'calibration_observations_user') ORDER BY name").all()).toHaveLength(2);

      // Foreign keys still point at the rebuilt tables
      expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
      db.run("DELETE FROM users WHERE id = 'u'");
      expect(db.query("SELECT count(*) AS n FROM drinks").get()).toEqual({ n: 0 });
      expect(db.query("SELECT count(*) AS n FROM calibration_observations").get()).toEqual({ n: 0 });
      db.close();

      // Opening it again runs nothing more
      const again = openDatabase(path, crypto);
      expect(again.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
