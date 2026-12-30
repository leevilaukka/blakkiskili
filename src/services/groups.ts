import { randomBytes } from "node:crypto";
import type { DrinkSample, Gender } from "../lib/alcomath.ts";
import { estimateFor, type PersonBody } from "../lib/bac.ts";
import { legacyHash, type Crypto } from "../lib/ids.ts";
import { S } from "../strings.ts";
import { openBody } from "../db/body.ts";
import type { RecapDrink } from "../lib/recap.ts";
import { FIRST_YEAR, MIN_PEOPLE, groupYearBounds, type GroupYearDrink } from "../lib/groupyear.ts";
import { yearOf } from "../lib/yearreview.ts";
import { DAY_MS, HOUR_MS, STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import { EBAC_WINDOW_MS } from "./drinks.ts";
import { modelHistories } from "./bacmodel.ts";
import { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";
import type { ChartName } from "./accounts.ts";
import { validEvent } from "../lib/eventrecap.ts";
import type { AssignableRole, GroupEvent, GroupNote, GroupRole, ScreenPresence } from "../../shared/api.ts";
export type { AssignableRole, GroupRole };

export interface GroupMemberStatus {
  userId: string;
  name: string;
  permilles: number;
  standardDrinks: number; // unburned alcohol, in standard drinks
  std12h: number; // consumed in the last 12h, in standard drinks
  std24h: number;
}

export const MAX_WEB_GROUPS_PER_OWNER = 10;
/**
 * Everyone's line and number are worked out again on each change while anyone watches, and every page
 * that opens gets all of them (after that only what changed, src/server/livewire.ts): see
 * deploy/RUNBOOK.md, Capacity. Telegram and Discord groups have no limit here (the chat decides who
 * is in it); src/server/sse.ts slows the pushes of a very big group instead.
 */
export const MAX_WEB_GROUP_MEMBERS = 250;
/** What an admin can raise one group's limit to, for a big event (groups.member_limit). Load test before adding a bigger one. */
export const BIG_GROUP_LIMITS: readonly number[] = [500, 1000];
export const GROUP_NAME_MAX = 40;
export const INVITE_TTL_MS = 7 * DAY_MS;
/** How long a jam with an end may last: from half an hour (a bar stop) to a year (on an event's printed map). */
export const JAM_MIN_MS = 30 * 60 * 1000;
export const JAM_MAX_MS = 366 * DAY_MS;
export const MAX_JAMS_PER_GROUP = 20;
export const JAM_NAME_MAX = 40;
const JAM_REF_LENGTH = 16;
export const NOTE_MAX = 500;
const NOTE_LINES = 12;

export interface Jam {
  /** Public handle to end it by (a prefix of the code's hash; not enough to join with). */
  ref: string;
  groupId: string;
  code: string;
  /** What tells it from the group's other jams; only for those who may invite. */
  name: string | null;
  startedBy: string | null;
  startedAt: number;
  /** Null: until someone ends it. */
  expiresAt: number | null;
  /** How many have joined with it (who they were isn't kept). */
  joins: number;
}

/** What may be changed of a jam that is going; what is left out stays. Its code never changes: it may be on paper. */
export interface JamChanges {
  /** From now on, held as in startJam; null: until someone ends it. */
  durationMs?: number | null;
  name?: string | null;
  /** The member it belongs to from now on, and whose leaving ends it. */
  startedBy?: string;
}

export type JoinResult = { ok: true; groupId: string } | { ok: false; reason: "invalid" | "already_member" | "full" };

export type GroupKind = "telegram" | "web" | "discord";

/**
 * In a web group: the owner (everything, and the only one who appoints admins), an admin (renames,
 * removes members who aren't admins, makes members inviters and back, ends any jam, stops any
 * screen link), an inviter (may start jams and make screen links) or a member. Telegram and
 * Discord groups have only members.
 */
export const ASSIGNABLE_ROLES: readonly AssignableRole[] = ["admin", "inviter", "member"];
/** Owners and admins manage the group. */
export const canManage = (role: GroupRole | null) => role === "owner" || role === "admin";
/** Who may start a jam (pikakutsu) and see its link, and make screen links of a web group. */
export const canInvite = (role: GroupRole | null) => role === "owner" || role === "admin" || role === "inviter";
/** Screen links: in a web group those who may invite, in a Telegram or Discord group every member. */
export const canMakeScreens = (kind: GroupKind, role: GroupRole | null) => role !== null && (kind !== "web" || canInvite(role));

export interface GroupInfo {
  id: string;
  /** Null for Telegram groups from before names were introduced until the bot is used in the chat, and for Discord servers whose name the bot couldn't read. */
  name: string | null;
  kind: GroupKind;
  createdAt: number;
  memberCount: number;
  /** How many members fit; null for Telegram groups and Discord servers. */
  memberLimit: number | null;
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
  screen: ScreenPresence;
}

/**
 * "  Kaverit\n 2026 " → "Kaverit 2026"; null when empty or too long, or with `cut`, a long name cut
 * to GROUP_NAME_MAX (a Telegram chat's title may be 128 characters, a Discord server's name 100).
 */
export function cleanGroupName(raw: unknown, cut = false): string | null {
  if (typeof raw !== "string") return null;
  let name = raw.replace(/[\p{C}\s]+/gu, " ").trim();
  if (cut) name = [...name].slice(0, GROUP_NAME_MAX).join("").trim();
  return name.length >= 1 && [...name].length <= GROUP_NAME_MAX ? name : null;
}

/** A group's note: lines trimmed, no blank ones in a row; "" when there is nothing, null when it is too long. */
export function cleanNote(raw: string): string | null {
  const text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[^\P{C}\n\u200D]+/gu, " ") // control characters; the joiner stays, emoji need it
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return [...text].length <= NOTE_MAX && text.split("\n").length <= NOTE_LINES ? text : null;
}

/** When a jam lasting `durationMs` from `now` ends (null: until someone ends it). */
const jamEnd = (now: number, durationMs: number | null): number | null =>
  durationMs === null ? null : now + Math.min(JAM_MAX_MS, Math.max(JAM_MIN_MS, Math.round(durationMs)));

/** A jam's name, cut to JAM_NAME_MAX; null when there is none. */
export const cleanJamName = (raw: string): string | null => [...raw.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, JAM_NAME_MAX).join("").trim() || null;

/**
 * A Telegram or Discord group shows its members by the names their login there has (both columns
 * from the same place), never by another platform's: a login whose names aren't known yet has none
 * (null; groupMemberName gives the label). On Telegram a name the person typed will do instead. Web
 * groups use the account's. Needs `u` (users) and `m` (group_members) in
 * the query.
 */
export const GROUP_LOGINS = `JOIN groups gk ON gk.id = m.group_id
         LEFT JOIN identities il ON il.account_id = u.id AND il.platform = gk.kind AND il.name_enc IS NOT NULL`;
const groupName = (column: string) => `CASE WHEN il.id IS NOT NULL THEN il.${column} WHEN gk.kind = 'discord' OR (gk.kind = 'telegram' AND u.name_follows = 'discord') THEN NULL ELSE u.${column} END AS ${column}`;
export const GROUP_NAMES = `${groupName("name_enc")}, ${groupName("full_name_enc")}, gk.kind AS group_kind, il.id AS login_id, u.id AS account_id`;
/** The name columns of a GROUP_NAMES row. */
export interface GroupNameRow {
  name_enc: string | null;
  full_name_enc: string | null;
  group_kind: GroupKind;
  /** The login the names are of; null: they are the account's. */
  login_id: string | null;
  account_id: string;
}
/** The name of a GROUP_NAMES row: a neutral label when the login's own isn't known. */
export const groupMemberName = (crypto: Crypto, r: GroupNameRow) =>
  r.name_enc === null ? (r.group_kind === "telegram" ? S.site.telegram_user : S.site.discord_user) : r.login_id !== null ? crypto.open("identities.name_enc", r.login_id, r.name_enc) : crypto.open("users.name_enc", r.account_id, r.name_enc);
const groupMemberFullName = (crypto: Crypto, r: GroupNameRow) =>
  r.login_id !== null ? crypto.open("identities.full_name_enc", r.login_id, r.full_name_enc) : crypto.open("users.full_name_enc", r.account_id, r.full_name_enc);

export class Groups {
  constructor(
    private readonly deps: Deps,
    private readonly bus = new ChangeBus(),
    /** GROUP_EVENTS. Off, `extras` finds no event, so none shows anywhere; the stored ones wait. */
    readonly eventsOn = false,
  ) {}

  private ensureGroup(groupId: string) {
    this.deps.db
      .query("INSERT OR IGNORE INTO groups (id, created_at) VALUES (?, ?)")
      .run(groupId, this.deps.now());
  }

  private sealName(groupId: string, name: string) {
    return this.deps.crypto.seal("groups.name_enc", groupId, name);
  }

  // ---------- Telegram chats (the bot) ----------

  /** `title` is the chat's title; it becomes the group's name on the website. */
  join(userId: string, chatId: number, title?: string) {
    const groupId = this.deps.crypto.groupKey(chatId);
    this.ensureGroup(groupId);
    this.deps.db
      .query("INSERT OR IGNORE INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)")
      .run(userId, groupId, this.deps.now());
    this.setTitle(chatId, title);
    this.bus.emit({ accountId: userId, groupId });
  }

  /**
   * The chat's title now, as its group's name. Does nothing for chats no Kili user has joined, and
   * an empty title keeps the old name. Writes only when the name changed: every command calls this.
   */
  setTitle(chatId: number, title?: string) {
    const name = cleanGroupName(title, true);
    if (!name) return;
    const { db, crypto } = this.deps;
    const groupId = crypto.groupKey(chatId);
    const row = db.query("SELECT name_enc FROM groups WHERE id = ? AND kind = 'telegram'").get(groupId) as { name_enc: string | null } | null;
    if (!row || (crypto.open("groups.name_enc", groupId, row.name_enc) === name)) return;
    db.query("UPDATE groups SET name_enc = ? WHERE id = ?").run(this.sealName(groupId, name), groupId);
    this.bus.emit({ groupId });
  }

  /**
   * Keeps the chat id (encrypted) of a group the bot already knows, so the website can fetch the
   * group's photo for event screens. Does nothing for chats no Kili user has joined.
   */
  rememberChat(chatId: number) {
    const groupId = this.deps.crypto.groupKey(chatId);
    this.deps.db
      .query("UPDATE groups SET chat_enc = ? WHERE id = ? AND kind = 'telegram' AND chat_enc IS NULL")
      .run(this.deps.crypto.seal("groups.chat_enc", groupId, String(chatId)), groupId);
  }

  /** The Telegram chat id of a group, when recorded (see rememberChat): for its photo and admins, and the yearly post. */
  telegramChatId(groupId: string): number | null {
    const row = this.deps.db.query("SELECT chat_enc FROM groups WHERE id = ? AND kind = 'telegram'").get(groupId) as { chat_enc: string | null } | null;
    if (!row?.chat_enc) return null;
    const id = Number(this.deps.crypto.open("groups.chat_enc", groupId, row.chat_enc));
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
      .run(userId, this.legacyKey(chatId));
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

  private info(row: { id: string; name_enc: string | null; kind: GroupKind; created_at: number; members: number; member_limit: number | null }): GroupInfo {
    return {
      id: row.id,
      name: this.deps.crypto.open("groups.name_enc", row.id, row.name_enc),
      kind: row.kind,
      createdAt: row.created_at,
      memberCount: row.members,
      memberLimit: row.kind === "web" ? (row.member_limit ?? MAX_WEB_GROUP_MEMBERS) : null,
    };
  }

  get(groupId: string): GroupInfo | null {
    const row = this.deps.db
      .query(
        `SELECT g.id, g.name_enc, g.kind, g.created_at, g.member_limit, (SELECT count(*) FROM group_members WHERE group_id = g.id) AS members
         FROM groups g WHERE g.id = ?`,
      )
      .get(groupId) as Parameters<Groups["info"]>[0] | null;
    return row ? this.info(row) : null;
  }

  /** The account's groups, newest membership first, with whether they hide on shared screens and their place in the account's own order. */
  listFor(accountId: string): (GroupInfo & { screen: ScreenPresence; position: number | null })[] {
    const rows = this.deps.db
      .query(
        `SELECT g.id, g.name_enc, g.kind, g.created_at, g.member_limit, m.on_screen, m.position,
                (SELECT count(*) FROM group_members WHERE group_id = g.id) AS members
         FROM group_members m JOIN groups g ON g.id = m.group_id
         WHERE m.user_id = ? ORDER BY m.joined_at DESC, g.id`,
      )
      .all(accountId) as (Parameters<Groups["info"]>[0] & { on_screen: ScreenPresence; position: number | null })[];
    return rows.map((r) => ({ ...this.info(r), screen: r.on_screen, position: r.position }));
  }

  /** The account's own order of its groups. One it isn't in is passed over; one left out has no place, so it is listed first. */
  setOrder(accountId: string, groupIds: readonly string[]) {
    const place = this.deps.db.query("UPDATE group_members SET position = ? WHERE user_id = ? AND group_id = ?");
    this.deps.db.transaction(() => {
      this.deps.db.query("UPDATE group_members SET position = NULL WHERE user_id = ?").run(accountId);
      groupIds.forEach((id, i) => place.run(i, accountId, id));
    })();
  }

  groupIdsOf(accountId: string): string[] {
    return (this.deps.db.query("SELECT group_id FROM group_members WHERE user_id = ?").all(accountId) as { group_id: string }[]).map((r) => r.group_id);
  }

  /**
   * Who may do everything in a web group (see GroupRole): its creator while they are in it, else
   * the earliest admin, else the earliest member. Telegram and Discord groups have no owner.
   */
  ownerOf(groupId: string): string | null {
    const row = this.deps.db
      .query(
        `SELECT g.kind,
                (SELECT user_id FROM group_members WHERE group_id = g.id AND user_id = g.owner_id) AS owner,
                (SELECT user_id FROM group_members WHERE group_id = g.id ORDER BY role = 'admin' DESC, joined_at, rowid LIMIT 1) AS successor
         FROM groups g WHERE g.id = ?`,
      )
      .get(groupId) as { kind: GroupKind; owner: string | null; successor: string | null } | null;
    if (!row || row.kind !== "web") return null;
    return row.owner ?? row.successor;
  }

  /** The member's role in the group; null when they aren't in it. */
  roleOf(groupId: string, accountId: string): GroupRole | null {
    const row = this.deps.db.query("SELECT role FROM group_members WHERE group_id = ? AND user_id = ?").get(groupId, accountId) as { role: AssignableRole } | null;
    if (!row) return null;
    return this.ownerOf(groupId) === accountId ? "owner" : row.role;
  }

  /** Every member's role and how they appear on the group's screens, by account. */
  placesOf(groupId: string): Map<string, { role: GroupRole; screen: ScreenPresence }> {
    const rows = this.deps.db.query("SELECT user_id, role, on_screen FROM group_members WHERE group_id = ?").all(groupId) as { user_id: string; role: AssignableRole; on_screen: ScreenPresence }[];
    const owner = this.ownerOf(groupId);
    return new Map(rows.map((r) => [r.user_id, { role: r.user_id === owner ? "owner" : r.role, screen: r.on_screen }]));
  }

  /**
   * Gives a member of a web group a role. False when nothing changed. Someone who may no longer
   * invite loses the jam they started and their screen links: the links are credentials they hold.
   */
  setRole(groupId: string, accountId: string, role: AssignableRole): boolean {
    const changed = this.deps.db.transaction(() => {
      const ok =
        this.deps.db
          .query(
            `UPDATE group_members SET role = ?1 WHERE group_id = ?2 AND user_id = ?3 AND role != ?1
               AND EXISTS (SELECT 1 FROM groups WHERE id = ?2 AND kind = 'web')`,
          )
          .run(role, groupId, accountId).changes > 0;
      if (ok && !canInvite(role)) {
        this.endJamsOf(accountId, groupId);
        this.revokeScreensOf(accountId, groupId);
      }
      return ok;
    })();
    if (changed) this.bus.emit({ accountId, groupId });
    return changed;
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
        .run(id, now, this.sealName(id, clean), ownerId);
      this.deps.db.query("INSERT INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)").run(ownerId, id, now);
    })();
    this.bus.emit({ accountId: ownerId, groupId: id });
    return this.get(id)!;
  }

  rename(groupId: string, name: string): boolean {
    const clean = cleanGroupName(name);
    if (!clean) return false;
    const changed = this.deps.db.query("UPDATE groups SET name_enc = ? WHERE id = ? AND kind = 'web'").run(this.sealName(groupId, clean), groupId).changes > 0;
    if (changed) this.bus.emit({ groupId });
    return changed;
  }

  /** A web group's note and event; both null for the other kinds, which nobody manages. */
  extras(groupId: string): { note: GroupNote | null; event: GroupEvent | null } {
    const r = this.deps.db.query("SELECT note_enc, note_on_screen, event_from, event_to, event_on_invites FROM groups WHERE id = ? AND kind = 'web'").get(groupId) as
      | { note_enc: string | null; note_on_screen: number; event_from: number | null; event_to: number | null; event_on_invites: number }
      | null;
    return {
      note: r?.note_enc ? { text: this.deps.crypto.open("groups.note_enc", groupId, r.note_enc), onScreen: r.note_on_screen === 1 } : null,
      event: this.eventsOn && r && r.event_from !== null && r.event_to !== null ? { from: r.event_from, to: r.event_to, onInvites: r.event_on_invites === 1 } : null,
    };
  }

  /** Pins a note on a web group's page; an empty one takes it off. False when it is too long. Who wrote it isn't kept. */
  setNote(groupId: string, { text, onScreen }: GroupNote): boolean {
    const clean = cleanNote(text);
    if (clean === null) return false;
    this.deps.db
      .query("UPDATE groups SET note_enc = ?, note_on_screen = ? WHERE id = ? AND kind = 'web'")
      .run(this.deps.crypto.seal("groups.note_enc", groupId, clean || null), clean && onScreen ? 1 : 0, groupId);
    this.bus.emit({ groupId });
    return true;
  }

  /** Sets a web group's event, replacing the one before; null removes it. False when the times won't do (validEvent) or events are off. */
  setEvent(groupId: string, event: GroupEvent | null): boolean {
    if (!this.eventsOn) return false;
    if (event && !validEvent(event, this.deps.now(), this.extras(groupId).event)) return false;
    this.deps.db
      .query("UPDATE groups SET event_from = ?, event_to = ?, event_on_invites = ? WHERE id = ? AND kind = 'web'")
      .run(event?.from ?? null, event?.to ?? null, event?.onInvites ? 1 : 0, groupId);
    this.bus.emit({ groupId });
    return true;
  }

  /** Takes the account out of the group (leaving or removed). An emptied web group is deleted with its links. */
  leaveGroup(accountId: string, groupId: string): boolean {
    const left = this.deps.db.query("DELETE FROM group_members WHERE user_id = ? AND group_id = ?").run(accountId, groupId).changes > 0;
    if (!left) return false;
    this.revokeScreensOf(accountId, groupId);
    this.endJamsOf(accountId, groupId);
    this.deps.db.query("DELETE FROM group_invites WHERE group_id = ? AND created_by = ?").run(groupId, accountId);
    // An owner who leaves (or is removed) is no longer the owner, not even after joining again.
    this.deps.db.query("UPDATE groups SET owner_id = NULL WHERE id = ? AND owner_id = ?").run(groupId, accountId);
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

  setScreen(accountId: string, groupId: string, screen: ScreenPresence): boolean {
    const changed = this.deps.db
      .query("UPDATE group_members SET on_screen = ? WHERE user_id = ? AND group_id = ?")
      .run(screen, accountId, groupId).changes > 0;
    if (changed) this.bus.emit({ accountId, groupId });
    return changed;
  }

  /**
   * How one member shows to others, or null when they aren't in the group. For what only names them
   * (a pikakutsu's page, which anyone may open): `members` reads and decrypts the whole group.
   */
  memberLabel(groupId: string, accountId: string): Pick<Member, "name" | "fullName" | "chartName" | "screen"> | null {
    const { db, crypto } = this.deps;
    const r = db
      .query(
        `SELECT ${GROUP_NAMES}, u.chart_name, m.on_screen
         FROM group_members m
         JOIN users u ON u.id = m.user_id
         ${GROUP_LOGINS}
         WHERE m.group_id = ? AND m.user_id = ?`,
      )
      .get(groupId, accountId) as (GroupNameRow & { chart_name: ChartName; on_screen: ScreenPresence }) | null;
    return r && { name: groupMemberName(crypto, r), fullName: groupMemberFullName(crypto, r), chartName: r.chart_name, screen: r.on_screen };
  }

  /** Every member of the group with the drinks they logged within `windowMs`. */
  members(groupId: string, windowMs = EBAC_WINDOW_MS): Member[] {
    const { db, crypto } = this.deps;
    const rows = db
      .query(
        `SELECT u.id, ${GROUP_NAMES}, u.chart_name, u.body_enc, m.joined_at, m.on_screen
         FROM group_members m
         JOIN users u ON u.id = m.user_id
         ${GROUP_LOGINS}
         WHERE m.group_id = ?
         ORDER BY u.id`,
      )
      .all(groupId) as (GroupNameRow & { id: string; chart_name: ChartName; body_enc: string; joined_at: number; on_screen: ScreenPresence })[];
    const byUser = new Map(
      rows.map((r): [string, Member] => [
        r.id,
        {
          userId: r.id,
          name: groupMemberName(crypto, r),
          fullName: groupMemberFullName(crypto, r),
          chartName: r.chart_name,
          body: openBody(crypto, "users.body_enc", r.id, r.body_enc),
          drinks: [],
          joinedAt: r.joined_at,
          screen: r.on_screen,
        },
      ]),
    );
    // Asked apart: joined to the members, every drink brought its member's encrypted fields along, and
    // reading those again and again was half the time a big group took. CROSS JOIN: SQLite then goes
    // member by member, never through everyone's latest drinks.
    const drinks = db
      .query(
        `SELECT d.user_id, d.alcohol_mg, d.created_at
         FROM group_members m CROSS JOIN drinks d
         WHERE m.group_id = ? AND d.user_id = m.user_id AND d.created_at > ?
         ORDER BY d.user_id, d.created_at, d.id`,
      )
      .values(groupId, this.deps.now() - windowMs) as [string, number, number][];
    for (const [userId, alcoholMg, createdAt] of drinks) byUser.get(userId)?.drinks.push({ alcoholMg, createdAt });
    // Own models, for those who have one (each moment of the history uses what was in force then).
    for (const [userId, history] of modelHistories(this.deps, [...byUser.keys()])) {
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
    return count.n < this.memberLimit(groupId);
  }

  /** How many members the web group takes. */
  memberLimit(groupId: string): number {
    const row = this.deps.db.query("SELECT member_limit FROM groups WHERE id = ?").get(groupId) as { member_limit: number | null } | null;
    return row?.member_limit ?? MAX_WEB_GROUP_MEMBERS;
  }

  /**
   * An admin's decision on how many members the web group takes; null: the ordinary limit again.
   * Nobody is removed by a lower one: the group only takes no more. False when it already was so,
   * or there is no such web group.
   */
  setMemberLimit(groupId: string, limit: number | null): boolean {
    const changed = this.deps.db.query("UPDATE groups SET member_limit = ?1 WHERE id = ?2 AND kind = 'web' AND member_limit IS NOT ?1").run(limit, groupId).changes > 0;
    if (changed) this.bus.emit({ groupId });
    return changed;
  }

  /** The groups whose limit an admin has raised, the biggest first. */
  bigGroups(): GroupInfo[] {
    const rows = this.deps.db
      .query(
        `SELECT g.id, g.name_enc, g.kind, g.created_at, g.member_limit, (SELECT count(*) FROM group_members WHERE group_id = g.id) AS members
         FROM groups g WHERE g.kind = 'web' AND g.member_limit IS NOT NULL ORDER BY members DESC, g.id`,
      )
      .all() as Parameters<Groups["info"]>[0][];
    return rows.map((r) => this.info(r));
  }

  private addMember(accountId: string, groupId: string): JoinResult {
    if (this.isMemberOf(accountId, groupId)) return { ok: false, reason: "already_member" };
    if (!this.hasRoom(groupId)) return { ok: false, reason: "full" };
    this.deps.db.query("INSERT INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)").run(accountId, groupId, this.deps.now());
    this.bus.emit({ accountId, groupId });
    return { ok: true, groupId };
  }

  // ---------- Discord servers (the Discord bot) ----------

  /**
   * A server's group id: like a Telegram chat's, an HMAC of its id. The group exists once someone
   * has said /moro on the server.
   */
  discordGroupId(guildId: string): string {
    return this.deps.crypto.guildKey(guildId);
  }

  /**
   * /moro on a server: makes the server's group on first use and joins it, as join() does for a
   * Telegram chat. `name` is the server's (null: couldn't be read, the stored one stays). False when
   * the account already was a member.
   */
  joinDiscord(accountId: string, guildId: string, name: string | null): boolean {
    const groupId = this.discordGroupId(guildId);
    const now = this.deps.now();
    const joined = this.deps.db.transaction(() => {
      this.deps.db
        .query("INSERT OR IGNORE INTO groups (id, created_at, kind, guild_enc) VALUES (?, ?, 'discord', ?)")
        .run(groupId, now, this.deps.crypto.seal("groups.guild_enc", groupId, guildId));
      const clean = cleanGroupName(name, true);
      if (clean) this.deps.db.query("UPDATE groups SET name_enc = ? WHERE id = ? AND kind = 'discord'").run(this.sealName(groupId, clean), groupId);
      return this.deps.db.query("INSERT OR IGNORE INTO group_members (user_id, group_id, joined_at) VALUES (?, ?, ?)").run(accountId, groupId, now).changes > 0;
    })();
    this.bus.emit({ accountId, groupId });
    return joined;
  }

  /** The Discord server id of a server's group; only for fetching its icon. */
  discordGuildId(groupId: string): string | null {
    const row = this.deps.db.query("SELECT guild_enc FROM groups WHERE id = ? AND kind = 'discord'").get(groupId) as { guild_enc: string | null } | null;
    return row ? this.deps.crypto.open("groups.guild_enc", groupId, row.guild_enc) : null;
  }

  /** The group's members' accounts. */
  memberIds(groupId: string): string[] {
    return (this.deps.db.query("SELECT user_id FROM group_members WHERE group_id = ?").all(groupId) as { user_id: string }[]).map((r) => r.user_id);
  }

  // ---------- jams (web groups) ----------

  /**
   * Starts a jam of the group, lasting `durationMs` (held to JAM_MIN_MS…JAM_MAX_MS), or until it is
   * ended when that is null. "limit" when the group has MAX_JAMS_PER_GROUP going.
   */
  startJam(groupId: string, startedBy: string, durationMs: number | null, name: string | null = null): Jam | "limit" {
    return this.deps.db.transaction(() => {
      if (this.jams(groupId).length >= MAX_JAMS_PER_GROUP) return "limit" as const;
      const now = this.deps.now();
      const code = randomBytes(16).toString("base64url");
      const hash = this.deps.crypto.webTokenKey(code);
      const expiresAt = jamEnd(now, durationMs);
      this.deps.db
        .query("INSERT INTO group_jams (code_hash, group_id, code_enc, name_enc, started_by, started_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(hash, groupId, this.deps.crypto.seal("group_jams.code_enc", hash, code), this.deps.crypto.seal("group_jams.name_enc", hash, name), startedBy, now, expiresAt);
      return { ref: hash.slice(0, JAM_REF_LENGTH), groupId, code, name, startedBy, startedAt: now, expiresAt, joins: 0 };
    })();
  }

  /** The group's jams that are going, the newest first. */
  jams(groupId: string): Jam[] {
    const rows = this.deps.db
      .query(
        `SELECT code_hash, code_enc, name_enc, started_by, started_at, expires_at, joins FROM group_jams
         WHERE group_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY started_at DESC, rowid DESC`,
      )
      .all(groupId, this.deps.now()) as { code_hash: string; code_enc: string; name_enc: string | null; started_by: string | null; started_at: number; expires_at: number | null; joins: number }[];
    return rows.map((r) => ({
      ref: r.code_hash.slice(0, JAM_REF_LENGTH),
      groupId,
      code: this.deps.crypto.open("group_jams.code_enc", r.code_hash, r.code_enc),
      name: this.deps.crypto.open("group_jams.name_enc", r.code_hash, r.name_enc),
      startedBy: r.started_by,
      startedAt: r.started_at,
      expiresAt: r.expires_at,
      joins: r.joins,
    }));
  }

  /** The jam a link's code belongs to, while it lasts (nothing needs decrypting). */
  jamByCode(code: string): Pick<Jam, "groupId" | "startedBy" | "startedAt" | "expiresAt"> | null {
    const row = this.deps.db
      .query("SELECT group_id, started_by, started_at, expires_at FROM group_jams WHERE code_hash = ? AND (expires_at IS NULL OR expires_at > ?)")
      .get(this.deps.crypto.webTokenKey(code), this.deps.now()) as { group_id: string; started_by: string | null; started_at: number; expires_at: number | null } | null;
    return row ? { groupId: row.group_id, startedBy: row.started_by, startedAt: row.started_at, expiresAt: row.expires_at } : null;
  }

  /** Changes one jam of the group that is going, by its ref. False when there is none. */
  updateJam(groupId: string, ref: string, { durationMs, name, startedBy }: JamChanges): boolean {
    const hash = this.jamHash(groupId, ref);
    if (!hash) return false;
    this.deps.db.transaction(() => {
      const { db, crypto } = this.deps;
      if (durationMs !== undefined) db.query("UPDATE group_jams SET expires_at = ? WHERE code_hash = ?").run(jamEnd(this.deps.now(), durationMs), hash);
      if (name !== undefined) db.query("UPDATE group_jams SET name_enc = ? WHERE code_hash = ?").run(crypto.seal("group_jams.name_enc", hash, name), hash);
      if (startedBy !== undefined) db.query("UPDATE group_jams SET started_by = ? WHERE code_hash = ?").run(startedBy, hash);
    })();
    return true;
  }

  /** What names a jam that is going in the database (a screen link keeps it), by its ref. */
  jamHash(groupId: string, ref: string): string | null {
    const row = this.deps.db
      .query(`SELECT code_hash FROM group_jams WHERE group_id = ? AND substr(code_hash, 1, ${JAM_REF_LENGTH}) = ? AND (expires_at IS NULL OR expires_at > ?)`)
      .get(groupId, ref, this.deps.now()) as { code_hash: string } | null;
    return row?.code_hash ?? null;
  }

  /** The code of a jam by its hash, while it lasts: for the event screen that shows it. */
  jamCode(hash: string): string | null {
    const row = this.deps.db
      .query("SELECT code_enc FROM group_jams WHERE code_hash = ? AND (expires_at IS NULL OR expires_at > ?)")
      .get(hash, this.deps.now()) as { code_enc: string } | null;
    return row ? this.deps.crypto.open("group_jams.code_enc", hash, row.code_enc) : null;
  }

  /** Ends one jam of the group by its ref. */
  endJam(groupId: string, ref: string): boolean {
    return this.deps.db.query(`DELETE FROM group_jams WHERE group_id = ? AND substr(code_hash, 1, ${JAM_REF_LENGTH}) = ?`).run(groupId, ref).changes > 0;
  }

  /** Joins through a jam link. */
  joinJam(code: string, accountId: string): JoinResult {
    const jam = this.jamByCode(code);
    if (!jam) return { ok: false, reason: "invalid" };
    const joined = this.addMember(accountId, jam.groupId);
    if (joined.ok) this.deps.db.query("UPDATE group_jams SET joins = joins + 1 WHERE code_hash = ?").run(this.deps.crypto.webTokenKey(code));
    return joined;
  }

  /** A member leaving ends the jams they started: a jam's link is a credential they hold, like a screen link. */
  private endJamsOf(accountId: string, groupId: string) {
    this.deps.db.query("DELETE FROM group_jams WHERE group_id = ? AND started_by = ?").run(groupId, accountId);
  }

  /** Deletes expired invites and web groups nobody belongs to any more. */
  prune(): number {
    const now = this.deps.now();
    const a =
      this.deps.db.query("DELETE FROM group_invites WHERE expires_at <= ?").run(now).changes +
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

  private legacyKey(chatId: number): string {
    return this.deps.crypto.legacyGroupKey(legacyHash(chatId));
  }

  /** Accounts with an imported membership of this chat that hasn't been adopted yet. */
  legacyMembers(chatId: number): string[] {
    return (
      this.deps.db.query("SELECT user_id FROM legacy_group_memberships WHERE legacy_group_id = ?").all(this.legacyKey(chatId)) as { user_id: string }[]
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
      .run(accountId, this.legacyKey(chatId));
  }

  /** Members who have drunk within the estimate window, with their recent drinks (ascending). */
  memberHistories(chatId: number, windowMs = EBAC_WINDOW_MS): MemberHistory[] {
    return this.historiesOf(this.deps.crypto.groupKey(chatId), windowMs);
  }

  /** As memberHistories(), by group id. */
  historiesOf(groupId: string, windowMs = EBAC_WINDOW_MS): MemberHistory[] {
    return this.members(groupId, windowMs).filter((m) => m.drinks.length > 0);
  }

  /** The members' drinks in (from, to], oldest first (/yhteenveto). */
  drinksBetween(groupId: string, from: number, to: number): RecapDrink[] {
    const rows = this.deps.db
      .query(
        `SELECT d.user_id, d.description, d.alcohol_mg, d.created_at
         FROM group_members m JOIN drinks d ON d.user_id = m.user_id
         WHERE m.group_id = ? AND d.created_at > ? AND d.created_at <= ?
         ORDER BY d.created_at, d.id`,
      )
      .all(groupId, from, to) as { user_id: string; description: string; alcohol_mg: number; created_at: number }[];
    return rows.map((r) => ({ userId: r.user_id, description: r.description, alcoholMg: r.alcohol_mg, createdAt: r.created_at }));
  }

  /**
   * The present members' drinks in [from, to), also from before they joined (the group's year review
   * and its event). `onScreen`: without the members who chose not to appear on screens at all.
   */
  yearDrinks(groupId: string, from: number, to: number, { onScreen = false } = {}): GroupYearDrink[] {
    return this.deps.db
      .query(
        `SELECT d.user_id AS userId, d.description, d.alcohol_mg AS alcoholMg, d.created_at AS createdAt, d.product_id AS productId
         FROM group_members m JOIN drinks d ON d.user_id = m.user_id
         WHERE m.group_id = ? AND d.created_at >= ? AND d.created_at < ?${onScreen ? " AND m.on_screen != 'absent'" : ""}`,
      )
      .all(groupId, from, to) as GroupYearDrink[];
  }

  /** How many of the present members drank in [from, to), and how much. */
  totalsBetween(groupId: string, from: number, to: number): { people: number; standardDrinks: number } {
    const r = this.deps.db
      .query(
        `SELECT COUNT(DISTINCT d.user_id) AS people, COALESCE(SUM(d.alcohol_mg), 0) AS mg
         FROM group_members m JOIN drinks d ON d.user_id = m.user_id
         WHERE m.group_id = ? AND d.created_at >= ? AND d.created_at < ?`,
      )
      .get(groupId, from, to) as { people: number; mg: number };
    return { people: r.people, standardDrinks: r.mg / 1000 / STANDARD_DRINK_GRAMS };
  }

  /** The years, newest first, in which enough of the present members drank for a review (groupyear.ts). */
  reviewYears(groupId: string, now: number): number[] {
    const { first } = this.deps.db
      .query("SELECT MIN(d.created_at) AS first FROM group_members m JOIN drinks d ON d.user_id = m.user_id WHERE m.group_id = ?")
      .get(groupId) as { first: number | null };
    if (first === null) return [];
    const years: number[] = [];
    // from the year before: the small hours of 1 January are the old year's
    for (let year = yearOf(now); year >= Math.max(FIRST_YEAR, yearOf(first) - 1); year--) {
      const { from, to } = groupYearBounds(year);
      if (this.totalsBetween(groupId, from, to).people >= MIN_PEOPLE) years.push(year);
    }
    return years;
  }

  /** The Telegram groups to tell that their review of `year` is ready: it exists, they haven't been told and haven't turned it off. */
  yearPostsDue(year: number): { groupId: string; chatId: number }[] {
    const rows = this.deps.db
      .query("SELECT id FROM groups WHERE kind = 'telegram' AND chat_enc IS NOT NULL AND posts_off = 0 AND year_post < ? ORDER BY created_at, id")
      .all(year) as { id: string }[];
    const { from, to } = groupYearBounds(year);
    return rows.flatMap(({ id }) => {
      if (this.totalsBetween(id, from, to).people < MIN_PEOPLE) return [];
      const chatId = this.telegramChatId(id);
      return chatId === null ? [] : [{ groupId: id, chatId }];
    });
  }

  /** Records that the group has been told of `year`'s review; returns the year recorded before. */
  markYearPost(groupId: string, year: number): number {
    const before = this.deps.db.query("SELECT year_post AS y FROM groups WHERE id = ?").get(groupId) as { y: number } | null;
    this.deps.db.query("UPDATE groups SET year_post = ? WHERE id = ?").run(year, groupId);
    return before?.y ?? 0;
  }

  /** Whether the bot may send the group its yearly post. */
  setPosts(groupId: string, on: boolean) {
    this.deps.db.query("UPDATE groups SET posts_off = ? WHERE id = ?").run(on ? 0 : 1, groupId);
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
