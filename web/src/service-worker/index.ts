// The service worker that makes the site installable as an app and lets it open without a
// connection (it then shows the layout's "offline" notice). It caches only the app itself: the
// built files, `static/` and the index.html shell. Nothing under /api is ever cached, so no
// drinks, groups or session data are stored on the device by it (the page keeps the account's copy
// for opening without a connection itself, #lib/offline/).
//
// Pages are network first (a deploy is seen at once); the shell from the cache is the fallback
// when the network fails, takes over PAGE_MS or answers 5xx (the bot restarting, Cloudflare's 502). Built files have
// hashed names, so they are served from the cache.

import { self } from "$app/service-worker";
import { immutable, assets } from "$app/manifest";
import { version } from "$app/env";
import { ANSWER_MS, OUTBOX_LOCK, sendInBackground } from "../lib/drinks/outbox-core.ts";
import { SHARE_CACHE, SHARED_PHOTO } from "../lib/app/sharedphoto.ts";
import { dequeue, queued } from "../lib/drinks/outbox-store.ts";
import { subscriptionChanged } from "../lib/app/push-core.ts";

const CACHE = `kili-${version}`;
const SHELL = "/";
const OWN_POLICY = ["/discord", "/cast", "/cast/send", "/screen/music"];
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      // Which build took over: a page running another one offers Päivitä (#lib/app/serviceworker.ts).
      // A page already reloaded onto this build (it noticed the deploy by its version poll first)
      // must not be told again.
      .then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true }))
      .then((windows) => {
        for (const client of windows) client.postMessage({ type: "kili-activated", version });
      }),
  );
});

/** Weak wifi may leave a request hanging for minutes: past this the kept shell opens the app. */
const PAGE_MS = 3_000;

/** Only a shell whose built files this worker has: a newer build's wouldn't open without a connection. */
const ownBuild = (html: string) => (html.match(/\/_app\/immutable\/[^"'\s)]+/g) ?? []).every((p) => IMMUTABLE.has(p));

async function page(event: FetchEvent): Promise<Response> {
  const { request } = event;
  const answer = fromServer(request);
  event.waitUntil(answer.catch(() => {})); // a late one still becomes the shell
  if (OWN_POLICY.includes(new URL(request.url).pathname)) return answer;
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), PAGE_MS));
  return (await Promise.race([answer, late])) ?? (await (await caches.open(CACHE)).match(SHELL)) ?? answer;
}

async function fromServer(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.status < 500) {
      // Every route answers with the same index.html: keep the newest as the shell.
      // (A redirected response can't answer a later navigation.)
      // Not the Discord Activity's or Google Cast's pages: their policies let Discord frame them, or
      // let Google's scripts run; nor the Spotify test's, which is its testers' alone.
      if (res.ok && !res.redirected && !OWN_POLICY.includes(new URL(request.url).pathname) && res.headers.get("content-type")?.startsWith("text/html")) {
        const copy = res.clone();
        if (ownBuild(await res.clone().text())) await cache.put(SHELL, copy);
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

// The manifest's share target posts what was shared to /share (multipart). Text and links go on to
// the page as ?title=&text=&url=, as a GET share would; a photo (a barcode, #routes/share) waits in
// SHARE_CACHE on this phone (#lib/app/sharedphoto.ts), never sent anywhere, until the page reads it and
// deletes it. src/server/sharepost.ts answers a post that reached the server because no worker ran.

async function receiveShare(request: Request): Promise<Response> {
  const to = new URLSearchParams();
  try {
    const form = await request.formData();
    for (const name of ["title", "text", "url"]) {
      const value = form.get(name);
      if (typeof value === "string" && value) to.set(name, value);
    }
    const photo = form.getAll("photo").find((v): v is File => typeof v !== "string" && v.type.startsWith("image/"));
    if (photo) {
      const cache = await caches.open(SHARE_CACHE);
      await cache.put(SHARED_PHOTO, new Response(photo, { headers: { "content-type": photo.type } }));
      to.set("kuva", "1");
    }
  } catch {
    // nothing readable: the page says nothing was recognised
  }
  const query = to.toString();
  return Response.redirect(new URL(`/share${query ? `?${query}` : ""}`, self.location.origin).href, 303);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method === "POST" && new URL(request.url).pathname === "/share") {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(page(event));
  } else if (IMMUTABLE.has(url.pathname) || ASSETS.has(url.pathname)) {
    event.respondWith(cacheFirst(request, url.pathname));
  }
});

// Web Push (src/server/webpush.ts): the server sends JSON { title, body, url, tag, actions }. Used for
// the inactivity warning and announcements (Settings turns notifications on).
// The notification's small icon (`badge`) is a white silhouette: Android draws it from the alpha
// channel only, so the app icon there would be a grey square (scripts/pwa-icons.ts draws it).
const BADGE = "/notification-badge.png";

/** A page of this site ("/settings#x"), never another site ("//x", "https:"). */
const ownPath = (u: unknown): string | null => (typeof u === "string" && u.startsWith("/") && !u.startsWith("//") && !u.startsWith("/\\") ? u : null);

self.addEventListener("push", (event) => {
  const push = event as PushEvent;
  event.waitUntil(
    (async () => {
      let title = "Bläkkiskili";
      let body = "";
      let url = "/";
      let tag = "kili";
      // the buttons' pages, by action (the notification keeps only data, not the URLs on its buttons)
      const pages: Record<string, string> = {};
      const actions: { action: string; title: string }[] = [];
      try {
        const data = push.data?.json() as { title?: string; body?: string; url?: string; tag?: string; actions?: { action?: unknown; title?: unknown; url?: unknown }[] } | undefined;
        if (data?.title) title = data.title;
        if (data?.body) body = data.body;
        url = ownPath(data?.url) ?? url;
        if (data?.tag) tag = data.tag;
        for (const a of Array.isArray(data?.actions) ? data.actions.slice(0, 2) : []) {
          const page = ownPath(a.url);
          if (typeof a.action !== "string" || typeof a.title !== "string" || !page) continue;
          pages[a.action] = page;
          actions.push({ action: a.action, title: a.title });
        }
      } catch {
        if (push.data) body = push.data.text();
      }
      await self.registration.showNotification(title, {
        body,
        icon: "/icon-192.png",
        badge: BADGE,
        tag,
        data: { url, pages },
        ...(actions.length ? { actions } : {}),
      } as NotificationOptions);
    })(),
  );
});

// Pages a notification mustn't take over: a screen on a TV, the Cast receiver, the Discord Activity.
const NOT_TAKEN = ["/screen", "/screen/music", "/cast", "/cast/send", "/discord"];

self.addEventListener("notificationclick", (event) => {
  const click = event as NotificationEvent;
  click.notification.close();
  const data = click.notification.data as { url?: string; pages?: Record<string, string> } | undefined;
  const url = ownPath((click.action && data?.pages?.[click.action]) || data?.url) ?? "/";
  click.waitUntil(
    (async () => {
      // An open window of the site (a visible one first): it goes to the notification's page
      // itself, without a reload (the layout's "kili-open" listener), and comes to the front.
      // Otherwise the app or a tab opens on that page.
      const windows = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })) as WindowClient[];
      const open = windows
        .filter((c) => {
          const at = new URL(c.url);
          return at.origin === self.location.origin && !NOT_TAKEN.includes(at.pathname);
        })
        .sort((a, b) => Number(b.visibilityState === "visible") - Number(a.visibilityState === "visible"));
      const client = open[0];
      if (client) {
        client.postMessage({ type: "kili-open", url });
        await client.focus().catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

// The browser changed or dropped its push subscription: without this the server would go on sending to
// the old one. Signed out, the server refuses it, and the app sends it when next opened signed in
// (renewPush in #lib/app/push.ts).
self.addEventListener("pushsubscriptionchange", (event) => {
  const change = event as PushSubscriptionChangeEvent;
  if (Notification.permission !== "granted") return;
  change.waitUntil(
    subscriptionChanged(
      { old: change.oldSubscription ?? null, now: change.newSubscription ?? null },
      {
        current: () => self.registration.pushManager.getSubscription(),
        subscribe: (applicationServerKey) => self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }),
        serverKey: async () => {
          const res = await fetch("/api/push/key", { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_MS) });
          return res.ok ? ((await res.json()) as { key: string | null }).key : null;
        },
        renew: async (body) => {
          await fetch("/api/push/renew", {
            method: "POST",
            credentials: "same-origin",
            signal: AbortSignal.timeout(ANSWER_MS),
            headers: { "content-type": "application/json", "x-kili": "1" },
            body: JSON.stringify(body),
          });
        },
      },
    ),
  );
});

// The offline outbox (#lib/drinks/outbox.svelte.ts): Chromium fires "sync" once the connection is back.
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
  await sendInBackground({
    load: queued,
    remove: dequeue,
    // A failed fetch throws, and so does the bot restarting (a 5xx): the browser tries again later.
    signedIn: async () => {
      const me = await fetch("/api/me", { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_MS) });
      if (me.status === 429 || me.status >= 500) throw new Error(`outbox: ${me.status}`);
      return me.ok ? (((await me.json()) as { outboxTag?: string }).outboxTag ?? null) : null;
    },
    send: async (item) => {
      const init = { credentials: "same-origin", signal: AbortSignal.timeout(ANSWER_MS) } as const;
      const res =
        item.undo !== undefined
          ? await fetch(`/api/drinks/key/${encodeURIComponent(item.undo)}?owner=${encodeURIComponent(item.owner)}`, { ...init, method: "DELETE", headers: { "x-kili": "1" } })
          : await fetch("/api/drinks", {
              ...init,
              method: "POST",
              headers: { "content-type": "application/json", "x-kili": "1" },
              body: JSON.stringify({ ...item.request, owner: item.owner }),
            });
      if (res.ok) return { status: res.status };
      const { error } = (await res.json().catch(() => ({}))) as { error?: string };
      return { status: res.status, code: error ?? (res.status >= 502 && res.status <= 504 ? "network" : undefined) };
    },
    now: () => Date.now(),
  });
}
