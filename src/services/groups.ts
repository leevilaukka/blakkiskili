import { randomBytes, randomInt } from "node:crypto";
import type { DrinkSample, Gender } from "../lib/alcomath.ts";
import { estimateFor, type PersonBody } from "../lib/bac.ts";
import { legacyHash } from "../lib/ids.ts";
import { DAY_MS, HOUR_MS, STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import { EBAC_WINDOW_MS } from "./drinks.ts";
import { modelHistories } from "./bacmodel.ts";
import { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";
import type { ChartName } from "./accounts.ts";

export interface GroupMemberStatus {
  userId: string;
  name: string;
  permilles: number;
  standardDrinks: number; // unburned alcohol, in standard drinks
  std12h: number; // consumed in the last 12h, in standard drinks
  std24h: number;
}

export const MAX_WEB_GROUPS_PER_OWNER = 10;
export const MAX_WEB_GROUP_MEMBERS = 100;
export const GROUP_NAME_MAX = 40;
export const INVITE_TTL_MS = 7 * DAY_MS;
/** How long a jam may last: from half an hour (a bar stop) to a week (a festival). */
export const JAM_MIN_MS = 30 * 60 * 1000;
export const JAM_MAX_MS = 7 * DAY_MS;

export interface Jam {
  groupId: string;
  code: string;
  startedBy: string | null;
  startedAt: number;
  expiresAt: number;
}

/** How long a code that links a group to a Discord server lasts. */
export const DISCORD_CODE_TTL_MS = 15 * 60 * 1000;
// As account-linking codes: unambiguous when typed from another screen.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export type DiscordLinkResult =
  | { ok: true; groupId: string }
  | {
      ok: false;
      /** invalid: unknown or expired; already: linked to this server; taken: the server has another group; group_taken: the group has another server. */
      reason: "invalid" | "already" | "taken" | "group_taken";
    };

export type JoinResult = { ok: true; groupId: string } | { ok: false; reason: "invalid" | "already_member" | "full" };

export type GroupKind = "telegram" | "web";

export interface GroupInfo {
  id: string;
  /** Null for Telegram groups until someone says /moro in the chat after names were introduced. */
  name: string | null;
  kind: GroupKind;
  createdAt: number;
  memberCount: number;
}

export interface MemberHistory {
  userId: string;
  name: string;
  /** Telegram first + last name for charts; null until the user next uses the bot. */
  fullName: string | null;
  chartName: ChartName;
  /** With the member's calibration factor, if they use their own model. */
  body: PersonBody;
  drinks: DrinkSample[];
}

/** A member of a group, whether or not they have drunk recently. */
export interface Member extends MemberHistory {
  joinedAt: number;
  hideOnScreen: boolean;
}

/** "  Kaverit\n 2026 " → "Kaverit 2026"; null when empty or too long. */
export function cleanGroupName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/[\p{C}\s]+/gu, " ").trim();
  return name.length >= 1 && [...name].length <= GROUP_NAME_MAX ? name : null;
}

export class Groups {
  constructor(
    private readonly deps: Deps,
    private readonly bus = new ChangeBus(),
  ) {}

  private ensureGroup(groupId: string) {
    this.deps.db
      .query("INSERT OR IGNORE INTO groups (id, created_at) VALUES (?, ?)")
      .run(groupId, this.deps.now());
  }

  private encryptName(name: string) {
    return this.deps.crypto.encrypt(name);
  }

  // ---------- Telegram chats (the bot) ----------

  /** `title` is the chat's title; it becomes the group's name on the website. */
  join(userId: string, chatId: number, title?: string) {
    const groupId = this.deps.crypto.groupKey(chatId);
    this.ensureGroup(groupId);
    this.deps.db
      .query("INSERT OR IGNORE INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)")
      .run(userId, groupId, this.deps.now());
    const name = cleanGroupName(title);
    if (name) this.deps.db.query("UPDATE groups SET name_enc = ? WHERE id = ? AND kind = 'telegram'").run(this.encryptName(name), groupId);
    this.bus.emit({ accountId: userId, groupId });
  }

  /**
   * Keeps the chat id (encrypted) of a group the bot already knows, so the website can fetch the
   * group's photo for event screens. Does nothing for chats no Kili user has joined.
   */
  rememberChat(chatId: number) {
    this.deps.db
      .query("UPDATE groups SET chat_enc = ? WHERE id = ? AND kind = 'telegram' AND chat_enc IS NULL")
      .run(this.deps.crypto.encrypt(String(chatId)), this.deps.crypto.groupKey(chatId));
  }

  /** The Telegram chat id of a group, when recorded (see rememberChat); only for fetching its photo. */
  telegramChatId(groupId: string): number | null {
    const row = this.deps.db.query("SELECT chat_enc FROM groups WHERE id = ? AND kind = 'telegram'").get(groupId) as { chat_enc: string | null } | null;
    if (!row?.chat_enc) return null;
    const id = Number(this.deps.crypto.decrypt(row.chat_enc));
    return Number.isSafeInteger(id) ? id : null;
  }

  leave(userId: string, chatId: number) {
    const groupId = this.deps.crypto.groupKey(chatId);
    this.deps.db.query("DELETE FROM group_members WHERE user_id = ? AND group_id = ?").run(userId, groupId);
    this.revokeScreensOf(userId, groupId);
    this.endJamsOf(userId, groupId);
    // Also forget an imported membership so the user isn't re-added automatically.
    this.deps.db
      .query("DELETE FROM legacy_group_memberships WHERE user_id = ? AND legacy_group_id = ?")
      .run(userId, legacyHash(chatId));
    this.bus.emit({ accountId: userId, groupId });
  }

  /**
   * A former member's screen links of the group stop working (the link is a credential they
   * hold); open screens are told to stop. Links others made stay.
   */
  private revokeScreensOf(accountId: string, groupId: string) {
    const gone = this.deps.db
      .query("DELETE FROM screen_tokens WHERE group_id = ? AND created_by = ? RETURNING token_hash")
      .all(groupId, accountId) as { token_hash: string }[];
    for (const r of gone) this.bus.emit({ screenHash: r.token_hash });
  }

  isMember(userId: string, chatId: number): boolean {
    return this.isMemberOf(userId, this.deps.crypto.groupKey(chatId));
  }

  // ---------- by group id (the website) ----------

  isMemberOf(accountId: string, groupId: string): boolean {
    return !!this.deps.db.query("SELECT 1 FROM group_members WHERE user_id = ? AND group_id = ?").get(accountId, groupId);
  }

  private info(row: { id: string; name_enc: string | null; kind: GroupKind; created_at: number; members: number }): GroupInfo {
    return {
      id: row.id,
      name: row.name_enc === null ? null : this.deps.crypto.decrypt(row.name_enc),
      kind: row.kind,
      createdAt: row.created_at,
      memberCount: row.members,
    };
  }

  get(groupId: string): GroupInfo | null {
    const row = this.deps.db
      .query(
        `SELECT g.id, g.name_enc, g.kind, g.created_at, (SELECT count(*) FROM group_members WHERE group_id = g.id) AS members
         FROM groups g WHERE g.id = ?`,
      )
      .get(groupId) as Parameters<Groups["info"]>[0] | null;
    return row ? this.info(row) : null;
  }

  /** The account's groups, newest membership first, with whether they hide on shared screens. */
  listFor(accountId: string): (GroupInfo & { hideOnScreen: boolean })[] {
    const rows = this.deps.db
      .query(
        `SELECT g.id, g.name_enc, g.kind, g.created_at, m.hide_on_screen,
                (SELECT count(*) FROM group_members WHERE group_id = g.id) AS members
         FROM group_members m JOIN groups g ON g.id = m.group_id
         WHERE m.user_id = ? ORDER BY m.joined_at DESC, g.id`,
      )
      .all(accountId) as (Parameters<Groups["info"]>[0] & { hide_on_screen: number })[];
    return rows.map((r) => ({ ...this.info(r), hideOnScreen: r.hide_on_screen === 1 }));
  }

  groupIdsOf(accountId: string): string[] {
    return (this.deps.db.query("SELECT group_id FROM group_members WHERE user_id = ?").all(accountId) as { group_id: string }[]).map((r) => r.group_id);
  }

  /**
   * Who may rename, remove members, delete and rotate the invite: the creator of a web group, or
   * the earliest member when the creator's account is gone. Telegram groups have no owner.
   */
  ownerOf(groupId: string): string | null {
    const row = this.deps.db
      .query(
        `SELECT g.kind, g.owner_id,
                (SELECT user_id FROM group_members WHERE group_id = g.id ORDER BY joined_at, rowid LIMIT 1) AS earliest
         FROM groups g WHERE g.id = ?`,
      )
      .get(groupId) as { kind: GroupKind; owner_id: string | null; earliest: string | null } | null;
    if (!row || row.kind !== "web") return null;
    return row.owner_id ?? row.earliest;
  }

  /** Makes a web group with `ownerId` as its first member, or "limit" when they own too many. */
  createWeb(ownerId: string, name: string): GroupInfo | "limit" {
    const clean = cleanGroupName(name);
    if (!clean) throw new Error("invalid group name");
    const owned = this.deps.db.query("SELECT count(*) AS n FROM groups WHERE kind = 'web' AND owner_id = ?").get(ownerId) as { n: number };
    if (owned.n >= MAX_WEB_GROUPS_PER_OWNER) return "limit";
    const id = randomBytes(16).toString("hex");
    const now = this.deps.now();
    this.deps.db.transaction(() => {
      this.deps.db
        .query("INSERT INTO groups (id, created_at, name_enc, kind, owner_id) VALUES (?, ?, ?, 'web', ?)")
        .run(id, now, this.encryptName(clean), ownerId);
      this.deps.db.query("INSERT INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)").run(ownerId, id, now);
    })();
    this.bus.emit({ accountId: ownerId, groupId: id });
    return this.get(id)!;
  }

  rename(groupId: string, name: string): boolean {
    const clean = cleanGroupName(name);
    if (!clean) return false;
    const changed = this.deps.db.query("UPDATE groups SET name_enc = ? WHERE id = ? AND kind = 'web'").run(this.encryptName(clean), groupId).changes > 0;
    if (changed) this.bus.emit({ groupId });
    return changed;
  }

  /**
   * Takes the account out of the group. An emptied web group is deleted with its links. The owner
   * leaving also unlinks the group's Discord server: the link was theirs to make.
   */
  leaveGroup(accountId: string, groupId: string): boolean {
    const wasOwner = this.ownerOf(groupId) === accountId;
    const left = this.deps.db.query("DELETE FROM group_members WHERE user_id = ? AND group_id = ?").run(accountId, groupId).changes > 0;
    if (!left) return false;
    if (wasOwner) this.unlinkDiscord(groupId);
    this.revokeScreensOf(accountId, groupId);
    this.endJamsOf(accountId, groupId);
    this.deps.db.query("DELETE FROM groups WHERE id = ? AND kind = 'web' AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = ?1)").run(groupId);
    this.bus.emit({ accountId, groupId });
    return true;
  }

  /** The members' accounts are told (so their pages drop the group) before it is deleted. */
  deleteWeb(groupId: string): boolean {
    const members = this.deps.db.query("SELECT user_id FROM group_members WHERE group_id = ?").all(groupId) as { user_id: string }[];
    const deleted = this.deps.db.query("DELETE FROM groups WHERE id = ? AND kind = 'web'").run(groupId).changes > 0;
    if (deleted) {
      this.bus.emit({ groupId });
      for (const m of members) this.bus.emit({ accountId: m.user_id, groupId });
    }
    return deleted;
  }

  setHidden(accountId: string, groupId: string, hidden: boolean): boolean {
    const changed = this.deps.db
      .query("UPDATE group_members SET hide_on_screen = ? WHERE user_id = ? AND group_id = ?")
      .run(hidden ? 1 : 0, accountId, groupId).changes > 0;
    if (changed) this.bus.emit({ accountId, groupId });
    return changed;
  }

  /** Every member of the group with the drinks they logged within `windowMs`. */
  members(groupId: string, windowMs = EBAC_WINDOW_MS): Member[] {
    const now = this.deps.now();
    const rows = this.deps.db
      .query(
        `SELECT u.id, u.name_enc, u.full_name_enc, u.chart_name, u.weight, u.height, u.gender,
                m.joined_at, m.hide_on_screen, d.alcohol_mg, d.created_at
         FROM group_members m
         JOIN users u ON u.id = m.user_id
         LEFT JOIN drinks d ON d.user_id = u.id AND d.created_at > ?
         WHERE m.group_id = ?
         ORDER BY u.id, d.created_at, d.id`,
      )
      .all(now - windowMs, groupId) as {
      id: string;
      name_enc: string;
      full_name_enc: string | null;
      chart_name: ChartName;
      weight: number;
      height: number;
      gender: Gender;
      joined_at: number;
      hide_on_screen: number;
      alcohol_mg: number | null;
      created_at: number | null;
    }[];

    const byUser = new Map<string, Member>();
    for (const r of rows) {
      let entry = byUser.get(r.id);
      if (!entry) {
        entry = {
          userId: r.id,
          name: this.deps.crypto.decrypt(r.name_enc),
          fullName: r.full_name_enc === null ? null : this.deps.crypto.decrypt(r.full_name_enc),
          chartName: r.chart_name,
          body: { weight: r.weight, height: r.height, gender: r.gender },
          drinks: [],
          joinedAt: r.joined_at,
          hideOnScreen: r.hide_on_screen === 1,
        };
        byUser.set(r.id, entry);
      }
      if (r.alcohol_mg !== null && r.created_at !== null) entry.drinks.push({ alcoholMg: r.alcohol_mg, createdAt: r.created_at });
    }
    // Own models, for those who have one (each moment of the history uses what was in force then).
    for (const [userId, history] of modelHistories(this.deps.db, [...byUser.keys()])) {
      byUser.get(userId)!.body.model = history.map(({ from, params }) => ({ from, params }));
    }
    return [...byUser.values()];
  }

  // ---------- invites (web groups) ----------

  /** A new invite code for the group; replaces the previous one. Only its hash is stored. */
  createInvite(groupId: string, createdBy: string): { code: string; expiresAt: number } {
    const code = randomBytes(16).toString("base64url");
    const expiresAt = this.deps.now() + INVITE_TTL_MS;
    this.deps.db.transaction(() => {
      this.deps.db.query("DELETE FROM group_invites WHERE group_id = ?").run(groupId);
      this.deps.db
        .query("INSERT INTO group_invites (code_hash, group_id, created_by, expires_at) VALUES (?, ?, ?, ?)")
        .run(this.deps.crypto.webTokenKey(code), groupId, createdBy, expiresAt);
    })();
    return { code, expiresAt };
  }

  revokeInvite(groupId: string) {
    this.deps.db.query("DELETE FROM group_invites WHERE group_id = ?").run(groupId);
  }

  hasInvite(groupId: string): number | null {
    const row = this.deps.db.query("SELECT expires_at FROM group_invites WHERE group_id = ? AND expires_at > ?").get(groupId, this.deps.now()) as
      | { expires_at: number }
      | null;
    return row?.expires_at ?? null;
  }

  redeemInvite(code: string, accountId: string): JoinResult {
    const row = this.deps.db
      .query("SELECT group_id, expires_at FROM group_invites WHERE code_hash = ?")
      .get(this.deps.crypto.webTokenKey(code)) as { group_id: string; expires_at: number } | null;
    if (!row || row.expires_at <= this.deps.now()) return { ok: false, reason: "invalid" };
    return this.addMember(accountId, row.group_id);
  }

  /** Whether the web group has room for one more. */
  hasRoom(groupId: string): boolean {
    const count = this.deps.db.query("SELECT count(*) AS n FROM group_members WHERE group_id = ?").get(groupId) as { n: number };
    return count.n < MAX_WEB_GROUP_MEMBERS;
  }

  private addMember(accountId: string, groupId: string): JoinResult {
    if (this.isMemberOf(accountId, groupId)) return { ok: false, reason: "already_member" };
    if (!this.hasRoom(groupId)) return { ok: false, reason: "full" };
    this.deps.db.query("INSERT INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)").run(accountId, groupId, this.deps.now());
    this.bus.emit({ accountId, groupId });
    return { ok: true, groupId };
  }

  // ---------- Discord servers (web groups) ----------

  /** A new code that links the group to a Discord server; replaces the group's previous one. */
  createDiscordCode(groupId: string): { code: string; expiresAt: number } {
    const now = this.deps.now();
    const code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    const expiresAt = now + DISCORD_CODE_TTL_MS;
    this.deps.db.transaction(() => {
      this.deps.db.query("DELETE FROM group_discord_codes WHERE group_id = ? OR expires_at <= ?").run(groupId, now);
      this.deps.db.query("INSERT INTO group_discord_codes (code_hash, group_id, expires_at) VALUES (?, ?, ?)").run(this.deps.crypto.linkCodeKey(code), groupId, expiresAt);
    })();
    return { code, expiresAt };
  }

  /**
   * Links the group whose code this is to the server `guildId` (the caller has checked the person
   * may manage the server). The code works once. `name` is the server's, for the group page.
   */
  redeemDiscordCode(code: string, guildId: string, name: string | null): DiscordLinkResult {
    const now = this.deps.now();
    const hash = this.deps.crypto.linkCodeKey(code.toUpperCase().replace(/[\s-]/g, ""));
    const guild = this.deps.crypto.guildKey(guildId);
    return this.deps.db.transaction((): DiscordLinkResult => {
      const row = this.deps.db.query("SELECT group_id, expires_at FROM group_discord_codes WHERE code_hash = ?").get(hash) as
        | { group_id: string; expires_at: number }
        | null;
      if (!row || row.expires_at <= now) return { ok: false, reason: "invalid" };
      const current = this.byGuild(guildId);
      if (current === row.group_id) return { ok: false, reason: "already" };
      if (current) return { ok: false, reason: "taken" };
      const group = this.deps.db.query("SELECT discord_guild FROM groups WHERE id = ? AND kind = 'web'").get(row.group_id) as { discord_guild: string | null } | null;
      if (!group) return { ok: false, reason: "invalid" };
      if (group.discord_guild) return { ok: false, reason: "group_taken" };
      this.deps.db
        .query("UPDATE groups SET discord_guild = ?, discord_guild_enc = ?, discord_name_enc = ? WHERE id = ?")
        .run(guild, this.deps.crypto.encrypt(guildId), name ? this.encryptName(name.slice(0, 100)) : null, row.group_id);
      this.deps.db.query("DELETE FROM group_discord_codes WHERE code_hash = ?").run(hash);
      this.bus.emit({ groupId: row.group_id });
      return { ok: true, groupId: row.group_id };
    })();
  }

  /** The web group linked to a Discord server. */
  byGuild(guildId: string): string | null {
    const row = this.deps.db.query("SELECT id FROM groups WHERE discord_guild = ?").get(this.deps.crypto.guildKey(guildId)) as { id: string } | null;
    return row?.id ?? null;
  }

  /** The Discord server a group is linked to: its id and name. */
  discordLink(groupId: string): { guildId: string; name: string | null } | null {
    const row = this.deps.db.query("SELECT discord_guild_enc, discord_name_enc FROM groups WHERE id = ?").get(groupId) as
      | { discord_guild_enc: string | null; discord_name_enc: string | null }
      | null;
    if (!row?.discord_guild_enc) return null;
    return { guildId: this.deps.crypto.decrypt(row.discord_guild_enc), name: row.discord_name_enc ? this.deps.crypto.decrypt(row.discord_name_enc) : null };
  }

  /** Whether a link code is waiting to be used: its expiry. */
  discordCodeExpiry(groupId: string): number | null {
    const row = this.deps.db.query("SELECT expires_at FROM group_discord_codes WHERE group_id = ? AND expires_at > ?").get(groupId, this.deps.now()) as
      | { expires_at: number }
      | null;
    return row?.expires_at ?? null;
  }

  /** Unlinks the group's Discord server. Memberships made there stay until the people leave the server. */
  unlinkDiscord(groupId: string): boolean {
    const changed =
      this.deps.db
        .query("UPDATE groups SET discord_guild = NULL, discord_guild_enc = NULL, discord_name_enc = NULL WHERE id = ? AND discord_guild IS NOT NULL")
        .run(groupId).changes > 0;
    this.deps.db.query("DELETE FROM group_discord_codes WHERE group_id = ?").run(groupId);
    if (changed) this.bus.emit({ groupId });
    return changed;
  }

  /** /moro on a linked server: joins the group, remembering it was made there. */
  joinViaDiscord(accountId: string, groupId: string): JoinResult {
    const r = this.addMember(accountId, groupId);
    if (r.ok) this.deps.db.query("UPDATE group_members SET via_discord = 1 WHERE user_id = ? AND group_id = ?").run(accountId, groupId);
    return r;
  }

  /** Members who joined on the linked server, whose membership follows the server's. */
  discordMembers(groupId: string): string[] {
    return (this.deps.db.query("SELECT user_id FROM group_members WHERE group_id = ? AND via_discord = 1").all(groupId) as { user_id: string }[]).map(
      (r) => r.user_id,
    );
  }

  // ---------- jams (web groups) ----------

  /**
   * Starts the group's jam, lasting `durationMs` (held to JAM_MIN_MS…JAM_MAX_MS). If one is
   * already going, that one is returned unchanged: two members tapping "start" share one link.
   */
  startJam(groupId: string, startedBy: string, durationMs: number): Jam {
    return this.deps.db.transaction(() => {
      const current = this.jam(groupId);
      if (current) return current;
      const now = this.deps.now();
      const code = randomBytes(16).toString("base64url");
      const expiresAt = now + Math.min(JAM_MAX_MS, Math.max(JAM_MIN_MS, Math.round(durationMs)));
      this.deps.db.query("DELETE FROM group_jams WHERE group_id = ?").run(groupId);
      this.deps.db
        .query("INSERT INTO group_jams (group_id, code_hash, code_enc, started_by, started_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(groupId, this.deps.crypto.webTokenKey(code), this.deps.crypto.encrypt(code), startedBy, now, expiresAt);
      return { groupId, code, startedBy, startedAt: now, expiresAt };
    })();
  }

  /** The group's jam while it lasts. */
  jam(groupId: string): Jam | null {
    const row = this.deps.db
      .query("SELECT code_enc, started_by, started_at, expires_at FROM group_jams WHERE group_id = ? AND expires_at > ?")
      .get(groupId, this.deps.now()) as { code_enc: string; started_by: string | null; started_at: number; expires_at: number } | null;
    if (!row) return null;
    return { groupId, code: this.deps.crypto.decrypt(row.code_enc), startedBy: row.started_by, startedAt: row.started_at, expiresAt: row.expires_at };
  }

  /** The jam a link's code belongs to, while it lasts (no code needs decrypting). */
  jamByCode(code: string): Omit<Jam, "code"> | null {
    const row = this.deps.db
      .query("SELECT group_id, started_by, started_at, expires_at FROM group_jams WHERE code_hash = ? AND expires_at > ?")
      .get(this.deps.crypto.webTokenKey(code), this.deps.now()) as { group_id: string; started_by: string | null; started_at: number; expires_at: number } | null;
    return row ? { groupId: row.group_id, startedBy: row.started_by, startedAt: row.started_at, expiresAt: row.expires_at } : null;
  }

  endJam(groupId: string): boolean {
    return this.deps.db.query("DELETE FROM group_jams WHERE group_id = ?").run(groupId).changes > 0;
  }

  /** Joins through a jam link. */
  joinJam(code: string, accountId: string): JoinResult {
    const jam = this.jamByCode(code);
    return jam ? this.addMember(accountId, jam.groupId) : { ok: false, reason: "invalid" };
  }

  /** A member leaving ends the jam they started: its link is a credential they hold, like a screen link. */
  private endJamsOf(accountId: string, groupId: string) {
    this.deps.db.query("DELETE FROM group_jams WHERE group_id = ? AND started_by = ?").run(groupId, accountId);
  }

  /** Deletes expired invites and web groups nobody belongs to any more. */
  prune(): number {
    const now = this.deps.now();
    const a =
      this.deps.db.query("DELETE FROM group_invites WHERE expires_at <= ?").run(now).changes +
      this.deps.db.query("DELETE FROM group_discord_codes WHERE expires_at <= ?").run(now).changes +
      this.deps.db.query("DELETE FROM group_jams WHERE expires_at <= ?").run(now).changes;
    const b = this.deps.db
      .query("DELETE FROM groups WHERE kind = 'web' AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = groups.id)")
      .run().changes;
    return a + b;
  }

  // Memberships imported from the original bot's groups.csv wait in legacy_group_memberships
  // until the bot is used in that chat. The file only proves who the uploader is, not that they
  // are in the group (anyone who knows a chat's id can write its hash), so the bot checks each
  // person's membership with Telegram before adopting them (see bot/groupmembers.ts).

  /** Accounts with an imported membership of this chat that hasn't been adopted yet. */
  legacyMembers(chatId: number): string[] {
    return (
      this.deps.db.query("SELECT user_id FROM legacy_group_memberships WHERE legacy_group_id = ?").all(legacyHash(chatId)) as { user_id: string }[]
    ).map((r) => r.user_id);
  }

  /** Makes an imported membership real; call only once the account is known to be in the chat. */
  adoptLegacyMember(accountId: string, chatId: number) {
    this.deps.db.transaction(() => {
      this.join(accountId, chatId);
      this.dropLegacyMember(accountId, chatId);
    })();
  }

  /** Forgets an imported membership (the person isn't in the chat). */
  dropLegacyMember(accountId: string, chatId: number) {
    this.deps.db
      .query("DELETE FROM legacy_group_memberships WHERE user_id = ? AND legacy_group_id = ?")
      .run(accountId, legacyHash(chatId));
  }

  /** Members who have drunk within the estimate window, with their recent drinks (ascending). */
  memberHistories(chatId: number, windowMs = EBAC_WINDOW_MS): MemberHistory[] {
    return this.historiesOf(this.deps.crypto.groupKey(chatId), windowMs);
  }

  /** As memberHistories(), by group id. */
  historiesOf(groupId: string, windowMs = EBAC_WINDOW_MS): MemberHistory[] {
    return this.members(groupId, windowMs).filter((m) => m.drinks.length > 0);
  }

  /** Current status of every member who has drunk within the estimate window. */
  memberStatuses(chatId: number): GroupMemberStatus[] {
    return this.statusesOf(this.deps.crypto.groupKey(chatId));
  }

  /** As memberStatuses(), by group id. */
  statusesOf(groupId: string): GroupMemberStatus[] {
    const now = this.deps.now();
    const sumSince = (drinks: DrinkSample[], ms: number) =>
      drinks.filter((d) => d.createdAt > now - ms).reduce((s, d) => s + d.alcoholMg, 0) / 1000 / STANDARD_DRINK_GRAMS;

    return this.historiesOf(groupId).map((m) => {
      const ebac = estimateFor(m.body, m.drinks, now);
      return {
        userId: m.userId,
        name: m.name,
        permilles: ebac.permilles,
        standardDrinks: ebac.grams / STANDARD_DRINK_GRAMS,
        std12h: sumSince(m.drinks, 12 * HOUR_MS),
        std24h: sumSince(m.drinks, 24 * HOUR_MS),
      };
    });
  }
}
