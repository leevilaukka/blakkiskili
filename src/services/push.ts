// A browser's Web Push subscription (see src/server/webpush.ts). Stored so an inactive account with
// no chat login can still be warned before deletion. The endpoint and keys are capabilities: only
// an HMAC of the endpoint identifies the row, and the values are encrypted at rest.

import type { Deps } from "./index.ts";

/** How many browsers one account can have notifications on in at once. */
export const MAX_SUBSCRIPTIONS_PER_ACCOUNT = 10;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface StoredPushSubscription extends PushSubscriptionInput {
  /** Crypto.webTokenKey(endpoint): what the row is known by. */
  endpointHash: string;
}

interface Row {
  endpoint_hash: string;
  endpoint_enc: string;
  p256dh_enc: string;
  auth_enc: string;
}

export class PushSubscriptions {
  constructor(private readonly deps: Deps) {}

  /** Stores a browser's subscription for the account, replacing an earlier subscribe of the same endpoint. */
  upsert(accountId: string, sub: PushSubscriptionInput): void {
    const now = this.deps.now();
    const hash = this.deps.crypto.webTokenKey(sub.endpoint);
    this.deps.db.transaction(() => {
      this.deps.db.query("DELETE FROM push_subscriptions WHERE endpoint_hash = ?").run(hash);
      this.deps.db
        .query(
          "INSERT INTO push_subscriptions (endpoint_hash, account_id, endpoint_enc, p256dh_enc, auth_enc, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          hash,
          accountId,
          this.deps.crypto.seal("push_subscriptions.endpoint_enc", hash, sub.endpoint),
          this.deps.crypto.seal("push_subscriptions.p256dh_enc", hash, sub.p256dh),
          this.deps.crypto.seal("push_subscriptions.auth_enc", hash, sub.auth),
          now,
          now,
        );
      // A browser that keeps re-subscribing would otherwise grow the table forever.
      const extra = this.deps.db
        .query("SELECT endpoint_hash FROM push_subscriptions WHERE account_id = ? ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?")
        .all(accountId, MAX_SUBSCRIPTIONS_PER_ACCOUNT) as { endpoint_hash: string }[];
      for (const r of extra) this.deps.db.query("DELETE FROM push_subscriptions WHERE endpoint_hash = ?").run(r.endpoint_hash);
    })();
  }

  /**
   * Stores the subscription a browser has now, in place of the one it had (`replaces`), without a
   * person having asked: false, with nothing changed, when either belongs to another account.
   */
  renew(accountId: string, sub: PushSubscriptionInput, replaces?: string): boolean {
    return this.deps.db.transaction(() => {
      for (const endpoint of [sub.endpoint, replaces]) {
        const owner = endpoint === undefined ? null : this.ownerOf(endpoint);
        if (owner !== null && owner !== accountId) return false;
      }
      if (replaces !== undefined && replaces !== sub.endpoint) this.removeEndpoint(accountId, replaces);
      this.upsert(accountId, sub);
      return true;
    })();
  }

  private ownerOf(endpoint: string): string | null {
    const row = this.deps.db.query("SELECT account_id FROM push_subscriptions WHERE endpoint_hash = ?").get(this.deps.crypto.webTokenKey(endpoint)) as { account_id: string } | null;
    return row?.account_id ?? null;
  }

  /** The account's subscriptions, newest first. Rows that can't be decrypted are skipped. */
  list(accountId: string): StoredPushSubscription[] {
    const rows = this.deps.db
      .query("SELECT endpoint_hash, endpoint_enc, p256dh_enc, auth_enc FROM push_subscriptions WHERE account_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(accountId) as Row[];
    const out: StoredPushSubscription[] = [];
    for (const row of rows) {
      try {
        out.push({
          endpointHash: row.endpoint_hash,
          endpoint: this.deps.crypto.open("push_subscriptions.endpoint_enc", row.endpoint_hash, row.endpoint_enc),
          p256dh: this.deps.crypto.open("push_subscriptions.p256dh_enc", row.endpoint_hash, row.p256dh_enc),
          auth: this.deps.crypto.open("push_subscriptions.auth_enc", row.endpoint_hash, row.auth_enc),
        });
      } catch {
        // Written under a different APP_SECRET; it can never be used or fixed, so ignore it.
      }
    }
    return out;
  }

  /** Forgets a subscription the push service says no longer exists (404/410). */
  remove(endpointHash: string): number {
    return this.deps.db.query("DELETE FROM push_subscriptions WHERE endpoint_hash = ?").run(endpointHash).changes;
  }

  /** Forgets the account's subscription to `endpoint` (the browser turned notifications off). */
  removeEndpoint(accountId: string, endpoint: string): number {
    return this.deps.db
      .query("DELETE FROM push_subscriptions WHERE account_id = ? AND endpoint_hash = ?")
      .run(accountId, this.deps.crypto.webTokenKey(endpoint)).changes;
  }

  /** Whether the account has at least one subscription. */
  has(accountId: string): boolean {
    return !!this.deps.db.query("SELECT 1 FROM push_subscriptions WHERE account_id = ? LIMIT 1").get(accountId);
  }
}
