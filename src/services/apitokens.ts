// Personal API tokens: a person's own scripts read their data with one (server/api/v1.ts), without
// signing in. They are made and deleted in Settings (server/api/apitokens.ts).
//
// A token reads what /api/v1 answers: everything, or the estimate alone (`canReadDrinks`). If its
// maker chose so, it logs drinks and takes back what it logged (`canLog`), adds and removes
// favourites (`canEditFavorites`), or adds products everyone sees (`canAddProducts`). It never changes or deletes anything else, and no other
// route takes one. It is a 256-bit random value shown once; only its HMAC is stored (Crypto.webTokenKey). It always expires, at most a year
// from when it was made, and "sign out everywhere" ends it too: an intruder may have made it.
// Its owner is told a week before it expires, if it has been used (src/bot/tokenexpiry.ts), and an
// expired one, which opens nothing, stays listed for a month so that Settings can offer a new one.
//
// Reading with one doesn't count as using the account (Accounts.touch): a forgotten script would keep
// an abandoned account's data from ever being deleted. Logging a drink does; changing
// the favourites or adding a product doesn't, as a script may do that by itself.

import { randomBytes } from "node:crypto";
import { DAY_MS, MINUTE_MS } from "../lib/units.ts";
import { API_TOKEN_KEEP_DAYS, API_TOKEN_WARN_DAYS, type ApiTokenDays, type ApiTokenItem } from "../../shared/api.ts";
import type { Deps } from "./index.ts";

/** The prefix lets a person, and tools that look for leaked secrets, tell what it is. */
const PREFIX = "kili_";
const FORM = /^kili_[A-Za-z0-9_-]{43}$/;
export const MAX_API_TOKENS = 10;
export const API_TOKEN_NAME_MAX = 40;
const REF_LENGTH = 16;
// last_used_at is written at most this often, so that reads don't write on every request.
const USED_EVERY_MS = 5 * MINUTE_MS;

interface Row {
  token_hash: string;
  name_enc: string;
  can_read_drinks: number;
  can_log: number;
  can_edit_favorites: number;
  can_add_products: number;
  created_at: number;
  expires_at: number;
  last_used_at: number | null;
}

/** What a token may do besides reading the estimate. */
export interface ApiTokenRights {
  /** Read the drinks, favourites and mixes. */
  canReadDrinks: boolean;
  /** Log drinks, and take back what was logged with a key the script knows. */
  canLog: boolean;
  /** Add and remove favourites. */
  canEditFavorites: boolean;
  /** Add products to the shared custom_products; never change or delete one, not even an admin's token. */
  canAddProducts: boolean;
}

export interface ApiTokenCreated extends ApiTokenRights {
  accountId: string;
  name: string;
}

/** What a token opens. */
export interface ApiTokenAccess extends ApiTokenRights {
  accountId: string;
}

/** What the person calls it, tidied; null when that is nothing or too long. */
export function cleanTokenName(raw: string): string | null {
  const name = raw.replace(/[\p{C}\s]+/gu, " ").trim();
  return name && [...name].length <= API_TOKEN_NAME_MAX ? name : null;
}

export class ApiTokens {
  /** Told of every new token: the owner gets a message (src/bot/loginnotice.ts). */
  onCreate: ((created: ApiTokenCreated) => void) | null = null;

  constructor(private readonly deps: Deps) {}

  /** A new token, which nobody can be shown again, or "limit" when the account has MAX_API_TOKENS. */
  create(accountId: string, name: string, days: ApiTokenDays, { canReadDrinks = true, canLog = false, canEditFavorites = false, canAddProducts = false }: Partial<ApiTokenRights> = {}): { token: string; item: ApiTokenItem } | "limit" {
    const now = this.deps.now();
    if (this.rows(accountId, now).length >= MAX_API_TOKENS) return "limit";
    const token = PREFIX + randomBytes(32).toString("base64url");
    const hash = this.deps.crypto.webTokenKey(token);
    const expiresAt = now + days * DAY_MS;
    this.deps.db
      .query("INSERT INTO api_tokens (token_hash, account_id, name_enc, can_read_drinks, can_log, can_edit_favorites, can_add_products, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(hash, accountId, this.deps.crypto.seal("api_tokens.name_enc", hash, name), canReadDrinks ? 1 : 0, canLog ? 1 : 0, canEditFavorites ? 1 : 0, canAddProducts ? 1 : 0, now, expiresAt);
    this.onCreate?.({ accountId, name, canReadDrinks, canLog, canEditFavorites, canAddProducts });
    return { token, item: { ref: hash.slice(0, REF_LENGTH), name, canReadDrinks, canLog, canEditFavorites, canAddProducts, createdAt: now, expiresAt, lastUsedAt: null } };
  }

  /** Whose account a token opens and how far, or null when it is unknown, expired or deleted. Notes that it was used. */
  authenticate(token: string): ApiTokenAccess | null {
    if (!FORM.test(token)) return null;
    const now = this.deps.now();
    const hash = this.deps.crypto.webTokenKey(token);
    const row = this.deps.db.query("SELECT account_id, can_read_drinks, can_log, can_edit_favorites, can_add_products, last_used_at FROM api_tokens WHERE token_hash = ? AND expires_at > ?").get(hash, now) as {
      account_id: string;
      can_read_drinks: number;
      can_log: number;
      can_edit_favorites: number;
      can_add_products: number;
      last_used_at: number | null;
    } | null;
    if (!row) return null;
    if (row.last_used_at === null || now - row.last_used_at >= USED_EVERY_MS) {
      this.deps.db.query("UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?").run(now, hash);
    }
    return { accountId: row.account_id, canReadDrinks: row.can_read_drinks === 1, canLog: row.can_log === 1, canEditFavorites: row.can_edit_favorites === 1, canAddProducts: row.can_add_products === 1 };
  }

  /** The account's tokens, oldest first, those that expired in the last API_TOKEN_KEEP_DAYS included. */
  list(accountId: string): ApiTokenItem[] {
    return this.rows(accountId, this.deps.now() - API_TOKEN_KEEP_DAYS * DAY_MS).map((r) => ({
      ref: r.token_hash.slice(0, REF_LENGTH),
      name: this.deps.crypto.open("api_tokens.name_enc", r.token_hash, r.name_enc),
      canReadDrinks: r.can_read_drinks === 1,
      canLog: r.can_log === 1,
      canEditFavorites: r.can_edit_favorites === 1,
      canAddProducts: r.can_add_products === 1,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  /** Deletes one of the account's tokens by its ref: it stops working at once. */
  revoke(accountId: string, ref: string): boolean {
    return this.deps.db.query(`DELETE FROM api_tokens WHERE account_id = ? AND substr(token_hash, 1, ${REF_LENGTH}) = ?`).run(accountId, ref).changes > 0;
  }

  /** Returns how many were deleted. */
  revokeAll(accountId: string): number {
    return this.deps.db.query("DELETE FROM api_tokens WHERE account_id = ?").run(accountId).changes;
  }

  /** Tokens that expire within API_TOKEN_WARN_DAYS, have been used, and whose owner hasn't been told. */
  dueForExpiryWarning(): { hash: string; accountId: string; name: string; expiresAt: number }[] {
    const now = this.deps.now();
    const rows = this.deps.db
      .query("SELECT token_hash, account_id, name_enc, expires_at FROM api_tokens WHERE expires_at > ? AND expires_at <= ? AND last_used_at IS NOT NULL AND expiry_warned_at IS NULL ORDER BY expires_at, rowid")
      .all(now, now + API_TOKEN_WARN_DAYS * DAY_MS) as { token_hash: string; account_id: string; name_enc: string; expires_at: number }[];
    return rows.map((r) => ({ hash: r.token_hash, accountId: r.account_id, name: this.deps.crypto.open("api_tokens.name_enc", r.token_hash, r.name_enc), expiresAt: r.expires_at }));
  }

  /** Call after the owner was told, or when nothing can reach them. */
  markExpiryWarned(hash: string): void {
    this.deps.db.query("UPDATE api_tokens SET expiry_warned_at = ? WHERE token_hash = ?").run(this.deps.now(), hash);
  }

  /** Deletes those that expired over API_TOKEN_KEEP_DAYS ago. */
  prune(): number {
    return this.deps.db.query("DELETE FROM api_tokens WHERE expires_at <= ?").run(this.deps.now() - API_TOKEN_KEEP_DAYS * DAY_MS).changes;
  }

  /** The account's tokens that expire after `since`, oldest first. */
  private rows(accountId: string, since: number): Row[] {
    return this.deps.db
      .query("SELECT token_hash, name_enc, can_read_drinks, can_log, can_edit_favorites, can_add_products, created_at, expires_at, last_used_at FROM api_tokens WHERE account_id = ? AND expires_at > ? ORDER BY created_at, rowid")
      .all(accountId, since) as Row[];
  }
}
