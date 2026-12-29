// The website installed as an app: sessions marked as opened in the app, the install prompt's
// anonymous daily counts, and what the admin page makes of them.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAY_MS, MINUTE_MS } from "../src/lib/units.ts";
import { installEventRequest } from "../src/server/schemas.ts";

const installEvent = (x: unknown) => {
  const r = installEventRequest.safeParse(x);
  return r.success ? r.data : null;
};
import { withFontPreloads } from "../src/server/static.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world() {
  const w = setup();
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
  const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "kili_bot", origin: ORIGIN, adminIds: [1] });
  apps.push(app);
  const session = (accountId: string, telegramId: number) => w.services.webSessions.createSession(accountId, w.services.identities.key(tg(telegramId))).sessionToken;
  const post = (path: string, token: string | null, body: unknown = {}, ip = "1.2.3.4") =>
    app(
      new Request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { origin: ORIGIN, "x-kili": "1", ...(token ? { cookie: `__Host-kili=${token}` } : {}) },
        body: JSON.stringify(body),
      }),
      ip,
    );
  return { ...w, alice, bob, app, session, post };
}

describe("installed app", () => {
  test("counts accounts whose sessions were opened in the app, while the sessions last", async () => {
    const w = world();
    const a1 = w.session(w.alice.id, 1);
    const a2 = w.session(w.alice.id, 1);
    const b = w.session(w.bob.id, 2);
    expect(w.services.stats.appUsage().accounts).toBe(0);

    expect((await w.post("/api/app/opened", a1)).status).toBe(200);
    expect((await w.post("/api/app/opened", a2)).status).toBe(200); // same account, another device
    expect(w.services.stats.appUsage()).toMatchObject({ accounts: 1, active1: 1, active7: 1, active30: 1 });

    w.clock.now += 10 * DAY_MS;
    await w.post("/api/app/opened", b);
    expect(w.services.stats.appUsage()).toMatchObject({ accounts: 2, active1: 1, active7: 1, active30: 2 });

    // The mark goes with the session.
    w.services.webSessions.revokeAll(w.alice.id);
    expect(w.services.stats.appUsage()).toMatchObject({ accounts: 1, active30: 1 });
    // And it's in the person's own data export.
    const exported = JSON.stringify(w.services.accounts.exportGdpr(w.bob.id)!["logins.json"]);
    expect(exported).toContain("lastOpenedAsAppAt");
  });

  test("marks at most every few minutes, and needs a session", async () => {
    const w = world();
    const token = w.session(w.alice.id, 1);
    await w.post("/api/app/opened", token);
    const seen = () => (w.db.query("SELECT app_seen_at AS t FROM web_sessions").get() as { t: number }).t;
    const first = seen();
    w.clock.now += MINUTE_MS;
    await w.post("/api/app/opened", token);
    expect(seen()).toBe(first);
    w.clock.now += 10 * MINUTE_MS;
    await w.post("/api/app/opened", token);
    expect(seen()).toBe(w.clock.now);

    expect((await w.post("/api/app/opened", null)).status).toBe(401);
    // A cross-site page can't mark one.
    const forged = await w.app(new Request(`${ORIGIN}/api/app/opened`, { method: "POST", headers: { cookie: `__Host-kili=${token}`, origin: "https://evil.test", "x-kili": "1" } }));
    expect(forged.status).toBe(403);
  });

  test("counts the install prompt's events per day without who", async () => {
    const w = world();
    const token = w.session(w.alice.id, 1);
    for (const event of ["shown", "shown", "later", "installed"]) {
      expect((await w.post("/api/app/install-event", token, { event, source: event === "installed" ? "browser" : "popup", method: "prompt" })).status).toBe(200);
    }
    expect((await w.post("/api/app/install-event", token, { event: "shown", source: "settings", method: "ios" })).status).toBe(200);
    // Signed out: only when local accounts are on (they aren't here).
    expect((await w.post("/api/app/install-event", null, { event: "shown", source: "popup", method: "prompt" })).status).toBe(401);

    const usage = w.services.stats.appUsage();
    expect(usage.rows).toContainEqual({ event: "shown", source: "popup", method: "prompt", total: 2, last30: 2, last7: 2 });
    expect(usage.rows).toContainEqual({ event: "installed", source: "browser", method: "prompt", total: 1, last30: 1, last7: 1 });
    const { counts } = w.services.stats.trends(w.clock.now - 7 * DAY_MS).daily;
    expect([counts.installShown.at(-1), counts.installed.at(-1)]).toEqual([3, 1]);
    // The table has no column for who.
    const columns = (w.db.query("PRAGMA table_info(app_install_usage)").all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(["day", "event", "source", "method", "uses"]);

    w.clock.now += 40 * DAY_MS;
    expect(w.services.stats.appUsage().rows.find((r) => r.event === "shown" && r.source === "popup")).toMatchObject({ total: 2, last30: 0, last7: 0 });
  });

  test("rejects events it doesn't know", async () => {
    expect(installEvent({ event: "shown", source: "popup", method: "prompt" })).toEqual({ event: "shown", source: "popup", method: "prompt" });
    expect(installEvent({ event: "drop table", source: "popup", method: "prompt" })).toBeNull();
    expect(installEvent({ event: "shown", source: "elsewhere", method: "prompt" })).toBeNull();
    expect(installEvent({ event: "shown", source: "popup" })).toBeNull();
    expect(installEvent(null)).toBeNull();
    const w = world();
    expect((await w.post("/api/app/install-event", w.session(w.alice.id, 1), { event: "x", source: "popup", method: "prompt" })).status).toBe(400);
  });

  test("the admin page shows the numbers", async () => {
    const w = world();
    const token = w.session(w.alice.id, 1);
    await w.post("/api/app/opened", token);
    await w.post("/api/app/install-event", token, { event: "accepted", source: "popup", method: "prompt" });
    const res = await w.app(new Request(`${ORIGIN}/api/admin`, { headers: { cookie: `__Host-kili=${token}` } }));
    expect(res.status).toBe(200);
    const view = (await res.json()) as { app: { accounts: number; rows: unknown[] } };
    expect(view.app.accounts).toBe(1);
    expect(view.app.rows).toHaveLength(1);
  });
});

describe("share target", () => {
  test("a shared product is fetched by its number; unknown ones are 404", async () => {
    const w = world();
    const token = w.session(w.alice.id, 1);
    const get = (path: string) => w.app(new Request(`${ORIGIN}${path}`, { headers: { cookie: `__Host-kili=${token}` } }));
    expect((await get("/api/products/999999")).status).toBe(404);
    expect((await get("/api/products/x%2F..")).status).toBe(404);
    // a user-added barcode product, by its catalogue id e<ean>
    w.services.customProducts.save({ ean: "4006381333931", kind: "olut", name: "Kauppakalja", sizeL: 0.33, abv: 4.6, kcal100: 42 }, w.alice.id, false);
    const res = await get("/api/products/e4006381333931");
    expect(res.status).toBe(200);
    expect(((await res.json()) as { name: string }).name).toBe("Kauppakalja");
    // signed out (no local accounts here): nothing
    expect((await w.app(new Request(`${ORIGIN}/api/products/e4006381333931`))).status).toBe(401);
  });

  // The share target posts (multipart); the service worker answers it in the browser. A post that
  // reached the server (no worker running yet) goes on to the page, its text as GET parameters and
  // a photo never read.
  test("a share that reached the server goes on to /share without the photo", async () => {
    const w = world();
    const share = async (form: FormData) => {
      const res = await w.app(new Request(`${ORIGIN}/share`, { method: "POST", body: form }));
      expect(res.status).toBe(303);
      return res.headers.get("location");
    };
    const text = new FormData();
    text.set("title", "");
    text.set("text", "6408430000227");
    expect(await share(text)).toBe("/share?text=6408430000227");
    const small = new FormData();
    small.set("text", "olut");
    small.set("photo", new File([new Uint8Array(100)], "a.jpg", { type: "image/jpeg" }));
    expect(await share(small)).toBe("/share?text=olut&kuva=lost");
    const big = new FormData();
    big.set("text", "olut");
    big.set("photo", new File([new Uint8Array(64 * 1024)], "a.jpg", { type: "image/jpeg" }));
    expect(await share(big)).toBe("/share?kuva=lost");
    expect((await w.app(new Request(`${ORIGIN}/share`, { method: "POST", body: "x" }))).headers.get("location")).toBe("/share");
    // only /share takes a post
    expect((await w.app(new Request(`${ORIGIN}/log`, { method: "POST", body: "x" }))).status).toBe(405);
  });
});

describe("font preloads", () => {
  test("the shell preloads each of the build's fonts, so text doesn't reflow when they arrive", () => {
    const root = mkdtempSync(join(tmpdir(), "kili-fonts-"));
    try {
      const html = "<html><head><title>x</title></head><body></body></html>";
      expect(withFontPreloads(html, root)).toBe(html); // no assets folder: as it was
      mkdirSync(join(root, "_app/immutable/assets"), { recursive: true });
      writeFileSync(join(root, "_app/immutable/assets/Inter-Medium.abc.woff2"), "");
      writeFileSync(join(root, "_app/immutable/assets/Inter-Medium.ext.abc.woff2"), ""); // the rarer letters: only when needed
      writeFileSync(join(root, "_app/immutable/assets/app.css"), "");
      const out = withFontPreloads(html, root);
      expect(out.match(/<link rel="preload"[^>]*>/g)).toEqual(['<link rel="preload" href="/_app/immutable/assets/Inter-Medium.abc.woff2" as="font" type="font/woff2" crossorigin>']);
      expect(out.indexOf("rel=\"preload\"")).toBeLessThan(out.indexOf("</head>"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("web app manifest", () => {
  const manifest = JSON.parse(readFileSync("web/static/manifest.webmanifest", "utf8")) as {
    icons: { src: string; purpose: string }[];
    screenshots?: { src: string; sizes: string; form_factor?: string }[];
    shortcuts: { url: string; icons?: { src: string }[] }[];
  };
  const exists = (src: string) => {
    try {
      readFileSync(`web/static${src}`);
      return true;
    } catch {
      return false;
    }
  };

  test("every picture it names is there, at the size it says", async () => {
    const sources = [...manifest.icons.map((i) => i.src), ...(manifest.screenshots ?? []).map((s) => s.src), ...manifest.shortcuts.flatMap((s) => (s.icons ?? []).map((i) => i.src))];
    for (const src of sources) expect(exists(src)).toBe(true);
    for (const s of manifest.screenshots ?? []) {
      const png = readFileSync(`web/static${s.src}`);
      const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)]; // the PNG's IHDR
      expect(`${w}x${h}`).toBe(s.sizes);
    }
  });

  test("the notifications' small icon is there: white on nothing, as Android draws it from the alpha channel", () => {
    expect(readFileSync("web/src/service-worker/index.ts", "utf8")).toContain('const BADGE = "/notification-badge.png"');
    const png = readFileSync("web/static/notification-badge.png");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([96, 96]);
    expect(png[25]).toBe(6); // colour type: RGBA
  });

  test("opens CSV files in Asetukset, where the import is", () => {
    const handlers = (manifest as { file_handlers?: { action: string; accept: Record<string, string[]> }[] }).file_handlers ?? [];
    expect(handlers).toEqual([expect.objectContaining({ action: "/settings", accept: { "text/csv": [".csv"] } })]);
  });

  test("has screenshots for phones and wide screens (Chromium's richer install dialog)", () => {
    const shots = manifest.screenshots ?? [];
    expect(shots.some((s) => s.form_factor === "wide")).toBe(true);
    expect(shots.some((s) => s.form_factor === "narrow")).toBe(true);
  });
});

describe("iOS startup images", () => {
  // app.html's links, written by scripts/pwa-splash.ts
  const links = [...readFileSync("web/src/app.html", "utf8").matchAll(/<link rel="apple-touch-startup-image" href="%sveltekit\.assets%(\/splash\/[^"]+)" media="([^"]+)"/g)].map((m) => ({
    src: m[1]!,
    media: m[2]!,
  }));

  /** A JPEG's width and height, from its first start-of-frame segment. */
  function jpegSize(jpeg: Buffer): [number, number] {
    let at = 2;
    while (at < jpeg.length) {
      const marker = jpeg[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xc3) return [jpeg.readUInt16BE(at + 7), jpeg.readUInt16BE(at + 5)];
      at += 2 + jpeg.readUInt16BE(at + 2);
    }
    throw new Error("no frame");
  }

  test("one per screen and theme, each the screen's size in pixels", () => {
    expect(links.length).toBeGreaterThan(20);
    for (const { src, media } of links) {
      const [, w, h, r, orientation] = media.match(/device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\) and \(orientation: (\w+)\)/)!;
      const [pw, ph] = [Number(w) * Number(r), Number(h) * Number(r)];
      expect(jpegSize(readFileSync(`web/static${src}`))).toEqual(orientation === "portrait" ? [pw, ph] : [ph, pw]);
    }
    expect(new Set(links.map((l) => l.media)).size).toBe(links.length);
    expect(links.filter((l) => l.media.includes("prefers-color-scheme: dark")).length * 2).toBe(links.length);
  });
});
