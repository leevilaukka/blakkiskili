import { DEFAULT_LOCALE, type Locale } from "../i18n.ts";
import { randomBytes } from "node:crypto";
import type { BodyProfile, Gender } from "../lib/alcomath.ts";
import type { ModelSegment } from "../lib/bac.ts";
import type { BacModelChoice, ScreenPresence } from "../../shared/api.ts";
import { CHAT_PLATFORMS, legacyHash } from "../lib/ids.ts";
import { openBody, sealBody } from "../db/body.ts";
import { openReading } from "../db/reading.ts";
import type { MixPart } from "../lib/mix.ts";
import { inSlices } from "../lib/slices.ts";
import { toCsv } from "../lib/csv.ts";
import { modelHistory } from "./bacmodel.ts";
import { ChangeBus } from "./changebus.ts";
import { exportPages } from "./exportpages.ts";
import { countDeletion } from "./growth.ts";
import type { Deps } from "./index.ts";
import type { GroupKind } from "./groups.ts";
import type { Identities, IdentityRef } from "./identities.ts";

export type ChartName = "full" | "username";
export type NameFollows = "telegram" | "discord";

/**
 * The personal-data export: file name → the JSON document in it. Inferred, so that a new file or
 * field doesn't type check before it has a page and a label (src/exporttexts.ts, src/services/exportpages.ts).
 */
export type GdprExport = NonNullable<ReturnType<Accounts["exportGdpr"]>>;

export interface Profile {
  id: string;
  name: string;
  /** Telegram first + last name, as shown in charts; null until refreshed. */
  fullName: string | null;
  /** The login the name is kept in step with (Identities.setNames); null when typed by the person. */
  nameFollows: NameFollows | null;
  /** Which name charts show: the Telegram full name (default, like the original bot) or the username. */
  chartName: ChartName;
  weight: number;
  height: number;
  gender: Gender;
  acceptedTerms: boolean;
  createdAt: number;
  announcementsSeenAt: number;
  /** "push: true" announcements are sent to the account as messages (src/bot/announcements.ts); off: only shown on its next use. */
  announcementMessages: boolean;
  /** The model chosen for the account's estimates (services/calibration.ts). */
  bacModel: BacModelChoice;
  /** Which parameters the account's estimates use from when (services/bacmodel.ts); empty: always the default model. */
  model: ModelSegment[];
  /** The bots' language (src/i18n.ts); null: not chosen, the platform's language decides. */
  locale: Locale | null;
}

interface UserRow {
  id: string;
  name_enc: string;
  full_name_enc: string | null;
  name_follows: NameFollows | null;
  chart_name: ChartName;
  /** Weight, height and gender, encrypted (src/db/body.ts). */
  body_enc: string;
  accepted_terms_at: number | null;
  created_at: number;
  announcements_seen_at: number;
  announcement_messages: number;
  bac_model: BacModelChoice;
  locale: Locale | null;
}

export const LIMITS = {
  weight: { min: 20, max: 250 },
  height: { min: 120, max: 240 },
} as const;

export const isValidWeight = (w: number) =>
  Number.isInteger(w) && w >= LIMITS.weight.min && w <= LIMITS.weight.max;
export const isValidHeight = (h: number) =>
  Number.isInteger(h) && h >= LIMITS.height.min && h <= LIMITS.height.max;
export const isGender = (g: string): g is Gender => g === "mies" || g === "nainen";

/**
 * A name the person typed, on the website or to a bot: trimmed, 2–32 characters, no control characters, and not starting with "@", which
 * group listings use for Telegram usernames, so nobody can pass as someone's Telegram account.
 * Null when it isn't acceptable.
 */
export function webName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  const length = [...name].length;
  if (length < 2 || length > 32) return null;
  if (name.startsWith("@") || /[\p{Cc}\p{Cf}]/u.test(name)) return null;
  return name;
}

export interface NewProfile {
  name: string;
  fullName?: string;
  /** Typed on the website: the account's own, not the names of the login it is made with. */
  typedName?: boolean;
  weight: number;
  height: number;
  gender: Gender;
  createdAt?: number;
  /** The bots' language for a new account (or one without a choice yet); others keep theirs. */
  locale?: Locale;
}

export class Accounts {
  constructor(
    private readonly deps: Deps,
    private readonly identities: Identities,
    private readonly bus = new ChangeBus(),
  ) {}

  private toProfile(row: UserRow): Profile {
    return {
      id: row.id,
      name: this.deps.crypto.open("users.name_enc", row.id, row.name_enc),
      fullName: this.deps.crypto.open("users.full_name_enc", row.id, row.full_name_enc),
      nameFollows: row.name_follows,
      chartName: row.chart_name,
      ...openBody(this.deps.crypto, "users.body_enc", row.id, row.body_enc),
      acceptedTerms: row.accepted_terms_at !== null,
      createdAt: row.created_at,
      announcementsSeenAt: row.announcements_seen_at,
      announcementMessages: row.announcement_messages === 1,
      bacModel: row.bac_model,
      model: modelHistory(this.deps, row.id).map(({ from, params }) => ({ from, params })),
      locale: row.locale,
    };
  }

  get(userId: string): Profile | null {
    const row = this.deps.db.query("SELECT * FROM users WHERE id = ?").get(userId) as UserRow | null;
    return row ? this.toProfile(row) : null;
  }

  /** The account a platform login belongs to. */
  byIdentity(identityId: string): Profile | null {
    const row = this.deps.db
      .query("SELECT u.* FROM users u JOIN identities i ON i.account_id = u.id WHERE i.id = ?")
      .get(identityId) as UserRow | null;
    return row ? this.toProfile(row) : null;
  }

  /**
   * Registration from a platform: updates the account the login belongs to, or creates a new
   * account (with a random id) and links the login to it. Accepts terms. A new account made with a
   * chat login follows its names, unless the name was typed; an existing one keeps its name (the
   * login's own are updated when the platform gave them, i.e. with a full name).
   */
  register(ref: IdentityRef, p: NewProfile): { created: boolean; profile: Profile } {
    return this.deps.db.transaction(() => {
      const existing = this.identities.accountOf(this.identities.key(ref));
      if (existing) {
        this.identities.ensureContact(ref);
        if (p.fullName && !p.typedName) this.identities.setNames(this.identities.key(ref), p.name, p.fullName);
        const { name, fullName } = this.get(existing)!;
        return this.upsert(existing, { ...p, name, fullName: fullName ?? undefined });
      }
      const accountId = randomBytes(16).toString("hex");
      const result = this.upsert(accountId, p);
      this.identities.attach(accountId, ref);
      if (p.typedName || !CHAT_PLATFORMS.includes(ref.platform)) return result;
      this.identities.setNames(this.identities.key(ref), p.name, p.fullName ?? null);
      this.identities.followNames(accountId, ref.platform);
      return { ...result, profile: this.get(accountId)! };
    })();
  }

  /** Creates the account, or updates body data of an existing one, by account id. Accepts terms. */
  upsert(userId: string, p: NewProfile): { created: boolean; profile: Profile } {
    const now = this.deps.now();
    const existing = this.get(userId);
    const nameEnc = this.deps.crypto.seal("users.name_enc", userId, p.name);
    const fullNameEnc = this.deps.crypto.seal("users.full_name_enc", userId, p.fullName || null);
    const bodyEnc = sealBody(this.deps.crypto, "users.body_enc", userId, p);
    if (existing) {
      this.deps.db
        .query(
          `UPDATE users SET name_enc = ?, full_name_enc = coalesce(?, full_name_enc), body_enc = ?,
             accepted_terms_at = coalesce(accepted_terms_at, ?),
             created_at = min(created_at, ?),
             last_active_at = ?, inactivity_warned_at = NULL,
             locale = coalesce(locale, ?)
           WHERE id = ?`,
        )
        .run(nameEnc, fullNameEnc, bodyEnc, now, p.createdAt ?? existing.createdAt, now, p.locale ?? null, userId);
    } else {
      this.deps.db
        .query(
          `INSERT INTO users (id, name_enc, full_name_enc, body_enc, accepted_terms_at, created_at, last_active_at, announcements_seen_at, locale)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        // New accounts don't get the backlog of old announcements.
        .run(userId, nameEnc, fullNameEnc, bodyEnc, now, p.createdAt ?? now, now, now, p.locale ?? null);
    }
    return { created: !existing, profile: this.get(userId)! };
  }

  /**
   * Records that the user used the bot (from any platform): resets the inactivity clock and
   * cancels a pending deletion warning. Writes at most about once an hour per user.
   */
  touch(userId: string) {
    const now = this.deps.now();
    this.deps.db
      .query(
        `UPDATE users SET last_active_at = ?1, inactivity_warned_at = NULL
         WHERE id = ?2 AND (last_active_at < ?1 - 3600000 OR inactivity_warned_at IS NOT NULL)`,
      )
      .run(now, userId);
  }

  updateWeight(userId: string, weight: number) {
    this.updateBody(userId, { weight });
  }

  updateHeight(userId: string, height: number) {
    this.updateBody(userId, { height });
  }

  updateGender(userId: string, gender: Gender) {
    this.updateBody(userId, { gender });
  }

  /** Body data is one encrypted value: read, change and write it back (synchronous, so nothing runs in between). */
  private updateBody(userId: string, change: Partial<BodyProfile>) {
    const row = this.deps.db.query("SELECT body_enc FROM users WHERE id = ?").get(userId) as { body_enc: string } | null;
    if (!row) return;
    const body = { ...openBody(this.deps.crypto, "users.body_enc", userId, row.body_enc), ...change };
    this.deps.db.query("UPDATE users SET body_enc = ? WHERE id = ?").run(sealBody(this.deps.crypto, "users.body_enc", userId, body), userId);
    this.bus.emit({ accountId: userId });
  }

  /** The bots' language for the account (Asetukset → Kieli). */
  setLocale(userId: string, locale: Locale) {
    this.deps.db.query("UPDATE users SET locale = ? WHERE id = ?").run(locale, userId);
  }

  /** The account's language for messages sent outside an update (notifications); Finnish when not chosen. */
  localeOf(userId: string): Locale {
    const row = this.deps.db.query("SELECT locale FROM users WHERE id = ?").get(userId) as { locale: Locale | null } | null;
    return row?.locale ?? DEFAULT_LOCALE;
  }

  setAnnouncementMessages(userId: string, on: boolean) {
    this.deps.db.query("UPDATE users SET announcement_messages = ? WHERE id = ?").run(on ? 1 : 0, userId);
    this.bus.emit({ accountId: userId });
  }

  updateChartName(userId: string, chartName: ChartName) {
    this.deps.db.query("UPDATE users SET chart_name = ? WHERE id = ?").run(chartName, userId);
    this.bus.emit({ accountId: userId });
  }

  /** A name of the account's own: it follows no login any more. `fullName`: undefined keeps the stored one, null removes it (a name typed on the site is the only one). */
  updateName(userId: string, name: string, fullName?: string | null) {
    const { crypto } = this.deps;
    this.deps.db
      .query("UPDATE users SET name_enc = ?1, name_follows = NULL, full_name_enc = CASE WHEN ?2 THEN NULL ELSE coalesce(?3, full_name_enc) END WHERE id = ?4")
      .run(crypto.seal("users.name_enc", userId, name), fullName === null ? 1 : 0, crypto.seal("users.full_name_enc", userId, fullName || null), userId);
    this.bus.emit({ accountId: userId });
  }

  /** Deletes the user and, through ON DELETE CASCADE, all drinks, memberships and logins. */
  delete(userId: string) {
    this.deps.db.transaction(() => {
      this.deps.db
        .query("DELETE FROM pending WHERE user_id = ?1 OR user_id IN (SELECT id FROM identities WHERE account_id = ?1)")
        .run(userId);
      // An open Discord Activity may still be watched (anyone in the call may), but it no longer
      // points at this person's login: no foreign key would clear it.
      this.deps.db
        .query("UPDATE activity_screens SET identity = NULL WHERE identity IN (SELECT id FROM identities WHERE account_id = ?)")
        .run(userId);
      countDeletion(this.deps, userId);
      this.deps.db.query("DELETE FROM users WHERE id = ?").run(userId);
    })();
    this.bus.emit({ accountId: userId });
  }

  /**
   * Everything stored about the user, as CSV files in the same format as the original
   * bot's /data. `userid` is the legacy sha256 so the files can be re-imported with /tuo.
   */
  exportCsv(userId: string, telegramUserId: number): { filename: string; csv: string }[] | null {
    const profile = this.get(userId);
    if (!profile) return null;
    const legacyId = legacyHash(telegramUserId);
    const drinks = this.deps.db
      .query("SELECT id, alcohol_mg, description, created_at, product_id, kcal FROM drinks WHERE user_id = ? ORDER BY created_at")
      .all(userId) as {
      id: number;
      alcohol_mg: number;
      description: string;
      created_at: number;
      product_id: string | null;
      kcal: number | null;
    }[];
    const groups = this.deps.db
      .query("SELECT group_id FROM group_members WHERE user_id = ?")
      .all(userId) as { group_id: string }[];
    const barcodes = this.deps.db
      .query("SELECT ean, kind, name, size_l, abv, kcal100, created_at FROM custom_products WHERE added_by = ? ORDER BY created_at")
      .all(userId) as { ean: string; kind: string; name: string; size_l: number; abv: number; kcal100: number | null; created_at: number }[];
    const reports = this.deps.db
      .query("SELECT ean, message_enc, created_at FROM custom_product_reports WHERE reported_by = ? ORDER BY created_at")
      .all(userId) as { ean: string; message_enc: string; created_at: number }[];

    const measurements = this.deps.db
      .query(
        `SELECT measured_at, reading_enc, notes_enc, body_enc
         FROM calibration_observations WHERE user_id = ? ORDER BY measured_at, id`,
      )
      .all(userId) as {
      measured_at: number;
      reading_enc: string;
      notes_enc: string | null;
      body_enc: string;
    }[];

    return [
      {
        filename: "user.csv",
        csv: toCsv(
          ["userid", "nick", "weight", "gender", "height", "read_terms", "read_announcements", "created"],
          [
            {
              userid: legacyId,
              nick: profile.name,
              weight: profile.weight,
              gender: profile.gender,
              height: profile.height,
              read_terms: profile.acceptedTerms,
              read_announcements: 0,
              created: new Date(profile.createdAt),
            },
          ],
        ),
      },
      {
        filename: "drinks.csv",
        csv: toCsv(
          ["id", "userid", "alcohol", "description", "created", "product_id", "kcal"],
          drinks.map((d) => ({
            id: d.id,
            userid: legacyId,
            alcohol: d.alcohol_mg,
            description: d.description,
            created: new Date(d.created_at),
            product_id: d.product_id,
            kcal: d.kcal,
          })),
        ),
      },
      {
        filename: "groups.csv",
        csv: toCsv(
          ["userid", "groupid"],
          // Prefixed so a re-import doesn't mistake these HMACs for original-bot group hashes.
          groups.map((g) => ({ userid: legacyId, groupid: `v2:${g.group_id}` })),
        ),
      },
      // Products the user added for unknown barcodes. Shared with everyone, so not re-importable.
      ...(barcodes.length
        ? [
            {
              filename: "barcodes.csv",
              csv: toCsv(
                ["ean", "kind", "name", "size_cl", "abv", "kcal_100ml", "created"],
                barcodes.map((b) => ({
                  ean: b.ean,
                  kind: b.kind,
                  name: b.name,
                  size_cl: Math.round(b.size_l * 1000) / 10,
                  abv: b.abv,
                  kcal_100ml: b.kcal100,
                  created: new Date(b.created_at),
                })),
              ),
            },
          ]
        : []),
      // Breathalyzer measurements (Calibrate). Not re-importable.
      ...(measurements.length
        ? [
            {
              filename: "calibration.csv",
              csv: toCsv(
                ["measured", "value", "unit", "breath_ratio", "permille", "device_maker", "device_model", "notes", "weight", "height", "gender"],
                measurements.map((m) => {
                  const r = openReading(this.deps.crypto, userId, m.reading_enc);
                  return {
                    ...openBody(this.deps.crypto, "calibration_observations.body_enc", userId, m.body_enc),
                    measured: new Date(m.measured_at),
                    value: r.value,
                    unit: r.unit,
                    breath_ratio: r.breathRatio,
                    permille: r.permille,
                    device_maker: r.deviceMaker,
                    device_model: r.deviceModel,
                    notes: this.deps.crypto.open("calibration_observations.notes_enc", userId, m.notes_enc),
                  };
                }),
              ),
            },
          ]
        : []),
      // Open error reports on user-added products, until an admin handles them.
      ...(reports.length
        ? [
            {
              filename: "product_reports.csv",
              csv: toCsv(
                ["ean", "message", "created"],
                reports.map((r) => ({ ean: r.ean, message: this.deps.crypto.open("custom_product_reports.message_enc", `${r.ean}:${userId}`, r.message_enc), created: new Date(r.created_at) })),
              ),
            },
          ]
        : []),
    ];
  }

  /** exportCsv's files as one zip (/data and the website), which /tuo takes as it is. */
  async exportCsvZip(userId: string, telegramUserId: number): Promise<{ filename: string; data: Uint8Array } | null> {
    const files = this.exportCsv(userId, telegramUserId);
    if (!files) return null;
    const archive = new Bun.Archive(Object.fromEntries(files.map((f) => [f.filename, f.csv])), { format: "zip" });
    const day = new Date(this.deps.now()).toISOString().slice(0, 10);
    return { filename: `blakkiskili-${day}.zip`, data: await archive.bytes() };
  }

  /**
   * The personal-data export as a zip, or null without an account: the JSON files (exportGdpr) in
   * json/, and index.html with the pages in html/ to look at them with, in the language in force.
   */
  async exportGdprZip(userId: string): Promise<Uint8Array | null> {
    // Read in one go, so the parts belong together; the pages are made from it in slices.
    const files = this.exportGdpr(userId);
    if (!files) return null;
    const entries = await inSlices(
      (function* () {
        const out = yield* exportPages(files);
        for (const [name, doc] of Object.entries(files)) {
          out[`json/${name}`] = `${JSON.stringify(doc, null, 2)}\n`;
          yield;
        }
        return out;
      })(),
    );
    const archive = await new Bun.Archive(entries, { format: "zip" }).bytes();
    return this.get(userId) ? archive : null; // the account may have been deleted meanwhile
  }

  /**
   * A complete, non-importable personal-data export: one JSON document per file of the zip, by
   * file name. Unlike exportCsv(), this does not depend on a Telegram login and does not include a
   * user's data held by another account or by the global catalogue. Stored credentials are
   * represented by metadata only; token and HMAC values are not exported.
   */
  exportGdpr(userId: string) {
    const row = this.deps.db
      .query(
        `SELECT id, name_enc, full_name_enc, name_follows, chart_name, body_enc, accepted_terms_at,
                created_at, announcements_seen_at, announcement_messages, announcements_unreachable_at, last_active_at, inactivity_warned_at, bac_model, bac_model_trial, locale, delete_old_months
         FROM users WHERE id = ?`,
      )
      .get(userId) as
      | {
          id: string;
          name_enc: string;
          full_name_enc: string | null;
          name_follows: NameFollows | null;
          chart_name: ChartName;
          body_enc: string;
          accepted_terms_at: number | null;
          created_at: number;
          announcements_seen_at: number;
          announcement_messages: number;
          announcements_unreachable_at: number;
          last_active_at: number;
          inactivity_warned_at: number | null;
          bac_model: BacModelChoice;
          bac_model_trial: number;
          locale: Locale | null;
          delete_old_months: number | null;
        }
      | null;
    if (!row) return null;

    const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
    const contacts = new Map(this.identities.contacts(userId).map((c) => [c.platform, c.address]));
    const identities = this.identities.list(userId).map((i) => ({
      platform: i.platform,
      createdAt: iso(i.createdAt),
      contact: i.platform === "telegram" || i.platform === "discord" ? (contacts.get(i.platform) ?? null) : null,
      names: this.identities.names(userId, i.platform),
    }));

    const drinks = (
      this.deps.db
        .query("SELECT id, alcohol_mg, description, created_at, product_id, kcal FROM drinks WHERE user_id = ? ORDER BY created_at, id")
        .all(userId) as { id: number; alcohol_mg: number; description: string; created_at: number; product_id: string | null; kcal: number | null }[]
    ).map((d) => ({
      id: d.id,
      alcoholMg: d.alcohol_mg,
      description: d.description,
      createdAt: iso(d.created_at),
      productId: d.product_id,
      kcal: d.kcal,
    }));

    // The website's random keys of deleted drinks, kept a few days (Drinks.wasDeleted).
    const deletedDrinkIdentifiers = (
      this.deps.db.query("SELECT client_key, deleted_at FROM deleted_drink_keys WHERE user_id = ? ORDER BY deleted_at").all(userId) as { client_key: string; deleted_at: number }[]
    ).map((k) => ({ identifier: k.client_key, deletedAt: iso(k.deleted_at) }));

    const favorites = (
      this.deps.db
        .query("SELECT id, description, alcohol_mg, product_id, kcal, created_at FROM favorites WHERE user_id = ? ORDER BY created_at, id")
        .all(userId) as { id: number; description: string; alcohol_mg: number; product_id: string | null; kcal: number | null; created_at: number }[]
    ).map((f) => ({
      id: f.id,
      description: f.description,
      alcoholMg: f.alcohol_mg,
      productId: f.product_id,
      kcal: f.kcal,
      createdAt: iso(f.created_at),
    }));

    const mixedDrinks = (
      this.deps.db
        .query("SELECT id, name_enc, parts_enc, alcohol_mg, kcal, created_at, updated_at FROM mixes WHERE user_id = ? ORDER BY created_at, id")
        .all(userId) as { id: number; name_enc: string; parts_enc: string; alcohol_mg: number; kcal: number | null; created_at: number; updated_at: number }[]
    ).map((m) => ({
      id: m.id,
      name: this.deps.crypto.open("mixes.name_enc", userId, m.name_enc),
      parts: JSON.parse(this.deps.crypto.open("mixes.parts_enc", userId, m.parts_enc)) as MixPart[],
      alcoholMg: m.alcohol_mg,
      kcal: m.kcal,
      createdAt: iso(m.created_at),
      updatedAt: iso(m.updated_at),
    }));

    // 0 fine … 4 awful; the night is the Helsinki date its noon-to-noon window begins on.
    const morningsAfter = (
      this.deps.db
        .query("SELECT night, rating_enc, created_at, updated_at FROM hangovers WHERE user_id = ? ORDER BY night")
        .all(userId) as { night: string; rating_enc: string; created_at: number; updated_at: number }[]
    ).map((h) => ({ night: h.night, rating: Number(this.deps.crypto.open("hangovers.rating_enc", `${userId}:${h.night}`, h.rating_enc)), createdAt: iso(h.created_at), updatedAt: iso(h.updated_at) }));

    const memberships = (
      this.deps.db
        .query(
          `SELECT g.id, g.name_enc, g.kind, g.created_at, g.chat_enc, g.guild_enc, g.owner_id,
                  m.joined_at, m.on_screen, m.role, m.position
           FROM group_members m JOIN groups g ON g.id = m.group_id
           WHERE m.user_id = ? ORDER BY m.joined_at, g.id`,
        )
        .all(userId) as {
          id: string;
          name_enc: string | null;
          kind: GroupKind;
          created_at: number;
          chat_enc: string | null;
          guild_enc: string | null;
          owner_id: string | null;
          joined_at: number;
          on_screen: ScreenPresence;
          role: string;
          position: number | null;
        }[]
    ).map((g) => {
      let telegramChatId: number | null = null;
      if (g.chat_enc) {
        try {
          const value = Number(this.deps.crypto.open("groups.chat_enc", g.id, g.chat_enc));
          if (Number.isSafeInteger(value)) telegramChatId = value;
        } catch {}
      }
      return {
        groupId: g.id,
        kind: g.kind,
        name: this.deps.crypto.open("groups.name_enc", g.id, g.name_enc),
        groupCreatedAt: iso(g.created_at),
        joinedAt: iso(g.joined_at),
        onScreen: g.on_screen,
        ownOrder: g.position,
        owned: g.owner_id === userId,
        ...(g.kind === "web" ? { role: g.role } : {}),
        telegramChatId,
        discordServerId: this.deps.crypto.open("groups.guild_enc", g.id, g.guild_enc),
      };
    });

    const legacyMemberships = (
      this.deps.db
        .query("SELECT legacy_group_id FROM legacy_group_memberships WHERE user_id = ? ORDER BY legacy_group_id")
        .all(userId) as { legacy_group_id: string }[]
    ).map((g) => g.legacy_group_id);

    const pending = (
      this.deps.db
        .query(
          `SELECT p.user_id, p.state, p.updated_at
           FROM pending p
           WHERE p.user_id = ? OR p.user_id IN (SELECT id FROM identities WHERE account_id = ?)`,
        )
        .all(userId, userId) as { user_id: string; state: string; updated_at: number }[]
    ).map((p) => {
      let state: unknown = null;
      try {
        state = JSON.parse(this.deps.crypto.open("pending.state", p.user_id, p.state));
      } catch {
        // Undecryptable: that it exists still shows.
      }
      return { identityId: p.user_id, state, updatedAt: iso(p.updated_at) };
    });

    const webSessions = (
      this.deps.db
        .query(
          `SELECT w.created_at, w.last_seen_at, w.expires_at, w.app_seen_at, w.verified_at, i.platform
           FROM web_sessions w LEFT JOIN identities i ON i.id = w.identity_id
           WHERE w.account_id = ? ORDER BY w.created_at`,
        )
        .all(userId) as { created_at: number; last_seen_at: number; expires_at: number; app_seen_at: number | null; verified_at: number; platform: string | null }[]
    ).map((s) => ({
      loginPlatform: s.platform,
      createdAt: iso(s.created_at),
      lastSeenAt: iso(s.last_seen_at),
      expiresAt: iso(s.expires_at),
      // when the person last signed in or confirmed with a login; null: not since this was recorded
      lastConfirmedAt: s.verified_at === 0 ? null : iso(s.verified_at),
      // when the session was last opened in the installed app (api/app.ts); null: never
      lastOpenedAsAppAt: s.app_seen_at === null ? null : iso(s.app_seen_at),
    }));

    const loginLinks = (
      this.deps.db
        .query(
          `SELECT w.expires_at, i.platform
           FROM web_login_links w LEFT JOIN identities i ON i.id = w.identity_id
           WHERE w.account_id = ? ORDER BY w.expires_at`,
        )
        .all(userId) as { expires_at: number; platform: string | null }[]
    ).map((l) => ({ loginPlatform: l.platform, expiresAt: iso(l.expires_at) }));

    const apiTokens = (
      this.deps.db
        .query("SELECT token_hash, name_enc, can_read_drinks, can_log, can_edit_favorites, can_add_products, created_at, expires_at, last_used_at FROM api_tokens WHERE account_id = ? ORDER BY created_at, rowid")
        .all(userId) as { token_hash: string; name_enc: string; can_read_drinks: number; can_log: number; can_edit_favorites: number; can_add_products: number; created_at: number; expires_at: number; last_used_at: number | null }[]
    ).map((t) => ({ name: this.deps.crypto.open("api_tokens.name_enc", t.token_hash, t.name_enc), canReadDrinks: t.can_read_drinks === 1, canLogDrinks: t.can_log === 1, canEditFavorites: t.can_edit_favorites === 1, canAddProducts: t.can_add_products === 1, createdAt: iso(t.created_at), expiresAt: iso(t.expires_at), lastUsedAt: iso(t.last_used_at) }));

    const linkCodes = (
      this.deps.db.query("SELECT expires_at FROM link_codes WHERE account_id = ?").all(userId) as { expires_at: number }[]
    ).map((c) => ({ expiresAt: iso(c.expires_at) }));

    const passkeys = this.passkeysExport(userId);

    // Web Push: which push service and when, not the endpoint's path or the keys (they are
    // capabilities: anyone holding them could send this browser notifications).
    const pushSubscriptions = (
      this.deps.db
        .query("SELECT endpoint_hash, endpoint_enc, created_at, last_seen_at FROM push_subscriptions WHERE account_id = ? ORDER BY created_at")
        .all(userId) as { endpoint_hash: string; endpoint_enc: string; created_at: number; last_seen_at: number }[]
    ).map((p) => {
      let pushService: string | null = null;
      try {
        pushService = new URL(this.deps.crypto.open("push_subscriptions.endpoint_enc", p.endpoint_hash, p.endpoint_enc)).host;
      } catch {
        // An undecryptable or malformed row still shows that it exists.
      }
      return { pushService, createdAt: iso(p.created_at), lastSubscribedAt: iso(p.last_seen_at) };
    });

    const announcementsSeen = (
      this.deps.db
        .query("SELECT announcement_id, seen_at FROM announcement_seen WHERE user_id = ? ORDER BY announcement_id")
        .all(userId) as { announcement_id: number; seen_at: number }[]
    ).map((a) => ({ announcementPublishedAt: iso(a.announcement_id), seenAt: iso(a.seen_at) }));

    // Discord Activity sign-ins (an hour each), held by the account's Discord login.
    const activitySignIns = (
      this.deps.db
        .query(
          `SELECT group_id, created_at, expires_at FROM activity_screens
           WHERE identity IN (SELECT id FROM identities WHERE account_id = ?) ORDER BY created_at`,
        )
        .all(userId) as { group_id: string; created_at: number; expires_at: number }[]
    ).map((s) => ({ groupId: s.group_id, createdAt: iso(s.created_at), expiresAt: iso(s.expires_at) }));

    const trustedAdder = (
      this.deps.db.query("SELECT granted_at FROM trusted_product_adders WHERE user_id = ?").get(userId) as { granted_at: number } | null
    );

    // An admin's restrictions on the account, including ended ones not yet pruned.
    const restrictions = (
      this.deps.db.query("SELECT scope, until, created_at FROM account_restrictions WHERE user_id = ? ORDER BY created_at").all(userId) as {
        scope: string;
        until: number | null;
        created_at: number;
      }[]
    ).map((r) => ({ scope: r.scope, until: iso(r.until), createdAt: iso(r.created_at) }));

    const addedProducts = (
      this.deps.db
        .query("SELECT ean, kind, name, size_l, abv, kcal100, created_at, updated_at FROM custom_products WHERE added_by = ? ORDER BY created_at")
        .all(userId) as { ean: string; kind: string; name: string; size_l: number; abv: number; kcal100: number | null; created_at: number; updated_at: number }[]
    ).map((p) => ({
      ean: p.ean,
      kind: p.kind,
      name: p.name,
      sizeLitres: p.size_l,
      abv: p.abv,
      kcalPer100Ml: p.kcal100,
      createdAt: iso(p.created_at),
      updatedAt: iso(p.updated_at),
    }));

    const reports = (
      this.deps.db
        .query("SELECT ean, message_enc, created_at FROM custom_product_reports WHERE reported_by = ? ORDER BY created_at")
        .all(userId) as { ean: string; message_enc: string; created_at: number }[]
    ).map((r) => ({ ean: r.ean, message: this.deps.crypto.open("custom_product_reports.message_enc", `${r.ean}:${userId}`, r.message_enc), createdAt: iso(r.created_at) }));

    const feedback = (
      this.deps.db
        .query("SELECT kind, content_enc, created_at FROM feedback WHERE user_id = ? ORDER BY created_at, id")
        .all(userId) as { kind: string; content_enc: string; created_at: number }[]
    ).map((f) => ({
      kind: f.kind,
      ...(JSON.parse(this.deps.crypto.open("feedback.content_enc", userId, f.content_enc)) as { message: string; details: string | null }),
      createdAt: iso(f.created_at),
    }));

    const screens = (
      this.deps.db
        .query("SELECT group_id, account_id, created_at, expires_at FROM screen_tokens WHERE created_by = ? ORDER BY created_at")
        .all(userId) as { group_id: string | null; account_id: string | null; created_at: number; expires_at: number }[]
    ).map((s) => ({
      target: s.group_id !== null ? { type: "group", groupId: s.group_id } : { type: "account", accountId: s.account_id },
      createdAt: iso(s.created_at),
      expiresAt: iso(s.expires_at),
    }));

    const invites = (
      this.deps.db
        .query("SELECT group_id, expires_at FROM group_invites WHERE created_by = ? ORDER BY expires_at")
        .all(userId) as { group_id: string; expires_at: number }[]
    ).map((i) => ({ groupId: i.group_id, expiresAt: iso(i.expires_at) }));

    const jams = (
      this.deps.db
        .query("SELECT code_hash, group_id, name_enc, started_at, expires_at, joins FROM group_jams WHERE started_by = ? ORDER BY started_at")
        .all(userId) as { code_hash: string; group_id: string; name_enc: string | null; started_at: number; expires_at: number | null; joins: number }[]
    ).map((j) => ({
      groupId: j.group_id,
      name: this.deps.crypto.open("group_jams.name_enc", j.code_hash, j.name_enc),
      startedAt: iso(j.started_at),
      expiresAt: j.expires_at === null ? null : iso(j.expires_at),
      joinedCount: j.joins,
    }));

    const calibration = (
      this.deps.db
        .query(
          `SELECT id, measured_at, reading_enc, notes_enc, body_enc, created_at, updated_at
           FROM calibration_observations WHERE user_id = ? ORDER BY measured_at, id`,
        )
        .all(userId) as {
          id: number;
          measured_at: number;
          reading_enc: string;
          notes_enc: string | null;
          body_enc: string;
          created_at: number;
          updated_at: number;
        }[]
    ).map((o) => ({
      id: o.id,
      measuredAt: iso(o.measured_at),
      ...openReading(this.deps.crypto, userId, o.reading_enc),
      notes: this.deps.crypto.open("calibration_observations.notes_enc", userId, o.notes_enc),
      bodyWhenAdded: openBody(this.deps.crypto, "calibration_observations.body_enc", userId, o.body_enc),
      createdAt: iso(o.created_at),
      updatedAt: iso(o.updated_at),
    }));
    const research = this.deps.db.query("SELECT version, granted_at FROM research_consents WHERE user_id = ?").get(userId) as
      | { version: string; granted_at: number }
      | null;

    const sections = {
      "account.json": {
        format: "blakkiskili-gdpr-export",
        exportedAt: iso(this.deps.now()),
        files: [] as string[],
        account: {
          opaqueId: row.id,
          name: this.deps.crypto.open("users.name_enc", row.id, row.name_enc),
          fullName: this.deps.crypto.open("users.full_name_enc", row.id, row.full_name_enc),
          nameFollows: row.name_follows,
          chartName: row.chart_name,
          ...openBody(this.deps.crypto, "users.body_enc", row.id, row.body_enc),
          acceptedTermsAt: iso(row.accepted_terms_at),
          createdAt: iso(row.created_at),
          announcementsSeenAt: iso(row.announcements_seen_at),
          announcementMessages: row.announcement_messages === 1,
          announcementsUndeliverableUpTo: iso(row.announcements_unreachable_at || null),
          lastActiveAt: iso(row.last_active_at),
          inactivityWarnedAt: iso(row.inactivity_warned_at),
          botLanguage: row.locale,
          deletesOldDrinksAfterMonths: row.delete_old_months,
          estimateModel: row.bac_model,
          estimateModelTriedBeforeReady: row.bac_model_trial === 1,
          estimateModelHistory: modelHistory(this.deps, userId).map((m) => ({
            from: iso(m.from),
            doseFactor: m.params?.doseFactor ?? null,
            eliminationRatePermillePerHour: m.params?.eliminationRate ?? null,
            modelVersion: m.version,
          })),
        },
        pendingTypedInput: pending,
        restrictions,
      },
      "logins.json": {
        identities,
        passkeys,
        webSessions,
        unusedWebLoginLinks: loginLinks,
        activeAccountLinkCodes: linkCodes,
        activitySignIns,
        apiTokens,
      },
      "drinks.json": { drinks, deletedDrinkIdentifiers },
      "favorites.json": { favorites },
      "mixed-drinks.json": { mixedDrinks },
      "mornings-after.json": { morningsAfter },
      "calibration.json": {
        calibrationObservations: calibration,
        researchConsent: research ? { version: research.version, grantedAt: iso(research.granted_at) } : null,
      },
      "groups.json": {
        memberships,
        legacyMembershipHashes: legacyMemberships,
        createdScreenLinks: screens,
        createdGroupInvites: invites,
        startedJams: jams,
      },
      "products.json": {
        trustedProductAdderSince: trustedAdder ? iso(trustedAdder.granted_at) : null,
        addedProducts,
        openProductReports: reports,
      },
      // Problems and ideas sent to the admins, until one of them handles them.
      "feedback.json": { openFeedback: feedback },
      "notifications.json": { pushSubscriptions, announcementsSeen },
    };
    sections["account.json"].files = Object.keys(sections);
    return sections;
  }

  private passkeysExport(userId: string) {
    const rows = (
      this.deps.db
        .query(
          `SELECT p.id, p.public_key, p.counter, p.transports, p.created_at, p.last_used_at
           FROM passkeys p JOIN identities i ON i.id = p.identity_id
           WHERE i.account_id = ? ORDER BY p.created_at, p.rowid`,
        )
        .all(userId) as {
          id: string;
          public_key: Uint8Array;
          counter: number;
          transports: string | null;
          created_at: number;
          last_used_at: number | null;
        }[]
    );
    return rows.map((p) => {
      let transports: string[] = [];
      try {
        const parsed = JSON.parse(p.transports ?? "[]");
        if (Array.isArray(parsed)) transports = parsed.filter((t) => typeof t === "string");
      } catch {}
      return {
        credentialId: p.id,
        publicKeyBase64Url: Buffer.from(p.public_key).toString("base64url"),
        signatureCounter: p.counter,
        transports,
        createdAt: new Date(p.created_at).toISOString(),
        lastUsedAt: p.last_used_at === null ? null : new Date(p.last_used_at).toISOString(),
      };
    });
  }
}

/** The name a chart shows for this account, per their choice. */
export function chartLabel(p: { name: string; fullName: string | null; chartName: ChartName }): string {
  return p.chartName === "username" ? p.name : (p.fullName ?? p.name);
}
