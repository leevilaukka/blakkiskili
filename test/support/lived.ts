import type { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { HOUR_MS, MINUTE_MS } from "../../src/lib/units.ts";
import type { Services } from "../../src/services/index.ts";
import { RESEARCH_CONSENT_VERSION } from "../../src/services/research.ts";
import { tg } from "../helpers.ts";

export const NOW = Date.parse("2026-12-20T20:00:00Z");

/** A year in the life of a few people: something in nearly every table. */
export function lived(services: Services, db: Database) {
  const s = services;
  const { crypto } = s.deps;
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
    // (not in a database from before migration 60, test/sealed.test.ts)
    if (db.query("SELECT 1 FROM sqlite_master WHERE name = 'api_tokens'").get()) s.apiTokens.create(id, "Kotinäyttö", 90);
    if (db.query("SELECT 1 FROM sqlite_master WHERE name = 'feedback'").get()) s.feedback.send(id, "problem", "Ei toimi", "Selain");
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
    sql("INSERT INTO mixes (user_id, name_enc, parts_enc, alcohol_mg, created_at, updated_at) VALUES (?, ?, ?, 9000, 1, 1)", id, crypto.seal("mixes.name_enc", id, "Sekoitus"), crypto.seal("mixes.parts_enc", id, "[]"));
    sql("INSERT INTO legacy_group_memberships (user_id, legacy_group_id) VALUES (?, 'vanha')", id);
    sql("INSERT INTO custom_products (ean, kind, name, size_l, abv, added_by, created_at, updated_at) VALUES (?, 'olut', 'Oma', 0.33, 5, ?, 1, 1)", id === alice ? "1111" : "2222", id);
    sql("INSERT INTO custom_product_reports (ean, reported_by, message_enc, created_at) VALUES ('1111', ?, ?, 1)", id, crypto.seal("custom_product_reports.message_enc", `1111:${id}`, "väärin"));
    sql("INSERT INTO activity_screens (token_hash, group_id, holder, identity, created_at, expires_at) VALUES (?, ?, ?, ?, 1, 9999999999999)", `token-${id === alice ? 1 : 2}`, web.id, `holder-${id === alice ? 1 : 2}`, identity);
  }
  return accounts;
}
