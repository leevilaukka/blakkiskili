// Platform logins (identities) and the accounts they belong to.
//
// An account (users row) is the person: body data, drinks, groups. An identity is one login on
// one platform, e.g. a Telegram user or a Google account (website sign-in), pointing at an account. Each account has at least one
// identity and at most one per platform. Another platform is linked with a one-time code: the
// user creates it where they already have the account and sends it with /yhdista on the other
// platform. Accounts are never merged: an identity that already has an account can't be linked
// to a second one.
//
// Raw platform user ids come in only to derive the key and to store an encrypted contact for
// the inactivity warning DM.

import { randomInt } from "node:crypto";
import { CHAT_PLATFORMS, type Platform } from "../lib/ids.ts";
import { MINUTE_MS } from "../lib/units.ts";
import { ChangeBus } from "./changebus.ts";
import type { Deps } from "./index.ts";

export interface IdentityRef {
  platform: Platform;
  platformUserId: string | number;
}

export interface Identity {
  id: string;
  platform: Platform;
  accountId: string;
  createdAt: number;
}

/** Where a message to the account's owner can be sent. */
export interface Contact {
  platform: Platform;
  /** The platform's user id (Telegram: numeric, as a string). */
  address: string;
}

/** A way to sign in was added to an account or removed from it. */
export interface LoginChange {
  accountId: string;
  kind: "added" | "removed";
  platform: Platform;
  /** Where the owner could be messaged before the change and after it: also a login just removed. */
  contacts: Contact[];
}

export const LINK_CODE_TTL_MS = 10 * MINUTE_MS;
// Unambiguous when read aloud or typed from another screen: no 0/O, 1/I/L.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

export type RedeemResult =
  | { ok: true; accountId: string }
  | {
      ok: false;
      /**
       * invalid: unknown or expired code; already_linked: this identity is already on that
       * account; has_account: this identity has another account; platform_taken: the account
       * already has a login on this platform.
       */
      reason: "invalid" | "already_linked" | "has_account" | "platform_taken";
    };

export type UnlinkResult = "ok" | "last" | "not_linked";

/** Linking a login to a signed-in account (the website's "add a sign-in method"); see RedeemResult. */
export type LinkResult = "ok" | "already_linked" | "has_account" | "platform_taken";

/** "abcd efgh", "ABCD-EFGH" → "ABCDEFGH". */
export function normalizeLinkCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

/** "ABCDEFGH" → "ABCD-EFGH", easier to read and type. */
export function formatLinkCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export class Identities {
  /** Told of every change of an account's logins, on the site or in the bots: the owner gets a message (src/bot/loginnotice.ts). */
  onLoginChange: ((change: LoginChange) => void) | null = null;

  constructor(
    private readonly deps: Deps,
    private readonly bus = new ChangeBus(),
  ) {}

  key(ref: IdentityRef): string {
    return this.deps.crypto.identityKey(ref.platform, ref.platformUserId);
  }

  accountOf(identityId: string): string | null {
    const row = this.deps.db.query("SELECT account_id FROM identities WHERE id = ?").get(identityId) as
      | { account_id: string }
      | null;
    return row?.account_id ?? null;
  }

  /** The account's identities, oldest first. */
  list(accountId: string): Identity[] {
    const rows = this.deps.db
      .query("SELECT id, platform, account_id, created_at FROM identities WHERE account_id = ? ORDER BY created_at, rowid")
      .all(accountId) as { id: string; platform: Platform; account_id: string; created_at: number }[];
    return rows.map((r) => ({ id: r.id, platform: r.platform, accountId: r.account_id, createdAt: r.created_at }));
  }

  /**
   * Links a new identity to an account. The caller has checked that the identity is free and
   * the account has no identity on that platform; the constraints throw otherwise.
   */
  attach(accountId: string, ref: IdentityRef) {
    this.deps.db
      .query("INSERT INTO identities (id, account_id, platform, contact_enc, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(this.key(ref), accountId, ref.platform, this.encryptContact(ref), this.deps.now());
  }

  /**
   * The login's own names on its platform: that platform's groups show these, not the account's.
   * An account whose name follows this login (users.name_follows) is renamed too. Written only
   * when they changed; returns whether they did.
   */
  setNames(identityId: string, name: string, fullName: string | null): boolean {
    const row = this.deps.db.query("SELECT account_id, platform, name_enc, full_name_enc FROM identities WHERE id = ?").get(identityId) as
      | { account_id: string; platform: Platform; name_enc: string | null; full_name_enc: string | null }
      | null;
    if (!row) return false;
    const { crypto } = this.deps;
    if (crypto.open("identities.name_enc", identityId, row.name_enc) === name && crypto.open("identities.full_name_enc", identityId, row.full_name_enc) === fullName) return false;
    this.deps.db.transaction(() => {
      this.deps.db.query("UPDATE identities SET name_enc = ?, full_name_enc = ? WHERE id = ?").run(crypto.seal("identities.name_enc", identityId, name), crypto.seal("identities.full_name_enc", identityId, fullName), identityId);
      this.deps.db
        .query("UPDATE users SET name_enc = ?, full_name_enc = ? WHERE id = ? AND name_follows = ?")
        .run(crypto.seal("users.name_enc", row.account_id, name), crypto.seal("users.full_name_enc", row.account_id, fullName), row.account_id, row.platform);
    })();
    this.bus.emit({ accountId: row.account_id });
    return true;
  }

  /** The chat logins whose names are known, which the account's name may follow; oldest first. */
  followable(accountId: string): { platform: "telegram" | "discord"; name: string; fullName: string | null }[] {
    return this.list(accountId).flatMap(({ platform }) => {
      if (platform !== "telegram" && platform !== "discord") return [];
      const names = this.names(accountId, platform);
      return names ? [{ platform, ...names }] : [];
    });
  }

  /** The account takes the names of its login on `platform` and follows them from now on. False when they aren't known. */
  followNames(accountId: string, platform: Platform): boolean {
    const names = this.names(accountId, platform);
    if (!names) return false;
    const { db, crypto } = this.deps;
    // Sealed anew: a value opens only in the row it was sealed for.
    db.query("UPDATE users SET name_enc = ?, full_name_enc = ?, name_follows = ? WHERE id = ?")
      .run(crypto.seal("users.name_enc", accountId, names.name), crypto.seal("users.full_name_enc", accountId, names.fullName), platform, accountId);
    this.bus.emit({ accountId });
    return true;
  }

  /** The login's own names, when known (see setNames). */
  names(accountId: string, platform: Platform): { name: string; fullName: string | null } | null {
    const row = this.deps.db.query("SELECT id, name_enc, full_name_enc FROM identities WHERE account_id = ? AND platform = ?").get(accountId, platform) as
      | { id: string; name_enc: string | null; full_name_enc: string | null }
      | null;
    if (!row?.name_enc) return null;
    return { name: this.deps.crypto.open("identities.name_enc", row.id, row.name_enc), fullName: this.deps.crypto.open("identities.full_name_enc", row.id, row.full_name_enc) };
  }

  /** Stores the encrypted contact if it's missing (identities migrated without one). */
  ensureContact(ref: IdentityRef) {
    this.deps.db
      .query("UPDATE identities SET contact_enc = ? WHERE id = ? AND contact_enc IS NULL")
      .run(this.encryptContact(ref), this.key(ref));
  }

  /** Every place the account's owner can be messaged. */
  contacts(accountId: string): Contact[] {
    const rows = this.deps.db
      .query("SELECT id, platform, contact_enc FROM identities WHERE account_id = ? AND contact_enc IS NOT NULL ORDER BY created_at, rowid")
      .all(accountId) as { id: string; platform: Platform; contact_enc: string }[];
    return rows.map((r) => ({ platform: r.platform, address: this.deps.crypto.open("identities.contact_enc", r.id, r.contact_enc) }));
  }

  /**
   * Removes the account's login on `platform`, with its names. The last login can't be removed:
   * delete the account instead. A name that followed it follows the other chat login instead, or
   * without one stays as if typed, without the full name.
   */
  unlink(accountId: string, platform: Platform): UnlinkResult {
    const contacts = this.contacts(accountId);
    const result = this.deps.db.transaction((): UnlinkResult => {
      const all = this.list(accountId);
      const target = all.find((i) => i.platform === platform);
      if (!target) return "not_linked";
      if (all.length === 1) return "last";
      this.deps.db.query("DELETE FROM identities WHERE id = ?").run(target.id);
      this.deps.db.query("DELETE FROM pending WHERE user_id = ?").run(target.id);
      const user = this.deps.db.query("SELECT name_follows FROM users WHERE id = ?").get(accountId) as { name_follows: Platform | null };
      if (user.name_follows === platform && !all.some((i) => i !== target && this.followNames(accountId, i.platform))) {
        this.deps.db.query("UPDATE users SET name_follows = NULL, full_name_enc = NULL WHERE id = ?").run(accountId);
      }
      return "ok";
    })();
    if (result === "ok") {
      this.bus.emit({ accountId });
      this.onLoginChange?.({ accountId, kind: "removed", platform, contacts });
    }
    return result;
  }

  /** Tells onLoginChange that `platform` was added (a passkey by Passkeys, the rest here). */
  added(accountId: string, platform: Platform) {
    this.onLoginChange?.({ accountId, kind: "added", platform, contacts: this.contacts(accountId) });
  }

  /**
   * Links the login `ref` to `accountId`, by the same rules as a link code: never a login that
   * already has an account (accounts aren't merged), and one login per platform.
   */
  link(accountId: string, ref: IdentityRef): LinkResult {
    const result = this.deps.db.transaction((): LinkResult => {
      const current = this.accountOf(this.key(ref));
      if (current === accountId) return "already_linked";
      if (current) return "has_account";
      if (this.list(accountId).some((i) => i.platform === ref.platform)) return "platform_taken";
      this.attach(accountId, ref);
      return "ok";
    })();
    if (result === "ok") this.added(accountId, ref.platform);
    return result;
  }

  /** The account's login on `platform`, if any. */
  find(accountId: string, platform: Platform): Identity | null {
    return this.list(accountId).find((i) => i.platform === platform) ?? null;
  }

  /** A new one-time code for linking another platform; replaces the account's previous code. */
  createLinkCode(accountId: string): { code: string; expiresAt: number } {
    const now = this.deps.now();
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    const expiresAt = now + LINK_CODE_TTL_MS;
    this.deps.db.transaction(() => {
      this.deps.db.query("DELETE FROM link_codes WHERE account_id = ? OR expires_at <= ?").run(accountId, now);
      this.deps.db
        .query("INSERT INTO link_codes (code_hash, account_id, expires_at) VALUES (?, ?, ?)")
        .run(this.deps.crypto.linkCodeKey(code), accountId, expiresAt);
    })();
    return { code, expiresAt };
  }

  /** Links the identity `ref` to the account that created `code`. The code works once. */
  redeemLinkCode(code: string, ref: IdentityRef): RedeemResult {
    const now = this.deps.now();
    const codeHash = this.deps.crypto.linkCodeKey(normalizeLinkCode(code));
    const result = this.deps.db.transaction((): RedeemResult => {
      const row = this.deps.db.query("SELECT account_id, expires_at FROM link_codes WHERE code_hash = ?").get(codeHash) as
        | { account_id: string; expires_at: number }
        | null;
      if (!row || row.expires_at <= now) return { ok: false, reason: "invalid" };

      const current = this.accountOf(this.key(ref));
      if (current === row.account_id) return { ok: false, reason: "already_linked" };
      if (current) return { ok: false, reason: "has_account" };
      if (this.list(row.account_id).some((i) => i.platform === ref.platform)) {
        return { ok: false, reason: "platform_taken" };
      }

      this.attach(row.account_id, ref);
      this.deps.db.query("DELETE FROM link_codes WHERE code_hash = ?").run(codeHash);
      return { ok: true, accountId: row.account_id };
    })();
    if (result.ok) this.added(result.accountId, ref.platform);
    return result;
  }

  /** Deletes the link codes that have expired. Returns how many. */
  pruneLinkCodes(): number {
    return this.deps.db.query("DELETE FROM link_codes WHERE expires_at <= ?").run(this.deps.now()).changes;
  }

  /** Only chat platforms get a contact: a website login (Google, passkey…) can't be messaged. */
  private encryptContact(ref: IdentityRef): string | null {
    return CHAT_PLATFORMS.includes(ref.platform) ? this.deps.crypto.seal("identities.contact_enc", this.key(ref), String(ref.platformUserId)) : null;
  }
}
