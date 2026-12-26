// What a copy of the database file gives away: nothing people typed into mixed drinks or error
// reports, no group id that can be worked back to a chat, and nothing that has been deleted.

import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate, openDatabase } from "../src/db/index.ts";
import { createCrypto, legacyHash } from "../src/lib/ids.ts";
import { createServices } from "../src/services/index.ts";
import { TEST_SECRET, tg } from "./helpers.ts";

const crypto = createCrypto(TEST_SECRET);
const CHAT = -1001234567890;
const EAN = "4006381333931";
const part = { name: "Salaginiä", cl: 4, percent: 37.5, kcal100: null, productId: null };

function inFile(run: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "kili-test-"));
  try {
    run(join(dir, "kili.sqlite"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("migration 53: mixes, reports and imported groups work as before, and aren't readable in the file", () =>
  inFile((path) => {
    const old = new Database(path, { create: true, strict: true });
    migrate(old, { to: 52, crypto });
    const { id } = createServices({ db: old, crypto, now: () => 1 }).accounts.register(tg(1), { name: "a", weight: 70, height: 170, gender: "mies" }).profile;
    old.query("INSERT INTO mixes (id, user_id, name, parts, alcohol_mg, created_at, updated_at) VALUES (5, ?, 'Salajuoma', ?, 12000, 1, 1)").run(id, JSON.stringify([part]));
    old.query("INSERT INTO custom_products (ean, kind, name, size_l, abv, added_by, created_at, updated_at) VALUES (?, 'olut', 'Olut', 0.33, 5, ?, 1, 1)").run(EAN, id);
    old.query("INSERT INTO custom_product_reports (ean, reported_by, message, created_at) VALUES (?, ?, 'Salaviesti', 1)").run(EAN, id);
    old.query("INSERT INTO legacy_group_memberships (user_id, legacy_group_id) VALUES (?, ?)").run(id, legacyHash(CHAT));
    old.close();

    const db = openDatabase(path, crypto);
    const s = createServices({ db, crypto, now: () => 2 });
    expect(s.mixes.list(id)).toMatchObject([{ id: 5, name: "Salajuoma", parts: [part] }]);
    expect(s.customProducts.reported().map((r) => r.reports)).toEqual([[{ message: "Salaviesti", createdAt: 1 }]]);
    expect(s.groups.legacyMembers(CHAT)).toEqual([id]);
    const exported = JSON.stringify(s.accounts.exportGdpr(id));
    for (const text of ["Salajuoma", "Salaginiä", "Salaviesti"]) expect(exported).toContain(text);

    // and what is written from now on
    s.mixes.save(id, { name: "Salajuoma 2", parts: [part] });
    s.customProducts.report(EAN, id, "Salaviesti 2");
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    const file = readFileSync(path).toString("utf8");
    for (const text of ["Salajuoma", "Salaginiä", "Salaviesti", legacyHash(CHAT)]) expect(file).not.toContain(text);
    db.close();
  }));

test("deleted rows aren't left in the file", () =>
  inFile((path) => {
    const db = openDatabase(path, crypto);
    const s = createServices({ db, crypto, now: () => 1_000_000 });
    const { id } = s.accounts.register(tg(1), { name: "a", weight: 70, height: 170, gender: "mies" }).profile;
    for (let i = 0; i < 50; i += 1) s.drinks.add(id, 12_000, `Poistettava ${i}`, { at: 1000 + i });
    const left = () => {
      db.run("PRAGMA wal_checkpoint(TRUNCATE)");
      return readFileSync(path).toString("latin1").includes("Poistettava");
    };
    expect(left()).toBe(true);
    db.query("DELETE FROM drinks WHERE user_id = ?").run(id);
    expect(left()).toBe(false);
    db.close();
  }));
