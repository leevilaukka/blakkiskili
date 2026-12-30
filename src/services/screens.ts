// Read-only links for event screens (a TV or projector): they show one group's, or one person's,
// live chart to anyone who has the link, without signing in. The link is the credential, so it
// is long and random, only its hash is stored, it expires, and it can be revoked at any time
// (which deletes it, ending open screens within a second).

import { randomBytes } from "node:crypto";
import type { ScreenLook, ScreenRemote } from "../../shared/api.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../lib/units.ts";
import { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";

export const SCREEN_DEFAULT_TTL_MS = 24 * HOUR_MS;
export const SCREEN_MAX_TTL_MS = 7 * DAY_MS;
export const MAX_SCREENS_PER_TARGET = 5;
/**
 * A link made by casting (Google Cast) ends with the cast: the TV ends it when it closes, and one no
 * TV has followed for this long is ended here (the TV lost its power, or none was ever picked).
 */
export const CAST_IDLE_MS = 15 * MINUTE_MS;
/**
 * A Discord Activity's screen token lasts this long; the Activity asks for a new one (checking
 * again that the person is in it) before then. Short, since Discord doesn't tell us when someone
 * leaves the Activity or the voice channel.
 */
export const ACTIVITY_SCREEN_TTL_MS = HOUR_MS;
/** Live Activity tokens of one group (one per person per Activity instance). */
export const MAX_ACTIVITY_SCREENS_PER_GROUP = 100;

export type ScreenTarget = { groupId: string } | { accountId: string };

export interface ScreenAccess {
  /** Hash of the token: names the screen's live channel and its cookie lookups. */
  hash: string;
  /** The link's ScreenLink.ref; null for an Activity's token, which isn't a link anyone manages. */
  ref: string | null;
  groupId: string | null;
  accountId: string | null;
  expiresAt: number;
  /** The group's pikakutsu whose QR code it shows (Groups.jamCode), when its maker chose one that hasn't ended. */
  jamHash: string | null;
  /** What was picked for it on the group's page. */
  remote: ScreenRemote;
}

export interface ScreenLink {
  /** Public handle to revoke it by (a prefix of the hash; not enough to use the link). */
  ref: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  /** The pikakutsu chosen for it, which may have ended since. */
  jamHash: string | null;
  /** Made by casting: it ends with the cast. */
  cast: boolean;
  remote: ScreenRemote;
}

const REF_LENGTH = 16;

const remoteOf = (json: string | null): ScreenRemote => (json ? (JSON.parse(json) as ScreenRemote) : {});

export class Screens {
  constructor(
    private readonly deps: Deps,
    private readonly bus = new ChangeBus(),
  ) {}

  /**
   * A new link for the target, or "limit" when it already has the maximum number of live ones.
   * `cast`: made to be cast to a TV, never shown to the person, and gone with the cast (CAST_IDLE_MS).
   * `jamHash`: the group's pikakutsu to show on it (Groups.jamHash), which lets anyone who sees the screen join.
   */
  create(target: ScreenTarget, createdBy: string, ttlMs = SCREEN_DEFAULT_TTL_MS, { cast = false, jamHash = null as string | null } = {}): { token: string; expiresAt: number } | "limit" {
    const now = this.deps.now();
    const [column, id] = "groupId" in target ? ["group_id", target.groupId] : ["account_id", target.accountId];
    const live = this.deps.db.query(`SELECT count(*) AS n FROM screen_tokens WHERE ${column} = ? AND expires_at > ?`).get(id, now) as { n: number };
    if (live.n >= MAX_SCREENS_PER_TARGET) return "limit";
    const ttl = Math.min(Math.max(ttlMs, HOUR_MS), SCREEN_MAX_TTL_MS);
    const token = randomBytes(24).toString("base64url");
    const expiresAt = now + ttl;
    this.deps.db
      .query(`INSERT INTO screen_tokens (token_hash, ${column}, created_by, created_at, expires_at, cast_seen_at, jam_hash) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(this.deps.crypto.webTokenKey(token), id, createdBy, now, expiresAt, cast ? now : null, jamHash);
    return { token, expiresAt };
  }

  /** What a token gives access to, or null when it is unknown, expired or revoked. */
  authenticate(token: string): ScreenAccess | null {
    return this.byHash(this.deps.crypto.webTokenKey(token));
  }

  byHash(hash: string): ScreenAccess | null {
    const now = this.deps.now();
    const row = this.deps.db
      .query("SELECT group_id, account_id, expires_at, jam_hash, remote FROM screen_tokens WHERE token_hash = ? AND expires_at > ?")
      .get(hash, now) as { group_id: string | null; account_id: string | null; expires_at: number; jam_hash: string | null; remote: string | null } | null;
    if (row) return { hash, ref: hash.slice(0, REF_LENGTH), groupId: row.group_id, accountId: row.account_id, expiresAt: row.expires_at, jamHash: row.jam_hash, remote: remoteOf(row.remote) };
    const activity = this.deps.db.query("SELECT group_id, expires_at FROM activity_screens WHERE token_hash = ? AND expires_at > ?").get(hash, now) as {
      group_id: string;
      expires_at: number;
    } | null;
    return activity ? { hash, ref: null, groupId: activity.group_id, accountId: null, expiresAt: activity.expires_at, jamHash: null, remote: {} } : null;
  }

  /**
   * The person an Activity token was made for (their login's identity key) and the group it shows,
   * or null for anything else: a screen link says nothing about who is holding it.
   */
  activityViewer(token: string): { hash: string; groupId: string; identityId: string } | null {
    const hash = this.deps.crypto.webTokenKey(token);
    const row = this.deps.db
      .query("SELECT group_id, identity FROM activity_screens WHERE token_hash = ? AND expires_at > ?")
      .get(hash, this.deps.now()) as { group_id: string; identity: string | null } | null;
    return row?.identity ? { hash, groupId: row.group_id, identityId: row.identity } : null;
  }

  /**
   * A screen token of the group for one person in one Discord Activity instance (src/server/api/discord.ts
   * has checked that they are in it and that its server is linked to the group). It replaces the
   * person's previous one in that instance, whose screen stops. "limit" when the group already has
   * MAX_ACTIVITY_SCREENS_PER_GROUP live ones.
   */
  createActivity(groupId: string, instanceId: string, userId: string): { token: string; expiresAt: number } | "limit" {
    const now = this.deps.now();
    const holder = this.deps.crypto.activityKey(instanceId, userId);
    const previous = this.deps.db.query("DELETE FROM activity_screens WHERE holder = ? RETURNING token_hash").all(holder) as { token_hash: string }[];
    for (const r of previous) this.bus.emit({ screenHash: r.token_hash });
    const live = this.deps.db.query("SELECT count(*) AS n FROM activity_screens WHERE group_id = ? AND expires_at > ?").get(groupId, now) as { n: number };
    if (live.n >= MAX_ACTIVITY_SCREENS_PER_GROUP) return "limit";
    const token = randomBytes(24).toString("base64url");
    const expiresAt = now + ACTIVITY_SCREEN_TTL_MS;
    this.deps.db
      .query("INSERT INTO activity_screens (token_hash, group_id, holder, identity, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(this.deps.crypto.webTokenKey(token), groupId, holder, this.deps.crypto.identityKey("discord", userId), now, expiresAt);
    return { token, expiresAt };
  }

  /** The hashes of the live links of a group or account (to wake their screens up). */
  hashesFor(target: ScreenTarget): string[] {
    const [column, id] = "groupId" in target ? ["group_id", target.groupId] : ["account_id", target.accountId];
    return (
      this.deps.db.query(`SELECT token_hash FROM screen_tokens WHERE ${column} = ? AND expires_at > ?`).all(id, this.deps.now()) as { token_hash: string }[]
    ).map((r) => r.token_hash);
  }

  list(target: ScreenTarget): ScreenLink[] {
    const [column, id] = "groupId" in target ? ["group_id", target.groupId] : ["account_id", target.accountId];
    return (
      this.deps.db
        .query(`SELECT token_hash, created_by, created_at, expires_at, jam_hash, cast_seen_at, remote FROM screen_tokens WHERE ${column} = ? AND expires_at > ? ORDER BY created_at, rowid`)
        .all(id, this.deps.now()) as { token_hash: string; created_by: string; created_at: number; expires_at: number; jam_hash: string | null; cast_seen_at: number | null; remote: string | null }[]
    ).map((r) => ({ ref: r.token_hash.slice(0, REF_LENGTH), createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, jamHash: r.jam_hash, cast: r.cast_seen_at !== null, remote: remoteOf(r.remote) }));
  }

  /** Changes whose QR code a group's screen shows: a pikakutsu's (Groups.jamHash), or with null the group's page. */
  setJam(groupId: string, ref: string, jamHash: string | null): boolean {
    return this.deps.db.query(`UPDATE screen_tokens SET jam_hash = ? WHERE group_id = ? AND substr(token_hash, 1, ${REF_LENGTH}) = ?`).run(jamHash, groupId, ref).changes > 0;
  }

  /** Picks how a group's open screen looks; its screens hear of it at once. What `look` leaves out stays. */
  setLook(groupId: string, ref: string, look: Partial<ScreenLook>): boolean {
    const row = this.deps.db.query(`SELECT token_hash, remote FROM screen_tokens WHERE group_id = ? AND substr(token_hash, 1, ${REF_LENGTH}) = ? AND expires_at > ?`).get(groupId, ref, this.deps.now()) as {
      token_hash: string;
      remote: string | null;
    } | null;
    if (!row) return false;
    const remote = remoteOf(row.remote);
    // always later than the picks before it, also within a millisecond or after the clock was set back
    const at = Math.max(this.deps.now(), ...Object.values(remote).map((pick) => pick.at + 1));
    for (const [key, value] of Object.entries(look)) if (value !== undefined) Object.assign(remote, { [key]: { value, at } });
    this.deps.db.query("UPDATE screen_tokens SET remote = ? WHERE token_hash = ?").run(JSON.stringify(remote), row.token_hash);
    this.bus.emit({ screenHash: row.token_hash });
    return true;
  }

  /** Revokes one link of the target by its ref. The open screens are told to stop. */
  revoke(target: ScreenTarget, ref: string): boolean {
    if (!/^[0-9a-f]{16}$/.test(ref)) return false;
    const [column, id] = "groupId" in target ? ["group_id", target.groupId] : ["account_id", target.accountId];
    const hash = (
      this.deps.db.query(`SELECT token_hash FROM screen_tokens WHERE ${column} = ? AND substr(token_hash, 1, ${REF_LENGTH}) = ?`).get(id, ref) as
        | { token_hash: string }
        | null
    )?.token_hash;
    if (!hash) return false;
    this.deps.db.query("DELETE FROM screen_tokens WHERE token_hash = ?").run(hash);
    this.bus.emit({ screenHash: hash });
    return true;
  }

  /** Revokes the account's own screens (not its groups'). Returns how many; the open ones are told to stop. */
  revokeAll(accountId: string): number {
    const gone = this.deps.db.query("DELETE FROM screen_tokens WHERE account_id = ? RETURNING token_hash").all(accountId) as { token_hash: string }[];
    for (const r of gone) this.bus.emit({ screenHash: r.token_hash });
    return gone.length;
  }

  /** A TV follows this screen now. Written at most once a minute, and only for a link made by casting. */
  castSeen(hash: string): void {
    const now = this.deps.now();
    this.deps.db.query("UPDATE screen_tokens SET cast_seen_at = ? WHERE token_hash = ? AND cast_seen_at < ?").run(now, hash, now - MINUTE_MS);
  }

  /** The cast of this link is over: ends it if casting made it. A link someone made to share stays. */
  endCast(hash: string): boolean {
    if (this.deps.db.query("DELETE FROM screen_tokens WHERE token_hash = ? AND cast_seen_at IS NOT NULL").run(hash).changes === 0) return false;
    this.bus.emit({ screenHash: hash });
    return true;
  }

  /** Ends the links made by casting that no TV has followed for CAST_IDLE_MS. */
  endIdleCasts(): number {
    const idle = this.deps.db.query("DELETE FROM screen_tokens WHERE cast_seen_at < ? RETURNING token_hash").all(this.deps.now() - CAST_IDLE_MS) as {
      token_hash: string;
    }[];
    for (const r of idle) this.bus.emit({ screenHash: r.token_hash });
    return idle.length;
  }

  prune(): number {
    const now = this.deps.now();
    return (
      this.deps.db.query("DELETE FROM screen_tokens WHERE expires_at <= ?").run(now).changes +
      this.deps.db.query("DELETE FROM activity_screens WHERE expires_at <= ?").run(now).changes
    );
  }
}
