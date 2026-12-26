import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { migrate } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { setup, TEST_SECRET, tg } from "./helpers.ts";

const BODY = { weight: 80, height: 180, gender: "mies" as const };
const dc = (id: number) => ({ platform: "discord", platformUserId: String(id) }) as const;

describe("migration 43: the account's name apart from its logins'", () => {
  const crypto = createCrypto(TEST_SECRET);
  type Names = [name: string, full: string | null] | null;
  /** One account with these logins, oldest first; after the migration. */
  function migrated(user: NonNullable<Names>, logins: [platform: string, names: Names][]) {
    const db = new Database(":memory:", { strict: true });
    migrate(db, { to: 42, crypto });
    const enc = (v: string | null) => (v === null ? null : crypto.encrypt(v));
    db.query("INSERT INTO users (id, name_enc, full_name_enc, body_enc, created_at, last_active_at) VALUES ('u', ?, ?, ?, 1, 1)").run(enc(user[0]), enc(user[1]), enc("{}"));
    logins.forEach(([platform, names], i) =>
      db.query("INSERT INTO identities (id, account_id, platform, name_enc, full_name_enc, created_at) VALUES (?, 'u', ?, ?, ?, ?)").run(platform, platform, enc(names?.[0] ?? null), enc(names?.[1] ?? null), i),
    );
    migrate(db, { crypto });
    const dec = (table: "users" | "identities", r: any): Names =>
      r.name_enc === null ? null : [crypto.open(`${table}.name_enc`, r.id, r.name_enc), r.full_name_enc === null ? null : crypto.open(`${table}.full_name_enc`, r.id, r.full_name_enc)];
    const u = db.query("SELECT * FROM users").get() as any;
    const of = (platform: string) => dec("identities", (db.query("SELECT * FROM identities WHERE platform = ?").get(platform) as any) ?? { name_enc: null });
    return { follows: u.name_follows, user: dec("users", u), telegram: of("telegram"), discord: of("discord") };
  }

  test("a Telegram account keeps its names, now its login's too", () => {
    expect(migrated(["tg", "Tessa T"], [["telegram", null], ["discord", ["dc", "Dc D"]]])).toEqual({ follows: "telegram", user: ["tg", "Tessa T"], telegram: ["tg", "Tessa T"], discord: ["dc", "Dc D"] });
    expect(migrated(["old", null], [["telegram", null]])).toMatchObject({ follows: "telegram", telegram: ["old", null] });
  });

  test("Telegram linked later: its names once its bot was used, never the typed or Discord ones", () => {
    expect(migrated(["tg", "Tessa T"], [["google", null], ["telegram", null]])).toMatchObject({ follows: "telegram", telegram: ["tg", "Tessa T"] });
    expect(migrated(["Typed", null], [["google", null], ["telegram", null]])).toMatchObject({ follows: null, user: ["Typed", null], telegram: null });
    expect(migrated(["dc", "Dc D"], [["discord", ["dc", "Dc D"]], ["telegram", null]])).toMatchObject({ follows: "discord", user: ["dc", "Dc D"], telegram: null });
  });

  test("without Telegram: Discord's name is followed, a renamed account loses the old full name", () => {
    expect(migrated(["dc", "Dc D"], [["discord", ["dc", "Dc D"]]])).toMatchObject({ follows: "discord", user: ["dc", "Dc D"] });
    expect(migrated(["Renamed", "Dc D"], [["discord", ["dc", "Dc D"]]])).toMatchObject({ follows: null, user: ["Renamed", null] });
    expect(migrated(["tg", "Tessa T"], [["google", null]])).toMatchObject({ follows: null, user: ["tg", null] }); // Telegram was removed
  });
});

describe("the account's name and its logins'", () => {
  test("follows the login it was made with; another login's names don't touch it", () => {
    const { services: s } = setup();
    const { id, nameFollows } = s.accounts.register(tg(1), { name: "tg", fullName: "Tessa T", ...BODY }).profile;
    expect(nameFollows).toBe("telegram");
    s.identities.link(id, dc(2));
    s.identities.setNames(s.identities.key(dc(2)), "dc", "Dc D");
    expect(s.accounts.get(id)).toMatchObject({ name: "tg", fullName: "Tessa T" });
    s.identities.setNames(s.identities.key(tg(1)), "tg2", "Tessa Uusi");
    expect(s.accounts.get(id)).toMatchObject({ name: "tg2", fullName: "Tessa Uusi" });
  });

  test("a typed name survives linking and using Telegram, whose groups show Telegram's", () => {
    const { services: s, crypto } = setup();
    const { id } = s.accounts.register(dc(2), { name: "Oma Nimi", typedName: true, ...BODY }).profile;
    expect(s.accounts.get(id)).toMatchObject({ name: "Oma Nimi", nameFollows: null });
    s.identities.link(id, tg(1));
    s.identities.setNames(s.identities.key(tg(1)), "tg", "Tessa T");
    s.groups.join(id, -5, "Chat");
    expect(s.accounts.get(id)).toMatchObject({ name: "Oma Nimi", fullName: null, nameFollows: null });
    expect(s.groups.members(crypto.groupKey(-5))[0]).toMatchObject({ name: "tg", fullName: "Tessa T" });
  });

  test("a Telegram group never shows a Discord name", () => {
    const { services: s, crypto } = setup();
    const { id } = s.accounts.register(dc(2), { name: "dc", fullName: "Dc D", ...BODY }).profile;
    s.identities.link(id, tg(1));
    s.groups.join(id, -5, "Chat");
    expect(s.groups.members(crypto.groupKey(-5))[0]).toMatchObject({ name: "Telegram-käyttäjä", fullName: null });
  });

  test("unlinking takes the login's names away", () => {
    const { services: s } = setup();
    const { id } = s.accounts.register(tg(1), { name: "tg", fullName: "Tessa T", ...BODY }).profile;
    s.identities.link(id, { platform: "google", platformUserId: "g" });
    s.identities.link(id, dc(2));
    s.identities.setNames(s.identities.key(dc(2)), "dc", "Dc D");
    expect(s.identities.unlink(id, "telegram")).toBe("ok");
    expect(s.accounts.get(id)).toMatchObject({ name: "dc", fullName: "Dc D", nameFollows: "discord" });
    expect(s.identities.unlink(id, "discord")).toBe("ok");
    expect(s.accounts.get(id)).toMatchObject({ name: "dc", fullName: null, nameFollows: null });
  });

  test("registering again keeps a typed name", () => {
    const { services: s } = setup();
    const { id } = s.accounts.register(tg(1), { name: "tg", fullName: "Tessa T", ...BODY }).profile;
    s.accounts.updateName(id, "Oma", null);
    s.accounts.register(tg(1), { name: "tg2", fullName: "Tessa T", ...BODY, weight: 90 });
    expect(s.accounts.get(id)).toMatchObject({ name: "Oma", fullName: null, weight: 90 });
    expect(s.identities.names(id, "telegram")).toEqual({ name: "tg2", fullName: "Tessa T" });
  });
});
