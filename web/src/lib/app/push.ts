// Web Push from the browser side (Settings). The server warns an inactive account before it is
// deleted by a push (src/bot/inactivity.ts); a subscription only exists while notifications are
// on in this browser. The push service's endpoint and keys are the browser's own.

import { api } from "../api.ts";

/** Whether this browser can do Web Push at all (and the page is on a secure origin). */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export type PushState = "unsupported" | "off" | "on" | "blocked";

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // SvelteKit registers the service worker; wait for it to be ready before subscribing.
  return navigator.serviceWorker.ready;
}

/** Tells the server about this browser's subscription; false if the browser's data is incomplete. */
async function save(sub: PushSubscription): Promise<boolean> {
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
  await api.pushSubscribe({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
  return true;
}

/** This browser's current state, from the permission and the existing subscription. */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return "off";
  // The browser can have a subscription the server never stored (an earlier save failed, or the
  // server forgot it). Saving it again is idempotent and keeps the toggle honest.
  await save(sub).catch(() => undefined);
  return "on";
}

/** Turns notifications on in this browser and tells the server. Returns the new state. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";

  const { key } = await api.pushKey();
  if (!key) return "off"; // Web Push is not configured on the server
  const reg = await registration();
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(key) }));
  if (!(await save(sub))) return "off";
  return "on";
}

/** Turns notifications off in this browser and forgets the subscription on the server. */
export async function disablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    // Best effort: if the server call fails, still stop showing notifications here.
    await api.pushUnsubscribe(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  }
  return "off";
}
