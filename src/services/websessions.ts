// Website sign-in: single-use login links (sent by the bot's /web command) and browser sessions.
//
// Tokens are 256-bit random values. Only their HMAC is stored (Crypto.webTokenKey), so a leaked
// database file can't be used to sign in. A session belongs to an account and remembers which
// platform login it came from; it ends when it expires, is revoked, or the account is deleted.
//
// A session also knows when the person last proved who they are in it (`verifiedAt`): what a stolen
// session must not do needs that to be recent (the `confirmed` and `admin` guards, server/api/guards.ts).

import { randomBytes } from "node:crypto";
import { DAY_MS, MINUTE_MS } from "../lib/units.ts";
import type { Deps } from "./index.ts";

export const LOGIN_LINK_TTL_MS = 10 * MINUTE_MS;
/** Unused this long, a session ends… */
export const SESSION_TTL_MS = 30 * DAY_MS;
/** …and this long after signing in however much it is used, so a stolen one doesn't live for ever. */
export const SESSION_MAX_MS = 90 * DAY_MS;
// last_seen_at and the expiry are renewed at most this often, so reads don't write every request.
const TOUCH_EVERY_MS = 5 * MINUTE_MS;

export interface WebSession {
  accountId: string;
  identityId: string | null;
  /** When the person last signed in or confirmed with a login in this session (epoch ms). */
  verifiedAt: number;
  /** The passkey they did it with, if it was one. */
  verifiedPasskey: string | null;
  /** The passkey this session was signed in with, if it was one. */
  passkeyId: string | null;
}

/** How a session was signed in, when it matters: with which passkey, and when Telegram vouched for the person (a Mini App launch). */
export interface SignInProof {
  passkeyId?: string;
  at?: number;
}

interface SessionRow {
  account_id: string;
  identity_id: string | null;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  verified_at: number;
  verified_passkey: string | null;
  passkey_id: string | null;
}

const toSession = (r: SessionRow): WebSession => ({
  accountId: r.account_id,
  identityId: r.identity_id,
  verifiedAt: r.verified_at,
  verifiedPasskey: r.verified_passkey,
  passkeyId: r.passkey_id,
});

const newToken = () => randomBytes(32).toString("base64url");

export class WebSessions {
  constructor(private readonly deps: Deps) {}

  /** A login link token for the account; the caller turns it into a URL. Replaces earlier unused links. */
  createLoginLink(accountId: string, identityId: string | null): { token: string; expiresAt: number } {
    const now = this.deps.now();
    const token = newToken();
    const expiresAt = now + LOGIN_LINK_TTL_MS;
    this.deps.db.transaction(() => {
      this.deps.db.query("DELETE FROM web_login_links WHERE account_id = ? OR expires_at <= ?").run(accountId, now);
      this.deps.db
        .query("INSERT INTO web_login_links (token_hash, account_id, identity_id, expires_at) VALUES (?, ?, ?, ?)")
        .run(this.deps.crypto.webTokenKey(token), accountId, identityId, expiresAt);
    })();
    return { token, expiresAt };
  }

  /** Whose login link this is, without using it up; null when it is unknown, used or expired. */
  loginLinkAccount(token: string): string | null {
    const row = this.deps.db
      .query("SELECT account_id FROM web_login_links WHERE token_hash = ? AND expires_at > ?")
      .get(this.deps.crypto.webTokenKey(token), this.deps.now()) as { account_id: string } | null;
    return row?.account_id ?? null;
  }

  /**
   * Exchanges a login link for a session. The link works once. A browser already signed in to that
   * account (`current`, its session token) keeps its session, now confirmed: null `session`.
   */
  redeemLoginLink(token: string, current?: string | null): { session: { sessionToken: string; expiresAt: number } | null } | null {
    const now = this.deps.now();
    const hash = this.deps.crypto.webTokenKey(token);
    return this.deps.db.transaction(() => {
      const row = this.deps.db
        .query("SELECT account_id, identity_id, expires_at FROM web_login_links WHERE token_hash = ?")
        .get(hash) as { account_id: string; identity_id: string | null; expires_at: number } | null;
      if (!row) return null;
      this.deps.db.query("DELETE FROM web_login_links WHERE token_hash = ?").run(hash);
      if (row.expires_at <= now) return null;
      if (current && this.authenticate(current)?.accountId === row.account_id) {
        this.confirm(this.tokenHash(current));
        return { session: null };
      }
      return { session: this.createSession(row.account_id, row.identity_id) };
    })();
  }

  /**
   * A new session: someone just signed in. `expiresAt` is for the cookie, the longest the session
   * can last: when it ends sooner, unused, is decided here.
   */
  createSession(accountId: string, identityId: string | null, proof: SignInProof = {}): { sessionToken: string; expiresAt: number } {
    const now = this.deps.now();
    const sessionToken = newToken();
    const passkey = proof.passkeyId ?? null;
    this.deps.db
      .query(
        `INSERT INTO web_sessions (token_hash, account_id, identity_id, created_at, last_seen_at, expires_at, verified_at, verified_passkey, passkey_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(this.deps.crypto.webTokenKey(sessionToken), accountId, identityId, now, now, now + SESSION_TTL_MS, Math.min(now, proof.at ?? now), passkey, passkey);
    return { sessionToken, expiresAt: now + SESSION_MAX_MS };
  }

  /** The person proved again who they are in this session, at `at` (never moves back), perhaps with a passkey. */
  confirm(tokenHash: string, proof: SignInProof = {}): void {
    const now = this.deps.now();
    const at = Math.min(now, proof.at ?? now);
    this.deps.db
      .query("UPDATE web_sessions SET verified_at = ?, verified_passkey = ? WHERE token_hash = ? AND expires_at > ? AND verified_at <= ?")
      .run(at, proof.passkeyId ?? null, tokenHash, now, at);
  }

  /** The session behind a cookie value, or null when unknown or expired. Slides the expiry forward. */
  authenticate(sessionToken: string): WebSession | null {
    const now = this.deps.now();
    const hash = this.deps.crypto.webTokenKey(sessionToken);
    const row = this.deps.db
      .query("SELECT * FROM web_sessions WHERE token_hash = ?")
      .get(hash) as SessionRow | null;
    if (!row || row.expires_at <= now) return null;
    if (now - row.last_seen_at >= TOUCH_EVERY_MS) {
      this.deps.db
        .query("UPDATE web_sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?")
        .run(now, Math.min(now + SESSION_TTL_MS, row.created_at + SESSION_MAX_MS), hash);
    }
    return toSession(row);
  }

  /**
   * Marks the session as opened from the site installed as an app (the page tells, see
   * api/app.ts), at most every few minutes. Only for counting the app's users.
   */
  markApp(sessionToken: string): void {
    const now = this.deps.now();
    this.deps.db
      .query("UPDATE web_sessions SET app_seen_at = ? WHERE token_hash = ? AND expires_at > ? AND (app_seen_at IS NULL OR app_seen_at <= ?)")
      .run(now, this.tokenHash(sessionToken), now, now - TOUCH_EVERY_MS);
  }

  revoke(sessionToken: string) {
    this.deps.db.query("DELETE FROM web_sessions WHERE token_hash = ?").run(this.tokenHash(sessionToken));
  }

  /** What a session is known by (live streams keep this, not the token). */
  tokenHash(sessionToken: string): string {
    return this.deps.crypto.webTokenKey(sessionToken);
  }

  /** The session with this hash, if it exists and hasn't expired. Doesn't slide the expiry. */
  byHash(tokenHash: string): WebSession | null {
    const row = this.deps.db
      .query("SELECT * FROM web_sessions WHERE token_hash = ? AND expires_at > ?")
      .get(tokenHash, this.deps.now()) as SessionRow | null;
    return row && toSession(row);
  }

  /** Signs the account out everywhere. Returns how many sessions ended. */
  revokeAll(accountId: string): number {
    return this.deps.db.query("DELETE FROM web_sessions WHERE account_id = ?").run(accountId).changes;
  }

  /** Ends the sessions signed in with this login (e.g. its Discord app authorisation was removed). Returns how many ended. */
  revokeIdentity(identityId: string): number {
    return this.deps.db.query("DELETE FROM web_sessions WHERE identity_id = ?").run(identityId).changes;
  }

  /** Ends the sessions signed in with this passkey (it was removed). Returns how many ended. */
  revokePasskey(passkeyId: string): number {
    return this.deps.db.query("DELETE FROM web_sessions WHERE passkey_id = ?").run(passkeyId).changes;
  }

  /** How many live sessions (browsers) the account has. */
  count(accountId: string): number {
    return (
      this.deps.db
        .query("SELECT count(*) AS n FROM web_sessions WHERE account_id = ? AND expires_at > ?")
        .get(accountId, this.deps.now()) as { n: number }
    ).n;
  }

  /** Deletes expired sessions and login links. */
  prune(): number {
    const now = this.deps.now();
    const a = this.deps.db.query("DELETE FROM web_sessions WHERE expires_at <= ?").run(now).changes;
    const b = this.deps.db.query("DELETE FROM web_login_links WHERE expires_at <= ?").run(now).changes;
    return a + b;
  }
}
