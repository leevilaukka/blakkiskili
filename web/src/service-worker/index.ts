// The service worker that makes the site installable as an app and lets it open without a
// connection (it then shows the layout's "offline" notice). It caches only the app itself: the
// built files, `static/` and the index.html shell. Nothing under /api is ever cached, so no
// drinks, groups or session data are stored on the device by it.
//
// Pages are network first (a deploy is seen at once); the shell from the cache is the fallback
// when the network fails or answers 5xx (the bot restarting, Cloudflare's 502). Built files have
// hashed names, so they are served from the cache.

import { self } from "$app/service-worker";
import { immutable, assets } from "$app/manifest";
import { version } from "$app/env";
import { ANSWER_MS, OUTBOX_LOCK } from "../lib/outbox-core.ts";
import { dequeue, queued } from "../lib/outbox-store.ts";

const CACHE = `kili-${version}`;
const SHELL = "/";
const OWN_POLICY = ["/discord", "/cast", "/cast/send"];
// The barcode decoder (~1 MB) is cached when first used, not on install.
// The manifest's paths are relative to the base path, which is the site root here.
// og-background.jpg is only for the server's link preview cards, the manifest's screenshots and
// shortcut icons only for the browser's install dialog and home screen, and the startup images
// (splash/, ~3 MB) only for iOS when it adds the app: no page shows them.
const IMMUTABLE = new Set(immutable.map((f) => `/${f.path}`));
const ASSETS = new Set(
  assets.map((f) => `/${f.path}`).filter((p) => p !== "/og-background.jpg" && !p.startsWith("/screenshots/") && !p.startsWith("/shortcuts/") && !p.startsWith("/splash/")),
);
const PRECACHE = [...[...IMMUTABLE].filter((p) => !p.endsWith(".wasm")), ...ASSETS, SHELL];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function page(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.status < 500) {
      // Every route answers with the same index.html: keep the newest as the shell.
      // (A redirected response can't answer a later navigation.)
      // Not the Discord Activity's or Google Cast's pages: their policies let Discord frame them, or
      // let Google's scripts run.
      if (res.ok && !res.redirected && !OWN_POLICY.includes(new URL(request.url).pathname) && res.headers.get("content-type")?.startsWith("text/html")) {
        await cache.put(SHELL, res.clone());
      }
      return res;
    }
    return (await cache.match(SHELL)) ?? res;
  } catch (e) {
    const shell = await cache.match(SHELL);
    if (shell) return shell;
    throw e;
  }
}

async function cacheFirst(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(path);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && IMMUTABLE.has(path)) await cache.put(path, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(page(request));
  } else if (IMMUTABLE.has(url.pathname) || ASSETS.has(url.pathname)) {
    event.respondWith(cacheFirst(request, url.pathname));
  }
});

// Web Push (src/web/webpush.ts): the server sends JSON { title, body, url, tag }. Used for the
// inactivity warning when the account has no chat login (Settings turns notifications on).
self.addEventListener("push", (event) => {
  const push = event as PushEvent;
  event.waitUntil(
    (async () => {
      let title = "Bläkkiskili";
      let body = "";
      let url = "/";
      let tag = "kili";
      try {
        const data = push.data?.json() as { title?: string; body?: string; url?: string; tag?: string } | undefined;
        if (data?.title) title = data.title;
        if (data?.body) body = data.body;
        if (data?.url) url = data.url;
        if (data?.tag) tag = data.tag;
      } catch {
        if (push.data) body = push.data.text();
      }
      await self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag,
        data: { url },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  const click = event as NotificationEvent;
  click.notification.close();
  const url = (click.notification.data as { url?: string } | undefined)?.url ?? "/";
  click.waitUntil(
    (async () => {
      // An open tab of the site: focus it. Otherwise open the notification's page.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// The offline outbox (#lib/outbox.svelte.ts): Chromium fires "sync" once the connection is back.
// With a page of the site open, that page sends (and shows what couldn't be logged); with none,
// this sends the signed-in account's waiting drinks itself. Throwing makes the browser try again
// later; a drink the server refuses stays for the page to report next time it opens.
const SYNC_TAG = "kili-outbox";

self.addEventListener("sync", (event) => {
  const sync = event as ExtendableEvent & { tag: string };
  if (sync.tag === SYNC_TAG) sync.waitUntil(sendOutboxOnce());
});

// One send at a time here, and none while a page holds the outbox lock (it is sending: an
// uncontrolled page isn't among the windows below). The server's key logs a drink once anyway.
let sending: Promise<void> | null = null;

function sendOutboxOnce(): Promise<void> {
  sending ??= withLock(sendOutbox).finally(() => {
    sending = null;
  });
  return sending;
}

type Locks = { request(name: string, options: { ifAvailable: boolean }, work: (lock: unknown) => Promise<void>): Promise<void> };

function withLock(work: () => Promise<void>): Promise<void> {
  const locks = (self.navigator as Navigator & { locks?: Locks }).locks;
  if (!locks) return work();
  return locks.request(OUTBOX_LOCK, { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}

async function sendOutbox() {
  const windows = await self.clients.matchAll({ type: "window" });
  if (windows.length) {
    for (const client of windows) client.postMessage({ type: SYNC_TAG });
    return;
  }
  const waiting = await queued();
  if (!waiting.length) return;
  const me = await fetch("/api/me", { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_MS) }); // a failed fetch throws: tried again later
  if (!me.ok) return; // signed out: they wait for their account
  const { outboxTag } = (await me.json()) as { outboxTag?: string };
  for (const drink of waiting.filter((d) => d.owner === outboxTag)) {
    const res = await fetch("/api/drinks", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-kili": "1" },
      body: JSON.stringify(drink.request),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
    if (res.ok) await dequeue(drink.key);
    else if (res.status === 429 || res.status >= 500) throw new Error(`outbox: ${res.status}`);
    else return; // refused or signed out: the page reports it
  }
}
