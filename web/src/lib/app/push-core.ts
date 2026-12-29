// What the page (push.ts) and the service worker both do with a Web Push subscription. Plain
// TypeScript with the browser passed in, so test/pushrenew.test.ts can run it.

import type { PushRenewRequest } from "#shared/api.ts";

/** The parts of a PushSubscription read here. */
export interface Subscription {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
}

/** What the server is told of a subscription; null if the browser's data is incomplete. */
export function renewRequest(sub: Subscription, replaces?: string): PushRenewRequest | null {
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, ...(replaces && replaces !== endpoint ? { replaces } : {}) };
}

export interface ChangeDeps {
  /** The subscription the browser has now, if any. */
  current(): Promise<Subscription | null>;
  subscribe(key: string | ArrayBuffer): Promise<Subscription>;
  /** The server's key to subscribe with; null when it can't be had (signed out, push off). */
  serverKey(): Promise<string | null>;
  renew(body: PushRenewRequest): Promise<void>;
}

/**
 * The browser's `pushsubscriptionchange`: what it had stopped working. Browsers differ in what they
 * tell: some give the new subscription, some only the old one, some neither.
 */
export async function subscriptionChanged(change: { old: Subscription | null; now: Subscription | null }, deps: ChangeDeps): Promise<void> {
  let sub = change.now ?? (await deps.current());
  if (!sub) {
    const key = (await deps.serverKey().catch(() => null)) ?? change.old?.options.applicationServerKey;
    if (!key) return;
    sub = await deps.subscribe(key);
  }
  const body = renewRequest(sub, change.old?.endpoint);
  if (body) await deps.renew(body);
}

/** How often the app tells the server again of a subscription that hasn't changed. */
export const RENEW_EVERY_MS = 24 * 3600_000;

/** Whether opening the app should send the subscription: it isn't the one sent last, or that was a day ago. */
export function renewDue(last: { endpoint: string; at: number } | null, endpoint: string, now: number): boolean {
  return !last || last.endpoint !== endpoint || now - last.at >= RENEW_EVERY_MS || now < last.at;
}
