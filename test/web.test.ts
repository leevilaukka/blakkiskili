import { createHash, createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { docsByLocale } from "../src/bot/context.ts";
import { toCsv } from "../src/lib/csv.ts";
import { legacyHash } from "../src/lib/ids.ts";
import { IMPORT_ZIP_LIMITS, zipDirectory } from "../src/services/importer.ts";
import { S } from "../src/strings.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { contentSecurityPolicy, inlineScriptHashes, StaticSite } from "../src/server/static.ts";
import { LOGIN_MAX_AGE_S, MINI_APP_MAX_AGE_S, verifyMiniAppInitData, verifyTelegramLogin } from "../src/server/telegram.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { LOGIN_LINK_TTL_MS, SESSION_MAX_MS, SESSION_TTL_MS } from "../src/services/websessions.ts";
import { Products } from "../src/services/products.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import { privacyHtml } from "../src/bot/context.ts";
import { withLocale } from "../src/i18n.ts";
import { PRODUCTS_PER_ACCOUNT, REPORT_KEEP_DAYS } from "../src/services/customproducts.ts";
import { ADDERS_SHOWN_FROM } from "../src/server/api/admin.ts";
import { ProductPhotos } from "../src/server/photos.ts";
import { DOWNLOAD_TTL_MS } from "../src/server/downloads.ts";
import { adminCsv, adminExportSheets } from "../web/src/lib/admin-export.ts";
import { catalogJson } from "./fixtures.ts";
import { serveTestApp, setup, testConfig, tg, DISCORD_BOT_ENV } from "./helpers.ts";
import type { WebAppOptions } from "../src/server/app.ts";

const BOT_TOKEN = "123:TEST";
const ORIGIN = "https://kili.test";

function signed(fields: Record<string, string | number>, token = BOT_TOKEN) {
  const check = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHash("sha256").update(token).digest();
  return { ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") };
}

/** Mini App launch data as Telegram signs it (fields URL-encoded, `hash` over the rest). */
function initData(fields: Record<string, string | number>, token = BOT_TOKEN) {
  const check = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  return new URLSearchParams({ ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, String(v)])), hash: createHmac("sha256", secret).update(check).digest("hex") }).toString();
}
const miniAppUser = (id: number) => JSON.stringify({ id, first_name: "Alice", language_code: "fi", allows_write_to_pm: true });

const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world(
  extra: {
    products?: Products;
    barcodes?: Barcodes;
    photos?: ProductPhotos;
    adminIds?: number[];
    notifyAdmins?: (html: string) => Promise<void>;
    messageAccount?: (accountId: string, html: string) => Promise<boolean>;
    prepareMessage?: WebAppOptions["prepareMessage"];
    uploadPhoto?: WebAppOptions["uploadPhoto"];
    telegramMenu?: WebAppOptions["telegramMenu"];
    botMiniApp?: () => boolean;
  } = {},
) {
  const w = setup(undefined, [], extra.products, extra.barcodes);
  const alice = w.services.accounts.register(tg(1), { name: "alice", fullName: "Alice A", weight: 70, height: 170, gender: "nainen" }).profile;
  const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
  const app = serveTestApp({ services: w.services, botToken: BOT_TOKEN, botUsername: "kili_bot", origin: ORIGIN, photos: extra.photos, adminIds: extra.adminIds, notifyAdmins: extra.notifyAdmins, messageAccount: extra.messageAccount, prepareMessage: extra.prepareMessage, uploadPhoto: extra.uploadPhoto, telegramMenu: extra.telegramMenu, botMiniApp: extra.botMiniApp, docs: docsByLocale(testConfig()) });
  apps.push(app);
  apps.push(app);
  const cookieOf = (accountId: string, identityId: string | null = null) =>
    `__Host-kili=${w.services.webSessions.createSession(accountId, identityId).sessionToken}`;
  /** A session signed in with Telegram user `telegramId` (as the widget and /web links make them). */
  const telegramCookie = (accountId: string, telegramId: number) => cookieOf(accountId, w.services.identities.key(tg(telegramId)));
  const call = (method: string, path: string, opts: { cookie?: string; body?: unknown; text?: string; bytes?: Uint8Array; origin?: string | null; csrf?: boolean; ip?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.cookie) headers.cookie = opts.cookie;
    if (opts.origin !== null && method !== "GET") headers.origin = opts.origin ?? ORIGIN;
    if (opts.csrf !== false && method !== "GET") headers["x-kili"] = "1";
    return app(
      new Request(`${ORIGIN}${path}`, { method, headers, body: opts.bytes ?? opts.text ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) }),
      opts.ip ?? "1.2.3.4",
    );
  };
  /** Signs in on the site with what Telegram's login page gave (`user`), on a visit started here. */
  const telegramLogin = async (user: unknown) => {
    const start = await call("POST", "/api/auth/telegram/start");
    const { state } = (await start.json()) as { state: string };
    return call("POST", "/api/auth/telegram", { cookie: start.headers.get("set-cookie")!.split(";")[0], body: { state, user } });
  };
  return { ...w, alice, bob, app, call, cookieOf, telegramCookie, telegramLogin };
}

describe("Telegram login widget", () => {
  const now = Date.parse("2026-11-06T20:00:00Z");
  const fields = (over: Record<string, string | number> = {}) => ({ id: 1, first_name: "Alice", username: "alice", auth_date: now / 1000 - 10, ...over });

  test("accepts a correctly signed login", () => {
    expect(verifyTelegramLogin(signed(fields()), BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 1, names: { name: "alice", fullName: "Alice" } });
  });

  test("rejects a changed field, a wrong bot token and a missing hash", () => {
    const good = signed(fields());
    expect(verifyTelegramLogin({ ...good, id: 2 }, BOT_TOKEN, now)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyTelegramLogin(signed(fields(), "999:OTHER"), BOT_TOKEN, now)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyTelegramLogin(fields(), BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyTelegramLogin({ ...good, hash: "zz" }, BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyTelegramLogin(null, BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
  });

  test("rejects old and future logins (replay)", () => {
    const old = signed(fields({ auth_date: now / 1000 - LOGIN_MAX_AGE_S - 1 }));
    expect(verifyTelegramLogin(old, BOT_TOKEN, now)).toEqual({ ok: false, reason: "expired" });
    const future = signed(fields({ auth_date: now / 1000 + 3600 }));
    expect(verifyTelegramLogin(future, BOT_TOKEN, now)).toEqual({ ok: false, reason: "expired" });
  });

  test("extra fields the client adds do not take part in the signature or let it through", () => {
    const good = signed(fields());
    expect(verifyTelegramLogin({ ...good, admin: true }, BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 1 });
  });

  test("a line break in a value is malformed: the same signature would fit another id", () => {
    // Signed for 666, whose first name holds other fields; split differently, it reads as 1's.
    const mallory = signed({ id: 666, first_name: "A\nid=1\nlast_name=B", auth_date: now / 1000 - 10 });
    const asAlice = { auth_date: now / 1000 - 10, first_name: "A", id: 1, last_name: "B\nid=666", hash: mallory.hash };
    for (const data of [mallory, asAlice]) expect(verifyTelegramLogin(data, BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    for (const field of ["first_name", "last_name", "username", "photo_url"]) {
      expect(verifyTelegramLogin(signed(fields({ [field]: "a\nb" })), BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  test("non-scalar values are malformed", () => {
    expect(verifyTelegramLogin({ ...signed(fields()), username: { a: 1 } }, BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("Mini App launch data", () => {
  const now = 1_800_000_000_000;
  const at = Math.floor(now / 1000);

  test("accepts Telegram's signature, with or without the Ed25519 field under the hash", () => {
    expect(verifyMiniAppInitData(initData({ user: miniAppUser(7), auth_date: at }), BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 7 });
    expect(verifyMiniAppInitData(initData({ user: miniAppUser(7), auth_date: at, signature: "sig" }), BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 7 });
    // signed without `signature`, which is then added next to the hash
    const outside = `${initData({ user: miniAppUser(7), auth_date: at })}&signature=sig`;
    expect(verifyMiniAppInitData(outside, BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 7 });
  });

  test("an added field, a repeated key or a missing user fails", () => {
    expect(verifyMiniAppInitData(`${initData({ user: miniAppUser(7), auth_date: at })}&start_param=x`, BOT_TOKEN, now)).toEqual({ ok: false, reason: "bad_signature" });
    const repeated = `user=${encodeURIComponent(miniAppUser(8))}&${initData({ user: miniAppUser(7), auth_date: at })}`;
    expect(verifyMiniAppInitData(repeated, BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyMiniAppInitData(initData({ auth_date: at }), BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyMiniAppInitData(initData({ user: JSON.stringify({ id: "7" }), auth_date: at }), BOT_TOKEN, now)).toEqual({ ok: false, reason: "malformed" });
    expect(verifyMiniAppInitData(initData({ user: miniAppUser(7), auth_date: at + 120 }), BOT_TOKEN, now)).toEqual({ ok: false, reason: "expired" });
    expect(verifyMiniAppInitData(initData({ user: miniAppUser(7), auth_date: at - MINI_APP_MAX_AGE_S }), BOT_TOKEN, now)).toMatchObject({ ok: true, telegramId: 7 });
  });
});

describe("web sessions", () => {
  test("a login link works once and then gives a session", () => {
    const { services, alice } = world();
    const { token } = services.webSessions.createLoginLink(alice.id, null);
    const s = services.webSessions.redeemLoginLink(token);
    expect(s).not.toBeNull();
    expect(services.webSessions.authenticate(s!.session!.sessionToken)?.accountId).toBe(alice.id);
    expect(services.webSessions.redeemLoginLink(token)).toBeNull();
  });

  test("a login link expires, and a new one replaces the old", () => {
    const { services, clock, alice } = world();
    const first = services.webSessions.createLoginLink(alice.id, null).token;
    const second = services.webSessions.createLoginLink(alice.id, null).token;
    expect(services.webSessions.redeemLoginLink(first)).toBeNull();
    clock.now += LOGIN_LINK_TTL_MS + 1;
    expect(services.webSessions.redeemLoginLink(second)).toBeNull();
  });

  test("only hashes are stored", () => {
    const { services, db, alice } = world();
    const { token } = services.webSessions.createLoginLink(alice.id, null);
    const { sessionToken } = services.webSessions.redeemLoginLink(token)!.session!;
    const stored = JSON.stringify(db.query("SELECT * FROM web_sessions").all()) + JSON.stringify(db.query("SELECT * FROM web_login_links").all());
    expect(stored).not.toContain(token);
    expect(stored).not.toContain(sessionToken);
  });

  test("sessions slide while used and expire when idle", () => {
    const { services, clock, alice } = world();
    const { sessionToken } = services.webSessions.createSession(alice.id, null);
    clock.now += SESSION_TTL_MS - HOUR_MS;
    expect(services.webSessions.authenticate(sessionToken)).not.toBeNull(); // renews
    clock.now += SESSION_TTL_MS - HOUR_MS;
    expect(services.webSessions.authenticate(sessionToken)).not.toBeNull(); // still alive thanks to the renewal
    clock.now += SESSION_TTL_MS + 1;
    expect(services.webSessions.authenticate(sessionToken)).toBeNull();
  });

  test("a session in use every day still ends 90 days after its sign-in", () => {
    const { services, clock, alice } = world();
    const { sessionToken, expiresAt } = services.webSessions.createSession(alice.id, null);
    expect(expiresAt).toBe(clock.now + SESSION_MAX_MS); // the cookie lasts as long
    const day = 24 * HOUR_MS;
    for (let i = 1; i < SESSION_MAX_MS / day; i += 1) {
      clock.now += day;
      expect(services.webSessions.authenticate(sessionToken)).not.toBeNull();
    }
    clock.now += day;
    expect(services.webSessions.authenticate(sessionToken)).toBeNull();
  });

  test("a confirmation never moves back, nor into the future", () => {
    const { services, clock, alice } = world();
    const { sessionToken } = services.webSessions.createSession(alice.id, null);
    const at = () => services.webSessions.authenticate(sessionToken)!.verifiedAt;
    const signedInAt = clock.now;
    const hash = services.webSessions.tokenHash(sessionToken);
    services.webSessions.confirm(hash, { at: signedInAt - HOUR_MS });
    expect(at()).toBe(signedInAt);
    clock.now += HOUR_MS;
    services.webSessions.confirm(hash, { at: clock.now + HOUR_MS });
    expect(at()).toBe(clock.now);
  });

  test("revoke, revokeAll, prune and account deletion end sessions", () => {
    const { services, clock, alice, bob } = world();
    const a = services.webSessions.createSession(alice.id, null).sessionToken;
    const a2 = services.webSessions.createSession(alice.id, null).sessionToken;
    const b = services.webSessions.createSession(bob.id, null).sessionToken;
    services.webSessions.revoke(a);
    expect(services.webSessions.authenticate(a)).toBeNull();
    expect(services.webSessions.authenticate(a2)).not.toBeNull();
    services.webSessions.revokeAll(alice.id);
    expect(services.webSessions.authenticate(a2)).toBeNull();
    clock.now += SESSION_TTL_MS + 1;
    expect(services.webSessions.prune()).toBe(1);
    const c = services.webSessions.createSession(bob.id, null).sessionToken;
    services.accounts.delete(bob.id);
    expect(services.webSessions.authenticate(c)).toBeNull();
    expect(services.webSessions.authenticate(b)).toBeNull();
  });

  test("garbage tokens are just unknown", () => {
    const { services } = world();
    expect(services.webSessions.authenticate("nope")).toBeNull();
    expect(services.webSessions.authenticate("")).toBeNull();
  });
});

describe("API: sharing a pikakutsu from the Mini App", () => {
  test("the bot prepares a card for the member's Telegram login: the invite's preview and a button into the Mini App", async () => {
    const prepared: { user: number; result: any }[] = [];
    const { call, alice, bob, telegramCookie } = world({
      botMiniApp: () => true,
      prepareMessage: async (user, result) => (prepared.push({ user, result }), "prep-1"),
    });
    const cookie = telegramCookie(alice.id, 1);
    const group = (await (await call("POST", "/api/groups", { cookie, body: { name: "Sauna & co" } })).json()) as { id: string };
    expect((await call("POST", `/api/groups/${group.id}/jams/${"0".repeat(16)}/share`, { cookie })).status).toBe(404); // no such jam
    const started = (await (await call("POST", `/api/groups/${group.id}/jams`, { cookie, body: { hours: 3 } })).json()) as { jams: { code: string; ref: string }[] };
    const { code, ref } = started.jams[0]!;

    const res = await call("POST", `/api/groups/${group.id}/jams/${ref}/share`, { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "prep-1" });
    const { user, result } = prepared[0]!;
    expect(user).toBe(1);
    expect(result.id).toMatch(/^share-[0-9a-f]{16}$/); // the bot's inline handler skips these
    expect(result.title).toBe("Pikakutsu ryhmään Sauna & co");
    expect(result.input_message_content.message_text).toContain("<b>Sauna &amp; co</b>");
    expect(result.input_message_content.link_preview_options).toEqual({ url: `${ORIGIN}/liity/${code}`, prefer_large_media: true });
    expect(result.reply_markup.inline_keyboard).toEqual([[{ text: "Liity ryhmään", url: `https://t.me/kili_bot?startapp=j_${code}` }]]);

    // Not a member: as for a group that doesn't exist.
    expect((await call("POST", `/api/groups/${group.id}/jams/${ref}/share`, { cookie: telegramCookie(bob.id, 2) })).status).toBe(404);
    // A member who may not invite: they aren't shown the link, so they can't share it either.
    expect((await call("POST", "/api/jam/join", { cookie: telegramCookie(bob.id, 2), body: { code } })).status).toBe(200);
    expect((await call("POST", `/api/groups/${group.id}/jams/${ref}/share`, { cookie: telegramCookie(bob.id, 2) })).status).toBe(403);
    expect(prepared).toHaveLength(1);
  });

  test("without a Main Mini App the button opens the invite on the site", async () => {
    const prepared: any[] = [];
    const { call, alice, telegramCookie } = world({ prepareMessage: async (_u, result) => (prepared.push(result), "prep-2") });
    const cookie = telegramCookie(alice.id, 1);
    const group = (await (await call("POST", "/api/groups", { cookie, body: { name: "Mökki" } })).json()) as { id: string };
    const { code, ref } = ((await (await call("POST", `/api/groups/${group.id}/jams`, { cookie, body: { hours: null } })).json()) as { jams: { code: string; ref: string }[] }).jams[0]!;
    expect((await call("POST", `/api/groups/${group.id}/jams/${ref}/share`, { cookie })).status).toBe(200);
    expect(prepared[0].reply_markup.inline_keyboard[0][0].url).toBe(`${ORIGIN}/liity/${code}`);
  });
});

describe("API: sharing a chart from the Mini App", () => {
  test("the bot uploads the picture for the person's Telegram login and prepares it as a photo", async () => {
    const uploads: { user: number; png: Uint8Array }[] = [];
    const prepared: { user: number; result: any }[] = [];
    const { call, alice, bob, telegramCookie, cookieOf, services } = world({
      uploadPhoto: async (user, png) => (uploads.push({ user, png }), "file-1"),
      prepareMessage: async (user, result) => (prepared.push({ user, result }), "prep-chart"),
    });
    const cookie = telegramCookie(alice.id, 1);
    expect(await (await call("POST", "/api/chart/share", { cookie })).json()).toEqual({ error: "nothing_to_draw" });
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });

    const res = await call("POST", "/api/chart/share", { cookie });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "prep-chart" });
    expect(uploads[0]!.user).toBe(1);
    expect([...uploads[0]!.png.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]); // "PNG"
    const { user, result } = prepared[0]!;
    expect(user).toBe(1);
    expect(result).toMatchObject({ type: "photo", photo_file_id: "file-1", parse_mode: "HTML" });
    expect(result.id).toMatch(/^share-[0-9a-f]{16}$/); // the bot's inline handler skips these
    expect(result.caption).toContain("alice");

    // A group's chart: members only.
    const group = (await (await call("POST", "/api/groups", { cookie, body: { name: "Mökki" } })).json()) as { id: string };
    expect((await call("POST", `/api/groups/${group.id}/chart/share`, { cookie })).status).toBe(200);
    expect((await call("POST", `/api/groups/${group.id}/chart/share`, { cookie: telegramCookie(bob.id, 2) })).status).toBe(404);
    // An account without a Telegram login has nobody to prepare it for.
    const web = services.accounts.upsert("web-only", { name: "web", weight: 70, height: 170, gender: "mies" }).profile;
    services.drinks.add(web.id, 10000, "Olut");
    expect(await (await call("POST", "/api/chart/share", { cookie: cookieOf(web.id) })).json()).toEqual({ error: "no_telegram" });
  });

  test("when Telegram refuses the upload (the bot may not message them), it says so and prepares nothing", async () => {
    const prepared: unknown[] = [];
    const { call, alice, telegramCookie } = world({ uploadPhoto: async () => null, prepareMessage: async (_u, r) => (prepared.push(r), "x") });
    const cookie = telegramCookie(alice.id, 1);
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    expect(await (await call("POST", "/api/chart/share", { cookie })).json()).toEqual({ error: "telegram_failed" });
    expect(prepared).toEqual([]);
    // The page then downloads it instead.
    const { url, fileName } = (await (await call("POST", "/api/chart.png", { cookie })).json()) as { url: string; fileName: string };
    expect(fileName).toBe("kuvaaja.png");
    expect((await call("GET", url.slice(ORIGIN.length))).headers.get("content-type")).toBe("image/png");
  });
});

describe("API: sign-in", () => {
  test("Telegram login creates a session cookie with safe flags", async () => {
    const { telegramLogin, clock } = world();
    const res = await telegramLogin(signed({ id: 1, first_name: "Alice", auth_date: Math.floor(clock.now / 1000) }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-kili=[\w-]{40,};/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(cookie).toContain(flag);
    expect(cookie).not.toContain("Domain");
  });

  test("an unregistered Telegram user gets a sign-up, not a session", async () => {
    const { telegramLogin, clock } = world();
    const res = await telegramLogin(signed({ id: 999, auth_date: Math.floor(clock.now / 1000) }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_registered" });
    const cookies = res.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toStartWith("__Host-kili-signup=");
  });

  test("a forged or expired Telegram login is refused", async () => {
    const { telegramLogin, clock } = world();
    const forged = await telegramLogin({ ...signed({ id: 1, auth_date: Math.floor(clock.now / 1000) }), id: 2 });
    expect(forged.status).toBe(400);
    const old = await telegramLogin(signed({ id: 1, auth_date: Math.floor(clock.now / 1000) - 3600 }));
    expect(old.status).toBe(401);
  });

  test("a Telegram login works only in the browser that started it, and once", async () => {
    const { call, clock } = world();
    const user = signed({ id: 1, first_name: "Alice", auth_date: Math.floor(clock.now / 1000) });
    const start = async () => {
      const res = await call("POST", "/api/auth/telegram/start");
      expect(res.headers.get("set-cookie")).toMatch(/^__Host-kili-telegram=[\w-]{40,};.*HttpOnly; SameSite=Lax/);
      return { cookie: res.headers.get("set-cookie")!.split(";")[0]!, state: ((await res.json()) as { state: string }).state };
    };
    const login = (cookie: string | undefined, body: unknown) => call("POST", "/api/auth/telegram", { cookie, body });
    const refused = async (res: Response) => {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_state" });
      expect(res.headers.get("set-cookie")).toBeNull();
    };
    const [a, b] = [await start(), await start()];
    await refused(await login(undefined, user)); // the signed fields alone, as in a link someone sent
    await refused(await login(undefined, { state: a.state, user })); // another browser
    await refused(await login(a.cookie, { state: b.state, user })); // another visit's state
    await refused(await login(a.cookie, { state: a.state, user })); // that try used the visit up
    expect((await login(b.cookie, { state: b.state, user })).status).toBe(200);
    await refused(await login(b.cookie, { state: b.state, user }));
    const late = await start();
    clock.now += 11 * MINUTE_MS;
    await refused(await login(late.cookie, { state: late.state, user: signed({ id: 1, auth_date: Math.floor(clock.now / 1000) }) }));
  });

  test("Mini App launch data signs in, and a launch already signed in keeps its session", async () => {
    const { call, clock, services, alice, bob, telegramCookie } = world();
    const now = Math.floor(clock.now / 1000);
    const res = await call("POST", "/api/auth/telegram/miniapp", { body: { initData: initData({ user: miniAppUser(1), auth_date: now, query_id: "AAE" }) } });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-kili=[\w-]{40,};/);
    expect(services.webSessions.count(alice.id)).toBe(1);

    // Opened again in the same webview: the same login's session stays, nothing new is made.
    const again = await call("POST", "/api/auth/telegram/miniapp", { cookie: cookie.split(";")[0], body: { initData: initData({ user: miniAppUser(1), auth_date: now }) } });
    expect(again.status).toBe(200);
    expect(again.headers.getSetCookie().filter((c) => c.startsWith("__Host-kili="))).toEqual([]);
    expect(services.webSessions.count(alice.id)).toBe(1);

    // Telegram signed the launch then, so it confirms the session as of then: an old launch replayed doesn't.
    const verifiedAt = () => services.webSessions.authenticate(cookie.split(";")[0]!.split("=")[1]!)!.verifiedAt;
    clock.now += 20 * MINUTE_MS;
    const webview = again.headers.getSetCookie().find((c) => c.startsWith("__Host-kili-launch="))!.split(";")[0]!;
    const relaunch = (auth_date: number) => call("POST", "/api/auth/telegram/miniapp", { cookie: `${webview}; ${cookie.split(";")[0]}`, body: { initData: initData({ user: miniAppUser(1), auth_date }) } });
    expect((await relaunch(now)).status).toBe(200);
    expect(verifiedAt()).toBe(now * 1000);
    expect((await call("GET", "/api/account/gdpr-export", { cookie: cookie.split(";")[0] })).status).toBe(403);
    await relaunch(now + 20 * 60);
    expect(verifiedAt()).toBe((now + 20 * 60) * 1000);
    expect((await call("GET", "/api/account/gdpr-export", { cookie: cookie.split(";")[0] })).status).toBe(200);
    clock.now -= 20 * MINUTE_MS;

    // Signed in as Bob in that webview, Alice's launch signs Bob out and Alice in.
    const bobs = telegramCookie(bob.id, 2);
    const switched = await call("POST", "/api/auth/telegram/miniapp", { cookie: bobs, body: { initData: initData({ user: miniAppUser(1), auth_date: now, query_id: "AAF" }) } });
    expect(switched.status).toBe(200);
    expect(switched.headers.get("set-cookie")).toMatch(/^__Host-kili=/);
    expect(services.webSessions.authenticate(bobs.split("=")[1]!)).toBeNull();

    // Someone without an account opening it there signs Alice out rather than seeing her data.
    const alices = telegramCookie(alice.id, 1);
    const stranger = await call("POST", "/api/auth/telegram/miniapp", { cookie: alices, body: { initData: initData({ user: miniAppUser(999), auth_date: now }) } });
    expect(stranger.status).toBe(404);
    expect(stranger.headers.get("set-cookie")).toMatch(/^__Host-kili=;/);
    expect(services.webSessions.authenticate(alices.split("=")[1]!)).toBeNull();
  });

  test("someone without an account creates one in the Mini App, named by Telegram", async () => {
    const { call, clock, services } = world();
    const now = Math.floor(clock.now / 1000);
    const user = JSON.stringify({ id: 555, first_name: "Matti", last_name: "M", username: "mattim", allows_write_to_pm: false });
    const launch = await call("POST", "/api/auth/telegram/miniapp", { body: { initData: initData({ user, auth_date: now }) } });
    expect(launch.status).toBe(404);
    const ticket = launch.headers.getSetCookie().find((c) => c.startsWith("__Host-kili-signup="))!.split(";")[0]!;
    expect((await call("GET", "/api/auth/signup", { cookie: ticket })).status).toBe(200);
    expect(await (await call("GET", "/api/auth/signup", { cookie: ticket })).json()).toEqual({ method: "telegram", name: "mattim" });

    // No name field: the account takes Telegram's, as the bot does.
    const res = await call("POST", "/api/auth/signup", { cookie: ticket, body: { weight: 80, height: 180, gender: "mies", acceptTerms: true } });
    expect(res.status).toBe(200);
    const accountId = services.identities.accountOf(services.identities.key(tg(555)))!;
    expect(services.accounts.get(accountId)).toMatchObject({ name: "mattim", fullName: "Matti M", weight: 80 });
    expect(services.identities.contacts(accountId)).toEqual([{ platform: "telegram", address: "555" }]);
    // The page loaded again after that (the same launch), and the next launch, are signed straight in.
    const webview = launch.headers.getSetCookie().find((c) => c.startsWith("__Host-kili-launch="))!.split(";")[0]!;
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith("__Host-kili="))!.split(";")[0]!;
    for (const [cookies, query_id] of [[`${webview}; ${cookie}`, undefined], [cookie, "next"]] as const) {
      const again = await call("POST", "/api/auth/telegram/miniapp", { cookie: cookies, body: { initData: initData({ user, auth_date: now, ...(query_id && { query_id }) }) } });
      expect(again.status).toBe(200);
    }
  });

  test("a Mini App launch works again only in the webview that used it", async () => {
    const { call, clock, services, alice } = world();
    const now = Math.floor(clock.now / 1000);
    const data = initData({ user: miniAppUser(1), auth_date: now });
    const post = (cookie?: string) => call("POST", "/api/auth/telegram/miniapp", { cookie, body: { initData: data } });
    const cookieIn = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))!.split(";")[0]!;
    const first = await post();
    expect(first.status).toBe(200);
    const webview = cookieIn(first, "__Host-kili-launch");
    expect(first.headers.getSetCookie().find((c) => c.startsWith(webview))).toMatch(/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure$/);

    // A copy of it elsewhere, with nothing, with a made-up cookie or signed in as someone else.
    for (const cookie of [undefined, `__Host-kili-launch=${"x".repeat(43)}`, cookieIn(first, "__Host-kili")]) {
      const copy = await post(cookie);
      expect(copy.status).toBe(401);
      expect(await copy.json()).toEqual({ error: "expired" });
      expect(copy.headers.getSetCookie()).toEqual([]);
    }
    expect(services.webSessions.count(alice.id)).toBe(1);

    // The same webview, its session kept, lost or ended.
    expect((await post(`${webview}; ${cookieIn(first, "__Host-kili")}`)).status).toBe(200);
    expect(services.webSessions.count(alice.id)).toBe(1);
    expect((await post(webview)).status).toBe(200);

    // Another launch there keeps the webview's key, so either page can be loaded again.
    const later = await call("POST", "/api/auth/telegram/miniapp", { cookie: webview, body: { initData: initData({ user: miniAppUser(1), auth_date: now, query_id: "B" }) } });
    expect(cookieIn(later, "__Host-kili-launch")).toBe(webview);
    expect((await post(webview)).status).toBe(200);
  });

  test("Telegram's login page's result signs in once, whoever started the visit", async () => {
    const { telegramLogin, clock, services, alice } = world();
    const user = signed({ id: 1, first_name: "Alice", auth_date: Math.floor(clock.now / 1000) });
    expect((await telegramLogin(user)).status).toBe(200);
    const copy = await telegramLogin(user); // on a visit of the thief's own
    expect(copy.status).toBe(401);
    expect(await copy.json()).toEqual({ error: "expired" });
    expect(services.webSessions.count(alice.id)).toBe(1);
    // Signing in again gives a new one.
    clock.now += 1000;
    expect((await telegramLogin(signed({ id: 1, first_name: "Alice", auth_date: Math.floor(clock.now / 1000) }))).status).toBe(200);
  });

  test("Mini App launch data: unregistered, forged, other bot's, expired and malformed", async () => {
    const { call, clock } = world();
    const now = Math.floor(clock.now / 1000);
    const post = (data: unknown) => call("POST", "/api/auth/telegram/miniapp", { body: { initData: data } });
    const unknown = await post(initData({ user: miniAppUser(999), auth_date: now }));
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "not_registered" });
    const forged = initData({ user: miniAppUser(2), auth_date: now }).replace(encodeURIComponent(miniAppUser(2)), encodeURIComponent(miniAppUser(1)));
    expect((await post(forged)).status).toBe(400);
    expect((await post(initData({ user: miniAppUser(1), auth_date: now }, "456:OTHER"))).status).toBe(400);
    expect((await post(initData({ user: miniAppUser(1), auth_date: now - MINI_APP_MAX_AGE_S - 1 }))).status).toBe(401);
    expect((await post(42)).status).toBe(400);
    expect((await post("x".repeat(5000))).status).toBe(400);
  });

  test("login links from /web redeem once", async () => {
    const { call, services, alice } = world();
    const { token } = services.webSessions.createLoginLink(alice.id, null);
    const ok = await call("POST", "/api/auth/link", { body: { token } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toContain("__Host-kili=");
    const again = await call("POST", "/api/auth/link", { body: { token } });
    expect(again.status).toBe(401);
  });

  test("a login link used where someone is signed in: the same account's session is confirmed, another's ends", async () => {
    const { call, clock, services, alice, bob, telegramCookie } = world();
    const cookie = telegramCookie(alice.id, 1);
    const count = () => services.webSessions.count(alice.id);
    const exports = (c: string) => call("GET", "/api/account/gdpr-export", { cookie: c }).then((r) => r.status);
    const use = (accountId: string) => call("POST", "/api/auth/link", { cookie, body: { token: services.webSessions.createLoginLink(accountId, null).token } });
    clock.now += 11 * 60_000;
    expect(await exports(cookie)).toBe(403); // the sign-in is over ten minutes old
    const same = await use(alice.id);
    expect(same.status).toBe(200);
    expect(same.headers.get("set-cookie")).toBeNull();
    expect(count()).toBe(1);
    expect(await exports(cookie)).toBe(200);

    const other = await use(bob.id);
    expect(count()).toBe(0);
    expect(await exports(cookie)).toBe(401);
    const bobs = other.headers.get("set-cookie")!.split(";")[0]!;
    expect(((await (await call("GET", "/api/me", { cookie: bobs })).json()) as { name: string }).name).toBe("bob");
    // A used or made-up link leaves the session here as it is.
    expect((await call("POST", "/api/auth/link", { cookie: bobs, body: { token: "x" } })).status).toBe(401);
    expect(await exports(bobs)).toBe(200);
  });

  test("a suspended account can sign in with a link and get its data", async () => {
    const { call, services, alice } = world();
    services.restrictions.set(alice.id, "all", null);
    const res = await call("POST", "/api/auth/link", { body: { token: services.webSessions.createLoginLink(alice.id, null).token } });
    const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    expect((await call("GET", "/api/account/gdpr-export", { cookie })).status).toBe(200);
  });

  test("a login link says whose it is without being used up", async () => {
    const { call, clock, services, alice } = world();
    const { token } = services.webSessions.createLoginLink(alice.id, null);
    const info = () => call("POST", "/api/auth/link/info", { body: { token } });
    const res = await info();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "alice" });
    expect(res.headers.get("set-cookie")).toBeNull();
    expect((await call("POST", "/api/auth/link", { body: { token } })).status).toBe(200);
    expect((await info()).status).toBe(401); // used
    expect((await call("POST", "/api/auth/link/info", { body: { token: "x" } })).status).toBe(401);
    const later = services.webSessions.createLoginLink(alice.id, null).token;
    clock.now += LOGIN_LINK_TTL_MS + 1;
    expect((await call("POST", "/api/auth/link/info", { body: { token: later } })).status).toBe(401);
  });

  test("sign-in attempts are rate limited per address", async () => {
    const { call } = world();
    let last = 0;
    for (let i = 0; i < 61; i += 1) last = (await call("POST", "/api/auth/link", { body: { token: "x" }, ip: "9.9.9.9" })).status;
    expect(last).toBe(429);
    expect((await call("POST", "/api/auth/link", { body: { token: "x" }, ip: "8.8.8.8" })).status).toBe(401);
  });

  test("logout ends the session", async () => {
    const { call, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect((await call("GET", "/api/me", { cookie })).status).toBe(200);
    const out = await call("POST", "/api/auth/logout", { cookie });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("GET", "/api/me", { cookie })).status).toBe(401);
  });

  test("logging out everywhere ends every session of the account, and no one else's", async () => {
    const { call, alice, bob, cookieOf } = world();
    const phone = cookieOf(alice.id);
    const laptop = cookieOf(alice.id);
    const other = cookieOf(bob.id);
    expect(await (await call("GET", "/api/auth/sessions", { cookie: phone })).json()).toEqual({ count: 2 });

    const out = await call("POST", "/api/auth/logout-all", { cookie: phone });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true, sessions: 2 });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call("GET", "/api/me", { cookie: phone })).status).toBe(401);
    expect((await call("GET", "/api/me", { cookie: laptop })).status).toBe(401);
    expect((await call("GET", "/api/me", { cookie: other })).status).toBe(200);
  });

  test("logging out everywhere ends the account's own screen links and held downloads, not its groups' screens", async () => {
    const { services, call, alice, bob, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const group = services.groups.createWeb(alice.id, "Mökki");
    if (group === "limit") throw new Error("limit");
    const link = (target: { accountId: string } | { groupId: string }, by: string) => {
      const made = services.screens.create(target, by);
      if (made === "limit") throw new Error("limit");
      return made.token;
    };
    const [own, groups, others] = [link({ accountId: alice.id }, alice.id), link({ groupId: group.id }, alice.id), link({ accountId: bob.id }, bob.id)];
    const told: string[] = [];
    services.bus.subscribe((change) => void (change.screenHash && told.push(change.screenHash)));
    const { url } = (await (await call("POST", "/api/account/gdpr-export", { cookie })).json()) as { url: string };
    const file = new URL(url).pathname;
    expect((await call("GET", file)).status).toBe(200);
    const hash = services.screens.authenticate(own)!.hash;

    expect((await call("POST", "/api/auth/logout-all", { cookie })).status).toBe(200);
    expect(services.screens.authenticate(own)).toBeNull();
    expect(told).toEqual([hash]); // an open screen stops at once
    expect(services.screens.authenticate(groups)).not.toBeNull();
    expect(services.screens.authenticate(others)).not.toBeNull();
    expect((await call("GET", file)).status).toBe(404);
  });

  test("logging out everywhere needs a session and the CSRF checks", async () => {
    const { call, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect((await call("POST", "/api/auth/logout-all", { cookie, csrf: false })).status).toBe(403);
    expect((await call("POST", "/api/auth/logout-all", { cookie, origin: "https://evil.test" })).status).toBe(403);
    expect((await call("POST", "/api/auth/logout-all")).status).toBe(401);
    expect((await call("GET", "/api/me", { cookie })).status).toBe(200);
  });
});

describe("API: admin", () => {
  test("linked sign-in methods inherit admin access from the account's ADMIN_IDS Telegram login", async () => {
    const { call, alice, bob, services, cookieOf, telegramCookie } = world({ adminIds: [1] });
    const admin = telegramCookie(alice.id, 1);
    expect(((await (await call("GET", "/api/me", { cookie: admin })).json()) as any).admin).toBe(true);
    expect((await call("GET", "/api/admin", { cookie: admin })).status).toBe(200);

    const google = { platform: "google", platformUserId: "google-account" } as const;
    expect(services.identities.link(alice.id, google)).toBe("ok");
    const googleSession = cookieOf(alice.id, services.identities.key(google));
    expect(((await (await call("GET", "/api/me", { cookie: googleSession })).json()) as any).admin).toBe(true);
    expect((await call("GET", "/api/admin", { cookie: googleSession })).status).toBe(200);

    // Not admins: another user, a session without a linked login, and no session.
    for (const cookie of [telegramCookie(bob.id, 2), cookieOf(alice.id)]) {
      expect(((await (await call("GET", "/api/me", { cookie })).json()) as any).admin).toBe(false);
      expect((await call("GET", "/api/admin", { cookie })).status).toBe(404);
      expect((await call("DELETE", "/api/admin/products/4006381333931", { cookie })).status).toBe(404);
    }
    expect((await call("GET", "/api/admin")).status).toBe(401);
  });

  test("a session whose admin login now belongs to another account is not an admin", async () => {
    const { call, bob, services } = world({ adminIds: [1] });
    const forged = `__Host-kili=${services.webSessions.createSession(bob.id, services.identities.key(tg(1))).sessionToken}`;
    expect((await call("GET", "/api/admin", { cookie: forged })).status).toBe(404);
  });

  test("with no ADMIN_IDS nobody is an admin", async () => {
    const { call, alice, telegramCookie } = world();
    expect((await call("GET", "/api/admin", { cookie: telegramCookie(alice.id, 1) })).status).toBe(404);
  });

  test("shows the numbers and lets an admin remove any user-added product", async () => {
    const { call, alice, bob, services, telegramCookie } = world({ adminIds: [1] });
    const cookie = telegramCookie(alice.id, 1);
    services.drinks.add(bob.id, findPreset("b33a")!.mg, "beer", { kcal: 120 });
    services.stats.recordCommand("start");
    services.stats.recordCommand("start");
    services.stats.recordCommand("juoma");
    const saved = services.customProducts.save({ ean: "4006381333931", kind: "olut", name: "Bob's lager", sizeL: 0.33, abv: 4.7, kcal100: null }, bob.id, false);
    expect(saved.ok).toBe(true);
    for (const value of [0.4, 0.3]) {
      services.calibration.add(bob.id, bob, { measuredAt: services.deps.now(), value, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
    }

    const trends = (await (await call("GET", `/api/admin/trends?from=${services.deps.now() - 29 * 86_400_000}`, { cookie })).json()) as any;
    expect(trends.timed.at).toHaveLength(30);
    expect([trends.timed.counts.drinks.at(-1), trends.timed.counts.users.at(-1)]).toEqual([1, 2]);
    expect((await call("GET", "/api/admin/trends", { cookie })).status).toBe(200);
    for (const bad of ["from=x", "from=-1", "from=5&to=5", `from=${services.deps.now() + 1000}`]) expect((await call("GET", `/api/admin/trends?${bad}`, { cookie })).status).toBe(400);

    const view = (await (await call("GET", "/api/admin", { cookie })).json()) as any;
    expect(view.bot).toMatchObject({
      users: 2,
      usersByLocale: { fi: 0, en: 0, sv: 0, none: 2 },
      newUsers7: 2,
      activeUsers7: 1,
      drinks: 1,
      drinks24h: 1,
      drinks7: 1,
      drinks30: 1,
      favorites: 0,
      calibrationReadings: 2,
      calibrationAccounts: 1,
      identityPlatforms: [{ platform: "telegram", count: 2, only: 2, web30: 1 }],
      distributions: {
        drinksPerActiveUser30: { average: 1, median: 1, sampleSize: 1 },
        membersPerGroup: { average: 0, median: 0, sampleSize: 0 },
      },
      commandUsage: [
        { name: "start", count: 2 },
        { name: "juoma", count: 1 },
      ],
    });
    expect(view.bot.dailyActivity).toHaveLength(30);
    expect(view.bot.dailyActivity.at(-1)).toEqual({ day: "2026-11-06", drinks: 1, newUsers: 2, newGroups: { telegram: 0, discord: 0, web: 0 } });
    expect(view.bot.dailyActivity[0]).toMatchObject({ drinks: 0, newUsers: 0 });
    expect(view.bot.hourlyActivity).toHaveLength(72);
    expect(view.bot.hourlyActivity.at(-1)).toMatchObject({ drinks: 1, newUsers: 2 });
    expect(view.bot.hourlyActivity[0]).toMatchObject({ drinks: 0, newUsers: 0 });
    const sheets = adminExportSheets(view);
    expect(sheets.map((sheet) => sheet.name)).toEqual(["Yhteenveto", "Tuntikehitys", "Päiväkehitys", "Komennot", "Kirjautumistavat", "Jakaumat"]);
    const workbookData = JSON.stringify(sheets);
    expect(workbookData).not.toContain("bob");
    expect(workbookData).not.toContain("Bob's lager");
    expect(workbookData).not.toContain("4006381333931");
    const csv = adminCsv(view);
    expect(csv).toContain("Juomakirjaukset");
    expect(csv).toContain("/start");
    expect(csv).toContain("Päiväkehitys,Uudet ryhmät,2026-11-06,Discord,0,ryhmää");
    expect(csv).not.toContain("bob");
    expect(csv).not.toContain("Bob's lager");
    expect(csv).not.toContain("4006381333931");
    // In English, for an admin whose site is in English: the same tables, other words.
    expect(adminExportSheets(view, "en").map((sheet) => sheet.name)).toEqual(["Summary", "Hourly", "Daily", "Commands", "Sign-in methods", "Distributions"]);
    const csvEn = adminCsv(view, "en");
    expect(csvEn.split("\r\n")[0]).toBe("\uFEFFTable,Metric,Day,Category,Value,Unit");
    expect(csvEn).toContain("Drinks logged");
    expect(csvEn).not.toMatch(/[äöÄÖ]/);
    expect(view.bot.top).toEqual([1]);
    expect(JSON.stringify(view.bot)).not.toContain("bob");
    expect(view.web).toMatchObject({ sessions: 1, accounts: 1, activeAccounts7: 1, sessions7: 1 });
    expect(view.customProducts.total).toBe(1);
    expect(view.customProducts.items[0]).toMatchObject({ ean: "4006381333931", name: "Bob's lager", orphan: false });

    expect((await call("DELETE", "/api/admin/products/4006381333931", { cookie, csrf: false })).status).toBe(403);
    expect((await call("DELETE", "/api/admin/products/4006381333931", { cookie })).status).toBe(200);
    expect(services.customProducts.get("4006381333931")).toBeNull();
    expect((await call("DELETE", "/api/admin/products/4006381333931", { cookie })).status).toBe(404);
  });

  test("breaks the accounts down by sign-in method", async () => {
    const { call, alice, bob, services, telegramCookie, cookieOf, clock } = world({ adminIds: [1] });
    const google = { platform: "google", platformUserId: "g-bob" } as const;
    expect(services.identities.link(bob.id, google)).toBe("ok");
    const github = { platform: "github", platformUserId: "h-bob" } as const;
    expect(services.identities.link(bob.id, github)).toBe("ok");
    // Bob used Google long ago and GitHub now, in two browsers: one account all the same.
    cookieOf(bob.id, services.identities.key(google));
    clock.now += 31 * 24 * 3600_000;
    cookieOf(bob.id, services.identities.key(github));
    cookieOf(bob.id, services.identities.key(github));

    const view = (await (await call("GET", "/api/admin", { cookie: telegramCookie(alice.id, 1) })).json()) as any;
    expect(view.bot.identityPlatforms).toEqual([
      { platform: "telegram", count: 2, only: 1, web30: 1 },
      { platform: "github", count: 1, only: 0, web30: 1 },
      { platform: "google", count: 1, only: 0, web30: 0 },
    ]);
    expect(adminExportSheets(view)[4]!.rows[1]).toEqual(["github", 1, 50, 0, 1]);
    expect(adminCsv(view)).toContain("Ainoa kirjautumistapa");
  });

  test("shows the most logged drinks by name only, once enough accounts have logged them", async () => {
    const { call, alice, bob, services, telegramCookie } = world({ adminIds: [1] });
    const carol = services.accounts.register(tg(3), { name: "carol", weight: 60, height: 165, gender: "nainen" }).profile;
    const now = services.deps.now();
    const log = (id: string, description: string, n = 1, at = now) => {
      for (let i = 0; i < n; i++) services.drinks.add(id, 14_000, description, { at: at - i * 60_000 });
    };
    // Sizes count together; Alice's own drink, however often she has it, never shows.
    log(alice.id, "🍺 Karhu 4,6 (33 cl)", 2);
    log(bob.id, "🍺 Karhu 4,6 (50 cl)");
    log(carol.id, "🍺 Karhu 4,6 (33 cl)");
    log(alice.id, "Mikon synttärikalja", 9);
    // Two accounts in the last 30 days, a third long ago: only all time.
    log(alice.id, "Lonkero", 1);
    log(bob.id, "Lonkero", 1);
    log(carol.id, "Lonkero", 1, now - 60 * 24 * 3600_000);

    const view = (await (await call("GET", "/api/admin", { cookie: telegramCookie(alice.id, 1) })).json()) as any;
    expect(view.bot.topDrinks).toEqual({
      minAccounts: 3,
      last30: [{ name: "🍺 Karhu 4,6", drinks: 4, accounts: 3 }],
      total: [
        { name: "🍺 Karhu 4,6", drinks: 4, accounts: 3 },
        { name: "Lonkero", drinks: 3, accounts: 3 },
      ],
    });
    expect(JSON.stringify(view.bot)).not.toContain("synttäri");
  });

  test("an admin can verify someone who adds good products, which lifts their limit", async () => {
    const toAdmins: string[] = [];
    const toUsers: [string, string][] = [];
    const { call, alice, bob, services, telegramCookie, cookieOf } = world({
      adminIds: [1],
      barcodes: new Barcodes({ url: "https://api.test", fetch: (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch }), // knows no codes
      notifyAdmins: async (html) => void toAdmins.push(html),
      messageAccount: async (id, html) => (toUsers.push([id, html]), true),
    });
    const cookie = telegramCookie(alice.id, 1);
    const ean = (i: number) => {
      const body = `400638${String(1_000_000 + i).slice(1)}`;
      const sum = [...body].reduce((s, d, k) => s + Number(d) * (k % 2 ? 3 : 1), 0);
      return body + ((10 - (sum % 10)) % 10);
    };
    const add = (i: number, by = bob.id) => services.customProducts.save({ ean: ean(i), kind: "olut", name: `Olut ${i}`, sizeL: 0.33, abv: 4.7, kcal100: null }, by, false);
    const adders = async () => ((await (await call("GET", "/api/admin", { cookie })).json()) as any).adders;

    // Listed only near the limit (but their products still say who added them)
    for (let i = 0; i < ADDERS_SHOWN_FROM - 1; i++) expect(add(i).ok).toBe(true);
    expect((await adders()).items).toEqual([]);
    const early = (await (await call("GET", "/api/admin", { cookie })).json()) as any;
    expect(early.customProducts.items[0]).toMatchObject({ adderName: "bob", adderRef: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(early.adders.shownFrom).toBe(ADDERS_SHOWN_FROM);
    expect(add(ADDERS_SHOWN_FROM - 1).ok).toBe(true);
    expect((await adders()).items.map((a: any) => a.name)).toEqual(["bob"]);
    expect(add(1000, alice.id).ok).toBe(true); // alice has one: not listed

    for (let i = ADDERS_SHOWN_FROM; i < PRODUCTS_PER_ACCOUNT; i++) expect(add(i).ok).toBe(true);
    expect(add(PRODUCTS_PER_ACCOUNT)).toEqual({ ok: false, reason: "too_many" });
    services.customProducts.report(ean(0), alice.id, "väärä prosentti");

    // Hitting the limit on the website tells the admins, once a day however often it's retried
    const beer = { kind: "olut", name: "Yksi liikaa", sizeL: 0.33, abv: 4.7 };
    for (let i = 0; i < 2; i++) {
      const over = await call("PUT", `/api/barcodes/${ean(500)}/product`, { cookie: cookieOf(bob.id), body: beer });
      expect([over.status, ((await over.json()) as any).error]).toEqual([409, "too_many_products"]);
    }
    expect(toAdmins).toHaveLength(1);
    expect(toAdmins[0]).toContain("<b>bob</b> yritti lisätä");
    expect(toAdmins[0]).toContain(`${ORIGIN}/admin`);

    const before = await adders();
    expect(before.limit).toBe(PRODUCTS_PER_ACCOUNT);
    expect(before.items).toEqual([{ ref: expect.stringMatching(/^[0-9a-f]{16}$/), name: "bob", fullName: null, products: PRODUCTS_PER_ACCOUNT, openReports: 1, lastAddedAt: expect.any(Number), trusted: false }]);
    expect(JSON.stringify(before)).not.toContain(bob.id); // a handle, not the account id
    const ref = before.items[0].ref;
    const view = (await (await call("GET", "/api/admin", { cookie })).json()) as any;
    expect(view.customProducts.items.filter((p: any) => p.adderName === "bob").every((p: any) => p.adderRef === ref)).toBe(true);

    // Only admins, only for real adders, and only same-origin
    expect((await call("PUT", `/api/admin/adders/${ref}`, { cookie: cookieOf(bob.id), body: { trusted: true } })).status).toBe(404);
    expect((await call("PUT", `/api/admin/adders/${ref}`, { cookie, body: { trusted: true }, csrf: false })).status).toBe(403);
    expect((await call("PUT", `/api/admin/adders/${"0".repeat(16)}`, { cookie, body: { trusted: true } })).status).toBe(404);
    expect((await call("PUT", `/api/admin/adders/${ref}`, { cookie, body: { trusted: "yes" } })).status).toBe(400);

    const verified = await call("PUT", `/api/admin/adders/${ref}`, { cookie, body: { trusted: true } });
    expect(await verified.json()).toEqual({ ok: true, notified: true });
    expect(toUsers).toEqual([[bob.id, expect.stringContaining("Tunnuksesi on vahvistettu")]]);
    // Already verified: not told again
    expect(await (await call("PUT", `/api/admin/adders/${ref}`, { cookie, body: { trusted: true } })).json()).toEqual({ ok: true, notified: false });
    expect(toUsers).toHaveLength(1);
    expect((await adders()).items[0].trusted).toBe(true);
    expect(add(PRODUCTS_PER_ACCOUNT)).toMatchObject({ ok: true, created: true });

    // Taken back: the limit applies again (they keep what they added)
    expect((await call("PUT", `/api/admin/adders/${ref}`, { cookie, body: { trusted: false } })).status).toBe(200);
    expect(toUsers).toHaveLength(1); // taking it back sends nothing
    expect(add(PRODUCTS_PER_ACCOUNT + 1)).toEqual({ ok: false, reason: "too_many" });
    expect((await adders()).items[0]).toMatchObject({ trusted: false, products: PRODUCTS_PER_ACCOUNT + 1 });

    // A verified adder stays listed whatever their count, so it can be taken back
    const aliceRef = view.customProducts.items.find((p: any) => p.adderName === "alice").adderRef;
    expect((await call("PUT", `/api/admin/adders/${aliceRef}`, { cookie, body: { trusted: true } })).status).toBe(200);
    expect((await adders()).items.map((a: any) => [a.name, a.trusted])).toEqual([["bob", false], ["alice", true]]);
    services.customProducts.setTrusted(alice.id, false);

    // Verified, then the account is deleted: nothing about them is left
    services.customProducts.setTrusted(bob.id, true);
    services.accounts.delete(bob.id);
    expect((await adders()).items).toEqual([]);
    expect(services.deps.db.query("SELECT count(*) AS n FROM trusted_product_adders").get()).toEqual({ n: 0 });
  });
});

describe("API: request checks", () => {
  test("state-changing requests need our origin and the custom header", async () => {
    const { call, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const body = { kind: "preset", id: "b33a" };
    expect((await call("POST", "/api/drinks", { cookie, body, origin: "https://evil.test" })).status).toBe(403);
    expect((await call("POST", "/api/drinks", { cookie, body, origin: null })).status).toBe(403);
    expect((await call("POST", "/api/drinks", { cookie, body, csrf: false })).status).toBe(403);
    expect((await call("POST", "/api/drinks", { cookie, body })).status).toBe(201);
  });

  test("a drink sent again with its key (the site's offline outbox) is logged once", async () => {
    const { call, alice, bob, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    const at = services.deps.now() - 30 * 60_000; // tapped half an hour ago, sent now
    const body = { kind: "repeat", at, key: "0f8c1a52-7d3e-4b9a-9d2c-1e5f6a7b8c9d" };
    services.drinks.add(alice.id, 12_000, "Karhu", { at: at - 60 * 60_000 });
    const first = await call("POST", "/api/drinks", { cookie, body });
    expect(first.status).toBe(201);
    const again = await call("POST", "/api/drinks", { cookie, body });
    expect(again.status).toBe(200);
    const [a, b] = [(await first.json()) as { id: number; createdAt: number }, (await again.json()) as { id: number }];
    expect(b.id).toBe(a.id);
    expect(a.createdAt).toBe(at);
    expect(services.drinks.since(alice.id, 0)).toHaveLength(2);
    // sent several times at once (a timed-out send still on its way while the outbox sends it again, two tabs): one drink
    const burst = { kind: "repeat", key: "7c1d9e40-2b6a-4f8e-a3c5-0d9b8e7f6a51" };
    const answers = await Promise.all(Array.from({ length: 5 }, () => call("POST", "/api/drinks", { cookie, body: burst })));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(await Promise.all(answers.map(async (r) => ((await r.json()) as { id: number }).id))).size).toBe(1);
    expect(services.drinks.since(alice.id, 0)).toHaveLength(3);
    // another account's drink with the same key is its own
    services.drinks.add(bob.id, 12_000, "Karhu", { at: at - 60 * 60_000 });
    expect((await call("POST", "/api/drinks", { cookie: cookieOf(bob.id), body })).status).toBe(201);
    // a key that isn't one of ours
    expect((await call("POST", "/api/drinks", { cookie, body: { ...body, key: "short" } })).status).toBe(400);
    expect((await call("POST", "/api/drinks", { cookie, body: { ...body, key: 42 } })).status).toBe(400);
    // /api/me names the account to its own browser, the same each time
    const me = (await (await call("GET", "/api/me", { cookie })).json()) as { outboxTag?: string };
    const other = (await (await call("GET", "/api/me", { cookie: cookieOf(bob.id) })).json()) as { outboxTag?: string };
    expect(me.outboxTag).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(me.outboxTag).not.toBe(other.outboxTag);
  });

  test("sign-in is covered by the origin check too (login CSRF)", async () => {
    const { call } = world();
    expect((await call("POST", "/api/auth/link", { body: { token: "x" }, origin: "https://evil.test" })).status).toBe(403);
  });

  test("data needs a session", async () => {
    const { call } = world();
    for (const path of ["/api/me", "/api/dashboard", "/api/products?q=karhu"]) expect((await call("GET", path)).status).toBe(401);
    expect((await call("GET", "/api/me", { cookie: "__Host-kili=forged" })).status).toBe(401);
    expect((await call("GET", "/api/config")).status).toBe(200); // public
  });

  test("oversized or malformed bodies are rejected", async () => {
    const { call, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "custom", pad: "x".repeat(10_000) } })).status).toBe(400);
    expect((await call("POST", "/api/drinks", { cookie, body: [1, 2] })).status).toBe(400);
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "nonsense" } })).status).toBe(400);
  });

  test("unknown routes are 404 JSON", async () => {
    const { call, alice, cookieOf } = world();
    const res = await call("GET", "/api/nope", { cookie: cookieOf(alice.id) });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});

describe("API: drinks", () => {
  test("presets, custom drinks and repeat are logged like the bot logs them", async () => {
    const { call, services, alice, bob, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const preset = findPreset("b33a")!;

    const a = await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    expect(await a.json()).toMatchObject({ description: preset.name, alcoholMg: preset.mg, kcal: preset.kcal });

    const b = await call("POST", "/api/drinks", { cookie, body: { kind: "custom", cl: 33, percent: 5.1 } });
    expect(await b.json()).toMatchObject({ description: "Oma juoma - 33cl 5.1%", kcal: null });

    // What the repeat button says it will log.
    expect(((await (await call("GET", "/api/drinks/last", { cookie })).json()) as any).drink).toMatchObject({ description: "Oma juoma - 33cl 5.1%" });
    expect(await (await call("GET", "/api/drinks/last", { cookie: cookieOf(bob.id) })).json()).toEqual({ drink: null });

    const c = await call("POST", "/api/drinks", { cookie, body: { kind: "repeat" } });
    expect(await c.json()).toMatchObject({ description: "Oma juoma - 33cl 5.1%" });
    expect(services.drinks.since(alice.id, 0)).toHaveLength(3);
  });

  test("invalid presets and amounts are refused", async () => {
    const { call, services, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "nope" } })).status).toBe(404);
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "repeat" } })).status).toBe(404);
    for (const bad of [{ cl: 0, percent: 5 }, { cl: -3, percent: 5 }, { cl: 33, percent: 0 }, { cl: 33, percent: 100 }, { cl: 500, percent: 5 }, { cl: "33", percent: 5 }, { cl: Number.NaN, percent: 5 }]) {
      const res = await call("POST", "/api/drinks", { cookie, body: { kind: "custom", ...bad } });
      expect([400, 422]).toContain(res.status);
    }
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "custom", cl: 200, percent: 95 } })).status).toBe(422); // more than a bottle of strong wine
    expect(services.drinks.since(alice.id, 0)).toHaveLength(0);
  });

  test("undo removes the latest; delete removes only your own drink", async () => {
    const { call, services, alice, bob, cookieOf } = world();
    const mine = services.drinks.add(alice.id, 10_000, "a");
    const latest = services.drinks.add(alice.id, 10_000, "b", { at: services.deps.now() + 1000 });
    const bobs = services.drinks.add(bob.id, 10_000, "c");
    const cookie = cookieOf(alice.id);

    expect((await call("DELETE", `/api/drinks/${bobs.id}`, { cookie })).status).toBe(404);
    expect(services.drinks.get(bob.id, bobs.id)).not.toBeNull();

    expect(await (await call("POST", "/api/drinks/undo", { cookie })).json()).toMatchObject({ id: latest.id });
    expect((await call("DELETE", `/api/drinks/${mine.id}`, { cookie })).status).toBe(200);
    expect((await call("DELETE", `/api/drinks/${mine.id}`, { cookie })).status).toBe(404);
    expect((await call("POST", "/api/drinks/undo", { cookie })).status).toBe(404);
  });

  test("you only ever see and change your own account", async () => {
    const { call, services, alice, bob, cookieOf } = world();
    services.drinks.add(bob.id, 20_000, "bob's beer");
    const res = await call("GET", "/api/dashboard", { cookie: cookieOf(alice.id) });
    const d = (await res.json()) as any;
    expect(d.me.name).toBe("alice");
    expect(d.session.drinks).toHaveLength(0);
    expect(JSON.stringify(d)).not.toContain("bob");
    // an account id in the request is ignored
    await call("POST", "/api/drinks", { cookie: cookieOf(alice.id), body: { kind: "preset", id: "b33a", accountId: bob.id, userId: bob.id } });
    expect(services.drinks.since(bob.id, 0)).toHaveLength(1);
  });
});

describe("API: logbook", () => {
  test("filters by time and description, pages newest first, and totals the whole range", async () => {
    const { call, services, clock, alice, bob, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const t0 = clock.now - 10 * 24 * HOUR_MS;
    // Two evenings ten days ago and one today, plus one of Bob's that must never show.
    const old1 = services.drinks.add(alice.id, 10_000, "Karhu III 0,33 l", { at: t0, kcal: 100 });
    const old2 = services.drinks.add(alice.id, 10_000, "Karhu III 0,33 l", { at: t0 + HOUR_MS, kcal: 100 });
    const today1 = services.drinks.add(alice.id, 20_000, "Oma juoma - 4cl 40%", { at: clock.now - HOUR_MS });
    const today2 = services.drinks.add(alice.id, 10_000, "Lonkero 100%_x", { at: clock.now - MINUTE_MS, kcal: 150 });
    services.drinks.add(bob.id, 10_000, "Karhu III 0,33 l", { at: clock.now });

    const all = (await (await call("GET", "/api/drinks", { cookie })).json()) as any;
    expect(all.drinks.map((d: any) => d.id)).toEqual([today2.id, today1.id, old2.id, old1.id]);
    expect(all.totals).toMatchObject({ count: 4, kcal: 350, unknownKcal: 1, sessions: 2 });
    expect(all.totals.standardDrinks).toBeCloseTo(all.drinks.reduce((s: number, d: any) => s + d.standardDrinks, 0), 10);
    expect(all.next).toBeNull();

    // from is inclusive, to exclusive
    const recent = (await (await call("GET", `/api/drinks?from=${today1.createdAt}`, { cookie })).json()) as any;
    expect(recent.drinks.map((d: any) => d.id)).toEqual([today2.id, today1.id]);
    const older = (await (await call("GET", `/api/drinks?to=${today1.createdAt}`, { cookie })).json()) as any;
    expect(older.drinks.map((d: any) => d.id)).toEqual([old2.id, old1.id]);
    expect(older.totals).toMatchObject({ count: 2, sessions: 1 });

    // Search is a substring, case-insensitive, and % and _ are literal.
    const karhu = (await (await call("GET", "/api/drinks?q=KARHU", { cookie })).json()) as any;
    expect(karhu.totals.count).toBe(2);
    expect(((await (await call("GET", "/api/drinks?q=100%25_", { cookie })).json()) as any).drinks.map((d: any) => d.id)).toEqual([today2.id]);
    expect(((await (await call("GET", "/api/drinks?q=a%25r", { cookie })).json()) as any).totals.count).toBe(0); // not K-a-r-hu

    // Pages: limit, then the cursor continues where the last one ended; totals stay whole.
    const p1 = (await (await call("GET", "/api/drinks?limit=3", { cookie })).json()) as any;
    expect(p1.drinks).toHaveLength(3);
    expect(p1.totals.count).toBe(4);
    expect(p1.next).toBe(`${old2.createdAt}.${old2.id}`);
    const p2 = (await (await call("GET", `/api/drinks?limit=3&before=${p1.next}`, { cookie })).json()) as any;
    expect(p2.drinks.map((d: any) => d.id)).toEqual([old1.id]);
    expect(p2.next).toBeNull();
  });

  test("drinks logged in the same millisecond page without gaps or repeats", async () => {
    const { call, services, clock, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const ids = ["a", "b", "c", "d", "e"].map((x) => services.drinks.add(alice.id, 10_000, x, { at: clock.now }).id);
    const seen: number[] = [];
    let before = "";
    for (let i = 0; i < 5; i += 1) {
      const page = (await (await call("GET", `/api/drinks?limit=2${before ? `&before=${before}` : ""}`, { cookie })).json()) as any;
      seen.push(...page.drinks.map((d: any) => d.id));
      if (!page.next) break;
      before = page.next;
    }
    expect(seen).toEqual([...ids].reverse());
  });

  test("each night comes whole, whatever part of it matches or is on the page", async () => {
    const { call, services, clock, alice, bob, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const t0 = clock.now - 10 * 24 * HOUR_MS;
    const mg = findPreset("b50")!.mg;
    // One night whose beers are 7 h apart, with a cider between them, and a night two days later.
    const first = services.drinks.add(alice.id, mg, "Karhu", { at: t0, kcal: 200 });
    services.drinks.add(alice.id, mg, "Siideri", { at: t0 + 4 * HOUR_MS });
    const last = services.drinks.add(alice.id, mg, "Karhu", { at: t0 + 7 * HOUR_MS, kcal: 200 });
    const later = services.drinks.add(alice.id, mg, "Karhu", { at: t0 + 48 * HOUR_MS, kcal: 200 });
    services.drinks.add(bob.id, mg, "Karhu", { at: t0 + HOUR_MS });
    const get = async (q: string) => (await (await call("GET", `/api/drinks${q}`, { cookie })).json()) as any;

    const night = { start: first.createdAt, end: last.createdAt, count: 3, kcal: 400 };
    const searched = await get("?q=karhu");
    expect(searched.drinks).toHaveLength(3);
    expect(searched.nights).toHaveLength(2);
    expect(searched.nights[0]).toMatchObject({ start: later.createdAt, end: later.createdAt, count: 1 });
    expect(searched.nights[1]).toMatchObject(night);
    // cut by the range, and by the page
    expect((await get(`?from=${last.createdAt}&to=${last.createdAt + 1}`)).nights).toEqual([searched.nights[1]]);
    expect((await get("?limit=2")).nights).toEqual(searched.nights);
    expect((await get("?q=nothing")).nights).toEqual([]);
    // the peak is the one its curve shows
    for (const n of searched.nights) {
      const chart = (await (await call("GET", `/api/drinks/chart?from=${n.start}&to=${n.end}`, { cookie })).json()) as any;
      expect(n.peak).toBeGreaterThan(0);
      expect(n.peak).toBe(chart.lines[0].peak);
    }
  });

  test("a drink moves to another time, never ahead of the clock, and only your own", async () => {
    const { call, services, clock, alice, bob, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const mine = services.drinks.add(alice.id, 10_000, "a", { at: clock.now - HOUR_MS, kcal: 5 });
    const twin = services.drinks.add(alice.id, 10_000, "a", { at: clock.now - 2 * HOUR_MS });
    const bobs = services.drinks.add(bob.id, 10_000, "c", { at: clock.now });
    const move = (id: number, body: unknown) => call("PATCH", `/api/drinks/${id}`, { cookie, body });

    const at = clock.now - 30 * 24 * HOUR_MS; // further back than a new drink may be dated
    expect(await (await move(mine.id, { at })).json()).toMatchObject({ id: mine.id, description: "a", kcal: 5, createdAt: at });
    expect(services.drinks.get(alice.id, mine.id)!.createdAt).toBe(at);
    expect((await move(mine.id, { at })).status).toBe(200); // where it is already
    // onto an identical drink: a millisecond past it
    expect(await (await move(mine.id, { at: twin.createdAt })).json()).toMatchObject({ createdAt: twin.createdAt + 1 });

    for (const bad of [clock.now + 2 * MINUTE_MS, 0, -1, 1.5, "1", null]) expect((await move(mine.id, { at: bad })).status).toBe(422);
    expect((await move(mine.id, [])).status).toBe(400);
    expect((await move(bobs.id, { at })).status).toBe(404);
    expect(services.drinks.get(bob.id, bobs.id)!.createdAt).toBe(clock.now);
    expect((await call("PATCH", `/api/drinks/${mine.id}`, { body: { at } })).status).toBe(401);
  });

  test("a past session's curve has no forecast and ends at the last drink's burn-off", async () => {
    const { call, services, clock, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const a = services.drinks.add(alice.id, findPreset("b50")!.mg, "beer", { at: clock.now - 30 * 3_600_000 }).createdAt;
    const b = services.drinks.add(alice.id, findPreset("b50")!.mg, "beer", { at: clock.now - 29 * 3_600_000 }).createdAt;
    const res = await call("GET", `/api/drinks/chart?from=${a}&to=${b}`, { cookie });
    expect(res.status).toBe(200);
    const chart = (await res.json()) as any;
    expect(chart.history).toBe(true);
    expect(chart.now).toBe(chart.to);
    expect(chart.to).toBeLessThanOrEqual(clock.now + 3_600_000);
    expect(chart.lines).toHaveLength(1);
    expect(chart.lines[0].peak).toBeGreaterThan(0.1);
    for (const q of ["from=1", `from=${b}&to=${a}`, "from=x&to=2", `from=${a}&to=${a + 8 * 24 * 3_600_000}`]) {
      expect((await call("GET", `/api/drinks/chart?${q}`, { cookie })).status).toBe(400);
    }
    expect((await call("GET", `/api/drinks/chart?from=${a}&to=${b}`)).status).toBe(401);
  });

  test("bad parameters are refused and a session is needed", async () => {
    const { call, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    for (const q of ["from=abc", "to=-5", "from=1.5", "limit=x", "before=12", "before=a.b", "from=1e3"]) {
      expect((await call("GET", `/api/drinks?${q}`, { cookie })).status).toBe(400);
    }
    expect((await call("GET", "/api/drinks?limit=100000", { cookie })).status).toBe(200); // clamped
    expect((await call("GET", "/api/drinks")).status).toBe(401);
  });
});

describe("API: dashboard and profile", () => {
  test("shows the estimate, sober time, session and chart data", async () => {
    const { call, services, clock, alice, cookieOf } = world();
    services.drinks.add(alice.id, findPreset("b50")!.mg, "beer", { at: clock.now - 30 * MINUTE_MS, kcal: 200 });
    services.drinks.add(alice.id, findPreset("b50")!.mg, "beer 2", { at: clock.now - 10 * MINUTE_MS });
    const d = (await (await call("GET", "/api/dashboard", { cookie: cookieOf(alice.id) })).json()) as any;
    expect(d.now).toBe(clock.now);
    expect(d.permille).toBeCloseTo(services.drinks.ebac(alice.id).permilles, 10);
    expect(d.permille).toBeGreaterThan(0);
    expect(d.soberAt).toBeGreaterThan(clock.now);
    expect(d.session.drinks.map((x: any) => x.description)).toEqual(["beer", "beer 2"]);
    expect(d.session).toMatchObject({ kcal: 200, unknownKcal: 1 });
    expect(d.chart.lines).toHaveLength(1);
    expect(d.chart.lines[0].current).toBeCloseTo(d.permille, 2);
    expect(d.chart.lines[0].name).toBe("Alice A");
  });

  test("a sober user has no sober time and an empty chart", async () => {
    const { call, alice, cookieOf } = world();
    const d = (await (await call("GET", "/api/dashboard", { cookie: cookieOf(alice.id) })).json()) as any;
    expect(d.permille).toBe(0);
    expect(d.soberAt).toBeNull();
    expect(d.chart.lines).toEqual([]);
  });

  test("chart name and body data can be changed, validated as a whole", async () => {
    const { call, services, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    const ok = await call("PATCH", "/api/me", { cookie, body: { chartName: "username", weight: 72 } });
    expect(await ok.json()).toMatchObject({ chartName: "username", chartLabel: "alice", weight: 72 });
    const bad = await call("PATCH", "/api/me", { cookie, body: { weight: 75, height: 5 } });
    expect(bad.status).toBe(422);
    expect(services.accounts.get(alice.id)!.weight).toBe(72); // nothing from the failed request was applied
    for (const body of [{ weight: "80" }, { weight: 19 }, { gender: "x" }, { chartName: "other" }, { announcementMessages: "no" }]) {
      expect((await call("PATCH", "/api/me", { cookie, body })).status).toBe(422);
    }
  });

  test("announcement messages can be turned off and on", async () => {
    const { call, services, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect(await (await call("GET", "/api/me", { cookie })).json()).toMatchObject({ announcementMessages: true });
    expect(await (await call("PATCH", "/api/me", { cookie, body: { announcementMessages: false } })).json()).toMatchObject({ announcementMessages: false });
    expect(services.accounts.get(alice.id)!.announcementMessages).toBe(false);
    expect(await (await call("PATCH", "/api/me", { cookie, body: { announcementMessages: true } })).json()).toMatchObject({ announcementMessages: true });
  });
});

describe("API: language", () => {
  test("the account's language is changed through /api/me and its requests run in it", async () => {
    const { call, services, alice, cookieOf } = world();
    const cookie = cookieOf(alice.id);
    expect(await (await call("GET", "/api/me", { cookie })).json()).toMatchObject({ locale: "fi" });
    expect(await (await call("PATCH", "/api/me", { cookie, body: { locale: "en" } })).json()).toMatchObject({ locale: "en" });
    expect(services.accounts.get(alice.id)!.locale).toBe("en");
    expect((await call("PATCH", "/api/me", { cookie, body: { locale: "sv" } })).status).toBe(200);
    expect(services.accounts.get(alice.id)!.locale).toBe("sv");
    expect((await call("PATCH", "/api/me", { cookie, body: { locale: "de" } })).status).toBe(422);
    await call("PATCH", "/api/me", { cookie, body: { locale: "en" } });

    // A preset and a custom drink are saved by their names in the account's language, as the bots save them.
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "sid" } });
    expect(services.drinks.last(alice.id)!.description).toBe("Cider 33cl 4.7%");
    await call("POST", "/api/drinks", { cookie, body: { kind: "custom", cl: 4, percent: 40 } });
    expect(services.drinks.last(alice.id)!.description).toBe("Custom drink - 4cl 40%");
    // The calibration page's texts from the server too.
    const view = (await (await call("GET", "/api/calibration", { cookie })).json()) as any;
    expect(view.algorithms[0].description).toMatch(/^The original/);
    expect(view.research.text.join(" ").replace(/Bläkkiskili/g, "")).not.toMatch(/[äö]/);
  });

  test("a language chosen on the site reaches the bot's menu in the person's Telegram chat", async () => {
    const menus: [number, string][] = [];
    const { call, alice, bob, cookieOf, services } = world({ telegramMenu: async (id, locale) => void menus.push([id, locale]) });
    await call("PATCH", "/api/me", { cookie: cookieOf(alice.id), body: { locale: "en" } });
    await call("PATCH", "/api/me", { cookie: cookieOf(alice.id), body: { weight: 71 } }); // no language: nothing to do
    // Without a Telegram login there is no chat to set it in.
    services.identities.link(bob.id, { platform: "github", platformUserId: "9" });
    services.identities.unlink(bob.id, "telegram");
    await call("PATCH", "/api/me", { cookie: cookieOf(bob.id), body: { locale: "en" } });
    expect(menus).toEqual([[1, "en"]]);
  });

  test("the help, terms and privacy pages come in English with ?lang=en, Finnish otherwise", async () => {
    const { call } = world();
    const blocks = async (url: string) => ((await (await call("GET", url)).json()) as { blocks: { inline: { text: string }[] }[] }).blocks;
    const first = (b: { inline: { text: string }[] }[]) => b[0]!.inline[0]!.text;
    expect(first(await blocks("/api/docs/privacy?lang=en"))).toBe("Controller");
    expect(first(await blocks("/api/docs/privacy"))).toBe("Rekisterinpitäjä");
    expect(first(await blocks("/api/docs/privacy?lang=xx"))).toBe("Rekisterinpitäjä");
    for (const page of ["help", "terms", "privacy", "changelog"]) {
      const text = (await blocks(`/api/docs/${page}?lang=en`)).flatMap((b) => b.inline.map((i) => i.text)).join("");
      expect(text).not.toMatch(/[<>{}]/);
      expect(text).not.toMatch(/\b(ja|tai|että|kun|joka|voit)\b/); // no Finnish left in the English pages
    }
  });

  test("a sign-up from the website keeps the language it was made in", async () => {
    const { call, clock, services } = world();
    const now = Math.floor(clock.now / 1000);
    const user = JSON.stringify({ id: 556, first_name: "Jane", username: "jane" });
    const launch = await call("POST", "/api/auth/telegram/miniapp", { body: { initData: initData({ user, auth_date: now }) } });
    const ticket = launch.headers.getSetCookie().find((c) => c.startsWith("__Host-kili-signup="))!.split(";")[0]!;
    const body = { weight: 60, height: 165, gender: "nainen", acceptTerms: true, locale: "en" };
    expect((await call("POST", "/api/auth/signup", { cookie: ticket, body })).status).toBe(200);
    const accountId = services.identities.accountOf(services.identities.key(tg(556)))!;
    expect(services.accounts.get(accountId)!.locale).toBe("en");
  });
});

describe("API: catalogue", () => {
  test("search returns nothing while the catalogue is not loaded", async () => {
    const { call, alice, cookieOf } = world();
    expect(await (await call("GET", "/api/products?q=karhu", { cookie: cookieOf(alice.id) })).json()).toEqual({ products: [] });
  });

  test("the help, terms and privacy texts are public and come as blocks", async () => {
    const { call } = world();
    for (const page of ["help", "terms", "privacy", "changelog"]) {
      const res = await call("GET", `/api/docs/${page}`);
      expect(res.status).toBe(200);
      const { blocks } = (await res.json()) as { blocks: { type: string; inline: { text: string; href?: string }[] }[] };
      const text = blocks.flatMap((b) => b.inline.map((i) => i.text)).join("");
      expect(blocks.length).toBeGreaterThan(2);
      expect(text).not.toMatch(/[<>{}]/); // no markup or unfilled placeholders reach the browser
    }
    const privacy = (await (await call("GET", "/api/docs/privacy")).json()) as any;
    // The controller comes first, so every clipped copy still names them.
    expect(privacy.blocks[0]).toMatchObject({ type: "heading", inline: [{ text: "Rekisterinpitäjä" }] });
    expect(privacy.blocks.some((b: any) => b.type === "heading" && b.inline[0].text === "Mitä tietoja kerätään?")).toBe(true);
    expect(privacy.blocks.some((b: any) => b.type === "item")).toBe(true);
    const help = (await (await call("GET", "/api/docs/help")).json()) as any;
    expect(help.blocks.some((b: any) => b.type === "section")).toBe(true);
    // The site's own part first, without the bot's commands; those come under the bot's heading.
    const texts: string[] = help.blocks.map((b: any) => b.inline.map((i: any) => i.text).join(""));
    const bot = texts.indexOf("Telegram-botti");
    expect(texts[0]).toBe("Näin pääset alkuun");
    expect(bot).toBeGreaterThan(0);
    expect(texts.slice(0, bot).filter((x) => /(^|\s)\/[a-z]/.test(x))).toEqual([]);
    expect(texts.slice(bot).some((x) => x.includes("/jalkikellotus"))).toBe(true);
    // Links come from <a> and from bare URLs, and only http(s) ones.
    expect(help.blocks.flatMap((b: any) => b.inline).some((i: any) => i.href === "https://alkometriikka.fi")).toBe(true);
    expect((await call("GET", "/api/docs/nonsense")).status).toBe(404);
  });

  test("config lists the presets and the bot name", async () => {
    const { call } = world();
    const c = (await (await call("GET", "/api/config")).json()) as any;
    expect(c.botUsername).toBe("kili_bot");
    expect(c.botId).toBe(Number(BOT_TOKEN.split(":")[0]));
    expect(c.presets.find((p: any) => p.id === "b33a")).toMatchObject({ category: "miedot" });
  });
});

describe("API: product photos", () => {
  const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
  function photoWorld(answer: (url: string) => Response = () => new Response(WEBP, { headers: { "content-type": "image/webp" } })) {
    const requests: { url: string; init: RequestInit | undefined }[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return answer(String(input));
    }) as typeof fetch;
    const products = new Products();
    products.load(catalogJson());
    const w = world({ products, photos: new ProductPhotos({ fetch: fakeFetch }) });
    return { ...w, requests, cookie: w.cookieOf(w.alice.id) };
  }

  test("are fetched by the server with nothing about the visitor, and cached", async () => {
    const { call, cookie, requests } = photoWorld();
    const res = await call("GET", "/api/products/700022/photo", { cookie, ip: "9.9.9.9" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(WEBP);

    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe("https://images.alko.fi/images/t_products/cdn/700022/kuva.webp");
    const sent = JSON.stringify(requests[0]!.init);
    for (const leak of [cookie.split("=")[1]!, "9.9.9.9", ORIGIN, "cookie", "forwarded"]) expect(sent.toLowerCase()).not.toContain(leak.toLowerCase());
    expect(requests[0]!.init?.referrerPolicy).toBe("no-referrer");
    expect(requests[0]!.init?.credentials).toBe("omit");

    expect((await call("GET", "/api/products/700022/photo", { cookie })).status).toBe(200);
    expect(requests).toHaveLength(1); // from memory
  });

  test("only for catalogue products and signed-in visitors", async () => {
    const { call, cookie, requests } = photoWorld();
    expect((await call("GET", "/api/products/999999/photo", { cookie })).status).toBe(404);
    expect((await call("GET", "/api/products/..%2F..%2Fx/photo", { cookie })).status).toBe(404);
    expect((await call("GET", "/api/products/700022/photo")).status).toBe(401);
    expect(requests).toHaveLength(0);
  });

  test("a product without a photo is a 404 that is remembered; non-images are refused", async () => {
    const missing = photoWorld(() => new Response(null, { status: 400 }));
    expect((await missing.call("GET", "/api/products/700022/photo", { cookie: missing.cookie })).status).toBe(404);
    expect((await missing.call("GET", "/api/products/700022/photo", { cookie: missing.cookie })).status).toBe(404);
    expect(missing.requests).toHaveLength(1);

    const html = photoWorld(() => new Response("<script>alert(1)</script>", { headers: { "content-type": "text/html" } }));
    expect((await html.call("GET", "/api/products/700022/photo", { cookie: html.cookie })).status).toBe(502);
  });
});

describe("API: barcodes", () => {
  const BEER_EAN = "4006381333931"; // Karjala, in the catalogue's EAN column
  const WORKER_EAN = "96385074"; // not in the catalogue: the API Worker knows it (Karjala again)
  const ALCOHOL_FREE_EAN = "4006381334013"; // Karhu 0,0, which can't be logged
  const UNKNOWN_EAN = "4006381333948"; // Alko doesn't know it
  const GONE_EAN = "4006381333979"; // an Alko product no longer in the catalogue
  const LIMITED_EAN = "4006381333955";
  const DOWN_EAN = "4006381333962";
  const ADMIN_TG = 77;

  function barcodeWorld() {
    const requests: string[] = [];
    const notices: string[] = [];
    const fakeWorker = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      requests.push(url.pathname);
      const ean = url.pathname.split("/").pop()!;
      const id = { [ALCOHOL_FREE_EAN]: "700040", [WORKER_EAN]: "700004", [GONE_EAN]: "999999" }[ean];
      if (id) return new Response(JSON.stringify({ id }));
      if (ean === LIMITED_EAN) return new Response("{}", { status: 429 });
      if (ean === DOWN_EAN) return new Response("{}", { status: 502 });
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }) as typeof fetch;
    const products = new Products();
    products.load(catalogJson());
    const w = world({ products, barcodes: new Barcodes({ url: "https://api.test", fetch: fakeWorker }), adminIds: [ADMIN_TG], notifyAdmins: async (html) => void notices.push(html) });
    return { ...w, requests, notices, alice: w.cookieOf(w.alice.id), bob: w.cookieOf(w.bob.id), aliceId: w.alice.id, bobId: w.bob.id };
  }
  const beer = { kind: "olut", name: "Kaupan Olut", sizeL: 0.33, abv: 4.7, kcal100: 43 };

  test("are looked up like in the bot: the catalogue, then the Worker, which gets only the number", async () => {
    const { call, alice, requests } = barcodeWorld();
    expect(((await (await call("GET", "/api/config")).json()) as any).barcodes).toBe(true);

    const hit = await call("GET", `/api/barcodes/${BEER_EAN}`, { cookie: alice });
    expect(hit.status).toBe(200);
    const found = await hit.json();
    expect(found).toMatchObject({ status: "found", ean: BEER_EAN, custom: null, product: { id: "700004", photo: true } });
    expect(requests).toEqual([]);

    expect(await (await call("GET", `/api/barcodes/${WORKER_EAN}`, { cookie: alice })).json()).toMatchObject({ status: "found", product: { id: "700004" } });
    expect(requests).toEqual([`/gtin/${WORKER_EAN}`]);
  });

  test("other answers and errors", async () => {
    const { call, alice } = barcodeWorld();
    const get = async (ean: string) => {
      const res = await call("GET", `/api/barcodes/${ean}`, { cookie: alice });
      return { status: res.status, body: await res.json() };
    };
    expect(await get(UNKNOWN_EAN)).toEqual({ status: 200, body: { status: "unknown", ean: UNKNOWN_EAN } });
    expect(await get(GONE_EAN)).toEqual({ status: 200, body: { status: "gone", ean: GONE_EAN } });
    expect((await get(ALCOHOL_FREE_EAN)).body).toMatchObject({ status: "alcohol_free", ean: ALCOHOL_FREE_EAN });
    expect(await get(LIMITED_EAN)).toEqual({ status: 429, body: { error: "barcode_rate_limited" } });
    expect(await get(DOWN_EAN)).toEqual({ status: 503, body: { error: "barcode_unavailable" } });
    expect(await get("4006381333932")).toEqual({ status: 422, body: { error: "invalid_barcode" } }); // bad checksum
    expect(await get("123")).toEqual({ status: 422, body: { error: "invalid_barcode" } });
    expect((await call("GET", `/api/barcodes/${BEER_EAN}`)).status).toBe(401);
  });

  test("a user-added product opens for everyone, can be logged, and only its adder may change it", async () => {
    const { call, alice, bob, bobId, services } = barcodeWorld();
    const put = (cookie: string, body: unknown) => call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie, body });

    const made = await put(alice, beer);
    expect(made.status).toBe(201);
    const result = await made.json();
    expect(result).toMatchObject({ status: "found", ean: UNKNOWN_EAN, product: { id: `e${UNKNOWN_EAN}`, name: "Kaupan Olut", photo: false }, custom: { kind: "olut", sizeL: 0.33, kcal100: 43, canEdit: true } });

    const seen = await (await call("GET", `/api/barcodes/${UNKNOWN_EAN}`, { cookie: bob })).json() as any;
    expect(seen.custom.canEdit).toBe(false);
    const serving = seen.product.servings[0].key;
    const logged = await call("POST", "/api/drinks", { cookie: bob, body: { kind: "product", productId: `e${UNKNOWN_EAN}`, serving } });
    expect(logged.status).toBe(201);
    expect(((await logged.json()) as any).description).toContain("Kaupan Olut");
    expect(services.drinks.last(bobId)!.productId).toBeNull(); // only Alko numbers go into product_id

    expect((await put(bob, { ...beer, name: "Bobin olut" })).status).toBe(403);
    expect((await call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: bob })).status).toBe(403);

    const edited = await put(alice, { ...beer, name: "Kaupan Olut IVA", kcal100: null });
    expect(edited.status).toBe(200);
    expect(((await edited.json()) as any).custom).toMatchObject({ name: "Kaupan Olut IVA", kcal100: null });

    expect((await call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: alice })).status).toBe(200);
    expect(await (await call("GET", `/api/barcodes/${UNKNOWN_EAN}`, { cookie: alice })).json()).toEqual({ status: "unknown", ean: UNKNOWN_EAN });
    expect((await call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: alice })).status).toBe(404);
  });

  test("admins may change anyone's product", async () => {
    const w = barcodeWorld();
    expect((await w.call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: w.bob, body: beer })).status).toBe(201);
    const admin = w.telegramCookie(w.aliceId, 1); // signed in with Telegram, but not an admin's id
    expect((await w.call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: admin })).status).toBe(403);

    const carol = w.services.accounts.register(tg(ADMIN_TG), { name: "carol", weight: 60, height: 165, gender: "nainen" }).profile;
    const adminCookie = w.telegramCookie(carol.id, ADMIN_TG);
    const seen = await (await w.call("GET", `/api/barcodes/${UNKNOWN_EAN}`, { cookie: adminCookie })).json() as any;
    expect(seen.custom.canEdit).toBe(true);
    expect((await w.call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: adminCookie })).status).toBe(200);
  });

  test("admins fix any product on the admin page, which never adds one", async () => {
    const w = barcodeWorld();
    const carol = w.services.accounts.register(tg(ADMIN_TG), { name: "carol", weight: 60, height: 165, gender: "nainen" }).profile;
    const admin = w.telegramCookie(carol.id, ADMIN_TG);
    const edit = (cookie: string, body: unknown, ean = UNKNOWN_EAN, csrf = true) => w.call("PUT", `/api/admin/products/${ean}`, { cookie, body, csrf });

    expect((await edit(admin, beer)).status).toBe(404); // nothing to fix yet: this route doesn't add
    expect(w.services.customProducts.get(UNKNOWN_EAN)).toBeNull();
    expect((await w.call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: w.bob, body: beer })).status).toBe(201);

    expect((await edit(w.alice, { ...beer, name: "x" })).status).toBe(404); // not an admin
    expect((await edit(admin, { ...beer, name: "x" }, UNKNOWN_EAN, false)).status).toBe(403);
    expect(((await (await edit(admin, { ...beer, abv: 0 })).json()) as any).error).toBe("invalid_abv");
    expect(((await (await edit(admin, { ...beer, name: "  " })).json()) as any).error).toBe("invalid_product_name");

    expect((await edit(admin, { ...beer, name: "Kaupan Olut IVA", abv: 5.5, kcal100: null })).status).toBe(200);
    const fixed = w.services.customProducts.get(UNKNOWN_EAN)!;
    expect(fixed).toMatchObject({ name: "Kaupan Olut IVA", abv: 5.5, kcal100: null, addedBy: w.bobId }); // still Bob's
    const view = (await (await w.call("GET", "/api/admin", { cookie: admin })).json()) as any;
    expect(view.customProducts.items[0]).toMatchObject({ name: "Kaupan Olut IVA", abv: 5.5 });
  });

  test("anyone can report an error in a user-added product; admins see and clear the reports", async () => {
    const w = barcodeWorld();
    const report = (cookie: string, message: unknown, ean = UNKNOWN_EAN) => w.call("POST", `/api/barcodes/${ean}/report`, { cookie, body: { message } });
    expect((await report(w.bob, "Väärä prosentti")).status).toBe(404); // no product yet
    expect((await w.call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: w.alice, body: beer })).status).toBe(201);

    expect(((await (await report(w.bob, "   ")).json()) as any).error).toBe("invalid_report");
    expect(((await (await report(w.bob, 5)).json()) as any).error).toBe("invalid_report");
    expect(((await (await report(w.bob, "x".repeat(301))).json()) as any).error).toBe("invalid_report");
    expect((await w.call("POST", `/api/barcodes/${UNKNOWN_EAN}/report`, { cookie: w.bob, body: { message: "x" }, csrf: false })).status).toBe(403);
    expect(w.notices).toEqual([]);

    expect((await report(w.bob, "Prosentti on <5,5>")).status).toBe(200);
    expect(w.notices.length).toBe(1);
    expect(w.notices[0]).toContain(`${ORIGIN}/admin`); // where what they wrote is read
    expect(w.notices[0]).not.toContain("5,5");
    expect(w.notices[0]).toContain("Kaupan Olut");
    expect(w.notices[0]).not.toContain("bob");
    expect((await report(w.bob, "Ja koko on 50 cl")).status).toBe(200); // replaces; no second notice
    expect(w.notices.length).toBe(1);

    const carol = w.services.accounts.register(tg(ADMIN_TG), { name: "carol", weight: 60, height: 165, gender: "nainen" }).profile;
    const admin = w.telegramCookie(carol.id, ADMIN_TG);
    const view = (await (await w.call("GET", "/api/admin", { cookie: admin })).json()) as any;
    expect(view.reported).toHaveLength(1);
    expect(view.reported[0]).toMatchObject({ ean: UNKNOWN_EAN, name: "Kaupan Olut", reports: [{ message: "Ja koko on 50 cl" }] });
    expect(JSON.stringify(view.reported)).not.toContain(w.bobId);

    // Only admins clear them.
    expect((await w.call("DELETE", `/api/admin/products/${UNKNOWN_EAN}/reports`, { cookie: w.bob })).status).toBe(404);
    expect((await w.call("DELETE", `/api/admin/products/${UNKNOWN_EAN}/reports`, { cookie: admin })).status).toBe(200);
    expect(((await (await w.call("GET", "/api/admin", { cookie: admin })).json()) as any).reported).toEqual([]);

    // Deleting the product takes its reports with it.
    await report(w.bob, "Taas väärin");
    expect((await w.call("DELETE", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: w.alice })).status).toBe(200);
    expect(w.services.customProducts.reported()).toEqual([]);
  });

  test("a report nobody handles is deleted after the time the privacy text gives", () => {
    const w = barcodeWorld();
    const products = w.services.customProducts;
    expect(products.save({ ...beer, ean: UNKNOWN_EAN } as Parameters<typeof products.save>[0], w.aliceId, false).ok).toBe(true);
    products.report(UNKNOWN_EAN, w.bobId, "Vanha");
    w.clock.now += DAY_MS;
    products.report(UNKNOWN_EAN, w.aliceId, "Uudempi");
    w.clock.now += (REPORT_KEEP_DAYS - 1) * DAY_MS;
    expect(products.pruneReports()).toBe(1);
    expect(products.reported().flatMap((p) => p.reports.map((r) => r.message))).toEqual(["Uudempi"]);
    for (const [locale, days] of [["fi", "käsittelee sen, enintään # päivää"], ["en", "handles it, for at most # days"], ["sv", "behandlar den, högst # dagar"]] as const) {
      expect(withLocale(locale, () => privacyHtml(testConfig()))).toContain(days.replace("#", String(REPORT_KEEP_DAYS)));
    }
  });

  test("one account can't flood the admins with reports", () => {
    const w = barcodeWorld();
    for (let i = 0; i < 21; i++) {
      const ean = String(40063813000 + i).padStart(12, "0");
      const sum = [...ean].reduce((s, d, j) => s + Number(d) * (j % 2 ? 3 : 1), 0);
      const full = ean + ((10 - (sum % 10)) % 10);
      expect(w.services.customProducts.save({ ...beer, kind: "olut", ean: full }, w.aliceId, false).ok).toBe(true);
      const r = w.services.customProducts.report(full, w.bobId, "väärin");
      expect(r.ok ? "ok" : r.reason).toBe(i < 20 ? "ok" : "too_many");
    }
  });

  test("products are validated, and barcodes Alko knows can't be given one", async () => {
    const { call, alice } = barcodeWorld();
    const put = async (body: unknown, ean = UNKNOWN_EAN) => {
      const res = await call("PUT", `/api/barcodes/${ean}/product`, { cookie: alice, body });
      return [res.status, ((await res.json()) as any).error];
    };
    expect(await put(beer, BEER_EAN)).toEqual([409, "in_catalogue"]);
    // Not only the catalogue: a request straight to the API can't hide what the Worker knows
    expect(await put(beer, WORKER_EAN)).toEqual([409, "in_catalogue"]);
    expect(await put(beer, ALCOHOL_FREE_EAN)).toEqual([409, "in_catalogue"]);
    expect(await put(beer, DOWN_EAN)).toEqual([503, "barcode_unavailable"]);
    expect((await put(beer, GONE_EAN))[0]).toBe(201); // discontinued at Alko: may be sold elsewhere
    expect(await put({ ...beer, kind: "mehu" })).toEqual([422, "invalid_kind"]);
    expect(await put({ ...beer, name: "   " })).toEqual([422, "invalid_product_name"]);
    expect(await put({ ...beer, name: "x".repeat(61) })).toEqual([422, "invalid_product_name"]);
    expect(await put({ ...beer, sizeL: 6 })).toEqual([422, "invalid_size"]);
    expect(await put({ ...beer, sizeL: "0.33" })).toEqual([422, "invalid_size"]);
    expect(await put({ ...beer, abv: 0.5 })).toEqual([422, "invalid_abv"]);
    expect(await put({ ...beer, kcal100: -1 })).toEqual([422, "invalid_kcal"]);
    expect((await call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: alice, body: beer, csrf: false })).status).toBe(403);
  });

  test("each account may add a limited number of products; admins any number", async () => {
    const w = barcodeWorld();
    const ean = (i: number) => {
      const body = `400638${String(1_000_000 + i).slice(1)}`; // 12 digits
      const sum = [...body].reduce((s, d, k) => s + Number(d) * (k % 2 ? 3 : 1), 0);
      return body + ((10 - (sum % 10)) % 10);
    };
    for (let i = 0; i < PRODUCTS_PER_ACCOUNT; i++) expect(w.services.customProducts.save({ ...beer, kind: "olut", ean: ean(i) }, w.aliceId, false).ok).toBe(true);
    const over = await w.call("PUT", `/api/barcodes/${ean(PRODUCTS_PER_ACCOUNT)}/product`, { cookie: w.alice, body: beer });
    expect([over.status, ((await over.json()) as any).error]).toEqual([409, "too_many_products"]);
    // Changing one of them is still fine, and so is adding for an admin
    expect((await w.call("PUT", `/api/barcodes/${ean(0)}/product`, { cookie: w.alice, body: { ...beer, name: "Uusi nimi" } })).status).toBe(200);
    expect(w.services.customProducts.save({ ...beer, kind: "olut", ean: ean(PRODUCTS_PER_ACCOUNT) }, w.aliceId, true).ok).toBe(true);
  });

  test("are off without the catalogue and the Worker", async () => {
    const w = world();
    expect(((await (await w.call("GET", "/api/config")).json()) as any).barcodes).toBe(false);
    const res = await w.call("GET", `/api/barcodes/${BEER_EAN}`, { cookie: w.cookieOf(w.alice.id) });
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error).toBe("barcodes_off");
  });

  test("lookups have their own rate limit, since the Worker's is shared", async () => {
    const { call, alice } = barcodeWorld();
    for (let i = 0; i < 30; i++) expect((await call("GET", `/api/barcodes/${BEER_EAN}`, { cookie: alice })).status).toBe(200);
    expect((await call("GET", `/api/barcodes/${BEER_EAN}`, { cookie: alice })).status).toBe(429);
  });
});

describe("static site", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });
  // root/dist is the build; root/secret.txt is next to it and must never be served.
  function site(html = "<html><body><script>window.x=1</script></body></html>") {
    const root = mkdtempSync(join(tmpdir(), "kili-web-"));
    roots.push(root);
    const dir = join(root, "dist");
    mkdirSync(join(dir, "_app", "immutable"), { recursive: true });
    writeFileSync(join(dir, "index.html"), html);
    writeFileSync(join(dir, "_app", "immutable", "a.js"), "export {}");
    writeFileSync(join(dir, "service-worker.js"), "");
    writeFileSync(join(dir, "manifest.webmanifest"), "{}");
    writeFileSync(join(root, "secret.txt"), "top secret");
    return { dir, site: new StaticSite(dir) };
  }

  test("serves files, falls back to the app for routes and sets security headers", async () => {
    const { site: s } = site();
    const page = await s.serve("/groups/abc");
    expect(await page.text()).toContain("window.x=1");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self' 'sha256-");
    // The barcode scanner: its WebAssembly decoder compiles, and our own pages may use the camera.
    expect(page.headers.get("content-security-policy")).toMatch(/script-src [^;]*'wasm-unsafe-eval'/);
    expect(page.headers.get("content-security-policy")).not.toContain("'unsafe-eval'");
    expect(page.headers.get("permissions-policy")).toContain("camera=(self)");
    expect(page.headers.get("content-security-policy")).not.toContain("unsafe-inline");
    // No style attributes at all: the build takes SvelteKit's route announcer's out.
    expect(page.headers.get("content-security-policy")).toContain("style-src 'self';");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("content-security-policy")).not.toContain("alko"); // photos come through /api
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("strict-transport-security")).toBe("max-age=31536000");

    const asset = await s.serve("/_app/immutable/a.js");
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect((await s.serve("/missing.js")).status).toBe(404);
    // PWA: a new service worker is noticed on the next visit; the manifest has its own type.
    expect((await s.serve("/service-worker.js")).headers.get("cache-control")).toBe("no-cache");
    expect((await s.serve("/manifest.webmanifest")).headers.get("content-type")).toContain("application/manifest+json");
  });

  test("/.well-known answers 404 for what is not there, never the app", async () => {
    const { dir, site: s } = site();
    mkdirSync(join(dir, ".well-known"));
    writeFileSync(join(dir, ".well-known", "security.txt"), "Contact: x");
    expect(await (await s.serve("/.well-known/security.txt")).text()).toBe("Contact: x");
    for (const p of ["/.well-known/change-password", "/.well-known/passkey-endpoints", "/.well-known/missing.json"]) {
      expect((await s.serve(p)).status).toBe(404);
    }
  });

  test("a development server's installed app has a label in its name", async () => {
    const { dir } = site('<html><head><meta name="apple-mobile-web-app-title" content="Bläkkiskili" /></head><body></body></html>');
    writeFileSync(join(dir, "manifest.webmanifest"), JSON.stringify({ name: "Bläkkiskili", short_name: "Bläkkiskili", display: "standalone" }));
    const dev = new StaticSite(dir, undefined, undefined, false, "DEV");
    const manifest = await dev.serve("/manifest.webmanifest");
    expect(manifest.headers.get("content-type")).toContain("application/manifest+json");
    expect(await manifest.json()).toEqual({ name: "Bläkkiskili DEV", short_name: "Kili DEV", display: "standalone" });
    expect(await (await dev.serve("/")).text()).toContain('content="Kili DEV"');
    // production: as built
    expect(((await (await new StaticSite(dir).serve("/manifest.webmanifest")).json()) as { name: string }).name).toBe("Bläkkiskili");
    expect(await (await new StaticSite(dir).serve("/")).text()).toContain('content="Bläkkiskili"');
  });

  test("only the Mini App's entry page may be framed, and only by Telegram Web", async () => {
    const { site: s } = site();
    const ancestors = async (path: string) => /frame-ancestors ([^;]+)/.exec((await s.serve(path)).headers.get("content-security-policy") ?? "")?.[1];
    expect(await ancestors("/tg")).toBe("https://web.telegram.org");
    for (const path of ["/", "/tg/x", "/tgx", "/settings", "/login"]) expect(await ancestors(path)).toBe("'none'");
  });

  test("no page may load Telegram's widget (sign-in is a redirect)", async () => {
    const { site: s } = site();
    for (const p of ["/login", "/"]) {
      const csp = (await s.serve(p)).headers.get("content-security-policy")!;
      expect(csp).not.toContain("telegram");
      expect(csp).toContain("frame-src 'none'");
      expect(csp).not.toContain("'unsafe-eval'");
    }
  });

  test("path traversal never leaves the build directory", async () => {
    const { site: s } = site();
    expect(await (await s.serve("/secret.txt")).text()).not.toContain("top secret"); // not in dist at all
    for (const p of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/_app/../../secret.txt", "/_app/immutable/../../../secret.txt", "//etc/passwd", "/%00"]) {
      const res = await s.serve(p);
      expect(await res.text()).not.toContain("top secret");
      expect(res.status === 404 || res.status === 400 || res.headers.get("content-type")?.includes("text/html")).toBe(true);
    }
  });

  test("inline script hashes are computed, external scripts are not hashed", () => {
    const hashes = inlineScriptHashes(`<script src="/a.js"></script><script>alert(1)</script>`);
    expect(hashes).toHaveLength(1);
    expect(hashes[0]).toMatch(/^'sha256-[A-Za-z0-9+/]+=*'$/);
    expect(contentSecurityPolicy(hashes)).toContain(hashes[0]!);
  });

  test("without a build there is a clear 503", async () => {
    const res = await new StaticSite(join(tmpdir(), "does-not-exist-kili")).serve("/");
    expect(res.status).toBe(503);
  });
});

describe("WEB_* config", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const load = (env: Record<string, string>) => {
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), ...env };
    for (const k of DISCORD_BOT_ENV) if (!(k in env)) delete process.env[k];
    return testConfig();
  };

  test("off by default, and the origin is not needed then", () => {
    expect(load({ WEB_ENABLED: "", WEB_ORIGIN: "" }).web.enabled).toBe(false);
  });

  test("needs an https origin without a path", () => {
    expect(load({ WEB_ENABLED: "1", WEB_ORIGIN: "https://kili.example.com/" }).web.origin).toBe("https://kili.example.com");
    expect(load({ WEB_ENABLED: "1", WEB_ORIGIN: "http://localhost:5173" }).web.origin).toBe("http://localhost:5173");
    for (const origin of ["", "kili.example.com", "http://kili.example.com", "https://kili.example.com/app", "javascript:alert(1)"]) {
      expect(() => load({ WEB_ENABLED: "1", WEB_ORIGIN: origin })).toThrow(/WEB_ORIGIN/);
    }
  });
});

describe("API: config", () => {
  test("names the build's commit, its day and its page, and null when the build didn't say", async () => {
    const w = setup();
    const sha = "1aa37a2e15b2e7c2c412dd75e776feab5b8c6c72";
    const url = `https://github.com/leevilaukka/blakkiskili/commit/${sha}`;
    for (const [version, expected] of [
      [{ commit: sha, date: "2027-01-02", url }, { commit: sha, date: "2027-01-02", url }],
      [{ commit: sha }, { commit: sha, date: null, url: null }],
      [undefined, null],
    ] as const) {
      const app = serveTestApp({ services: w.services, botToken: BOT_TOKEN, botUsername: "kili_bot", origin: ORIGIN, version });
      apps.push(app);
      expect(((await (await app(new Request(`${ORIGIN}/api/config`))).json()) as { version: unknown }).version).toEqual(expected);
    }
  });
});

describe("API: passkey endpoints", () => {
  test("points password managers to the settings page, only when passkeys are on", async () => {
    const w = setup();
    const get = async (passkeys: boolean) => {
      const app = serveTestApp({ services: w.services, botToken: BOT_TOKEN, botUsername: "kili_bot", origin: ORIGIN, auth: { passkeys, local: false } });
      apps.push(app);
      return app(new Request(`${ORIGIN}/.well-known/passkey-endpoints`));
    };
    const res = await get(true);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ enroll: `${ORIGIN}/settings`, manage: `${ORIGIN}/settings` });
    expect((await get(false)).status).toBe(404);
  });
});

describe("API: inactivity", () => {
  test("using the site keeps the account alive and cancels a deletion warning", async () => {
    const { call, alice, cookieOf, services, clock } = world();
    const policy = { deleteAfterDays: 730, warnDaysBefore: 30 };
    clock.now += 701 * DAY_MS;
    expect(services.inactivity.dueForWarning(policy).map((t) => t.userId)).toContain(alice.id);
    services.inactivity.markWarned(alice.id);
    expect((await call("GET", "/api/me", { cookie: cookieOf(alice.id) })).status).toBe(200);
    clock.now += 40 * DAY_MS;
    expect(services.inactivity.purge(policy)).toBe(0);
    expect(services.accounts.get(alice.id)).not.toBeNull();
  });
});

describe("API: favourites", () => {
  test("pin a logged drink, log it again, remove it", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    const logged = (await (await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } })).json()) as any;

    const pinned = (await (await call("POST", "/api/favorites", { cookie, body: { drinkId: logged.id } })).json()) as any;
    expect(pinned.result).toBe("added");
    expect(pinned.favorites).toHaveLength(1);
    const again = (await (await call("POST", "/api/favorites", { cookie, body: { drinkId: logged.id } })).json()) as any;
    expect(again.result).toBe("exists");

    const fav = pinned.favorites[0];
    const second = await call("POST", "/api/drinks", { cookie, body: { kind: "favorite", id: fav.id } });
    expect(second.status).toBe(201);
    expect(((await second.json()) as any).description).toBe(logged.description);
    expect(services.drinks.since(alice.id, 0)).toHaveLength(2);

    expect((await call("DELETE", `/api/favorites/${fav.id}`, { cookie })).status).toBe(200);
    expect((await call("DELETE", `/api/favorites/${fav.id}`, { cookie })).status).toBe(404);
    expect((await call("POST", "/api/drinks", { cookie, body: { kind: "favorite", id: fav.id } })).status).toBe(404);
  });

  test("are one's own: another account can neither pin nor log them", async () => {
    const { call, alice, bob, cookieOf } = world();
    const a = cookieOf(alice.id);
    const b = cookieOf(bob.id);
    const logged = (await (await call("POST", "/api/drinks", { cookie: a, body: { kind: "preset", id: "b33a" } })).json()) as any;
    const fav = ((await (await call("POST", "/api/favorites", { cookie: a, body: { drinkId: logged.id } })).json()) as any).favorites[0];
    expect((await call("POST", "/api/favorites", { cookie: b, body: { drinkId: logged.id } })).status).toBe(404);
    expect((await call("POST", "/api/drinks", { cookie: b, body: { kind: "favorite", id: fav.id } })).status).toBe(404);
    expect((await call("DELETE", `/api/favorites/${fav.id}`, { cookie: b })).status).toBe(404);
  });

  test("a logbook drink logged again: one's own only", async () => {
    const { call, alice, bob, cookieOf, services } = world();
    const a = cookieOf(alice.id);
    const logged = (await (await call("POST", "/api/drinks", { cookie: a, body: { kind: "preset", id: "b33a" } })).json()) as any;
    await call("POST", "/api/drinks", { cookie: a, body: { kind: "custom", cl: 4, percent: 40 } });
    const again = await call("POST", "/api/drinks", { cookie: a, body: { kind: "again", drinkId: logged.id } });
    expect(again.status).toBe(201);
    expect(((await again.json()) as any).description).toBe(logged.description);
    expect(services.drinks.since(alice.id, 0)).toHaveLength(3);
    expect((await call("POST", "/api/drinks", { cookie: cookieOf(bob.id), body: { kind: "again", drinkId: logged.id } })).status).toBe(404);
    expect((await call("POST", "/api/drinks", { cookie: a, body: { kind: "again", drinkId: "x" } })).status).toBe(404);
  });

  test("at most eight", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    for (let i = 0; i < 9; i++) {
      const d = services.drinks.add(alice.id, 10_000 + i, `Juoma ${i}`);
      const r = (await (await call("POST", "/api/favorites", { cookie, body: { drinkId: d.id } })).json()) as any;
      expect(r.result).toBe(i < 8 ? "added" : "full");
    }
  });
});

describe("API: backdated drinks", () => {
  test("a drink can be dated up to a week back, not further and not ahead", async () => {
    const { call, alice, cookieOf, clock } = world();
    const cookie = cookieOf(alice.id);
    const log = (at: unknown) => call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a", at } });
    const ok = await log(clock.now - 2 * HOUR_MS);
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as any).createdAt).toBe(clock.now - 2 * HOUR_MS);
    expect((await log(clock.now - 8 * 24 * HOUR_MS)).status).toBe(422);
    expect((await log(clock.now + HOUR_MS)).status).toBe(422);
    expect((await log("yesterday")).status).toBe(422);
    expect((await log(1.5)).status).toBe(422);
    // a few seconds ahead (clock drift between browser and server) is the present
    expect(((await (await log(clock.now + 5_000)).json()) as any).createdAt).toBe(clock.now);
  });

  test("works for repeat and favourites too", async () => {
    const { call, alice, cookieOf, clock } = world();
    const cookie = cookieOf(alice.id);
    const first = (await (await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } })).json()) as any;
    const fav = ((await (await call("POST", "/api/favorites", { cookie, body: { drinkId: first.id } })).json()) as any).favorites[0];
    const at = clock.now - 3 * HOUR_MS;
    expect(((await (await call("POST", "/api/drinks", { cookie, body: { kind: "repeat", at } })).json()) as any).createdAt).toBe(at);
    expect(((await (await call("POST", "/api/drinks", { cookie, body: { kind: "favorite", id: fav.id, at: at - 1 } })).json()) as any).createdAt).toBe(at - 1);
  });
});

describe("API: the account's data", () => {
  /** A zip's entries: name → text. */
  const unzip = async (bytes: Uint8Array) => {
    const entries = await new Bun.Archive(bytes).files();
    return Object.fromEntries(await Promise.all([...entries].map(async ([name, file]) => [name, await file.text()] as const)));
  };

  test("export is a zip of the CSV files, importable again", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    const res = await call("GET", "/api/account/export", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="blakkiskili-\d{4}-\d\d-\d\d\.zip"$/);
    const files = await unzip(await res.bytes());
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["user.csv", "drinks.csv", "groups.csv"]));
    expect(files["user.csv"]).toContain(legacyHash(1));
    expect(files["drinks.csv"]).toContain(legacyHash(1));

    // the same files go back in (drinks are already there)
    const back = (await (await call("POST", "/api/account/import", { cookie, text: files["drinks.csv"]! })).json()) as any;
    expect(back.ok).toBe(true);
    expect(back.message).toContain("1 oli jo tallessa");
    expect(services.drinks.since(alice.id, 0)).toHaveLength(1);
  });

  test("the export's zip imports as it is: user.csv first, the files that can't be imported passed over", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    const exported = await (await call("GET", "/api/account/export", { cookie })).bytes();
    const drink = services.drinks.since(alice.id, 0)[0]!;
    services.drinks.delete(alice.id, drink.id);

    // Listed with drinks.csv before user.csv: the import still takes user.csv first.
    const files = await unzip(exported);
    const reordered = await new Bun.Archive({ "drinks.csv": files["drinks.csv"]!, "groups.csv": files["groups.csv"]!, "user.csv": files["user.csv"]!, "notes.txt": "x" }, { format: "zip" }).bytes();
    for (const zip of [exported, reordered]) {
      services.drinks.delete(alice.id, services.drinks.since(alice.id, 0)[0]?.id ?? -1);
      const r = (await (await call("POST", "/api/account/import-zip", { cookie, bytes: zip })).json()) as any;
      expect(r.ok).toBe(true);
      // groups.csv has no rows: nothing is said about it.
      expect(r.files.map((f: any) => f.name)).toEqual(["user.csv", "drinks.csv"]);
      expect(r.files[1].message).toContain("1 juomaa lisätty");
      expect(services.drinks.since(alice.id, 0)).toHaveLength(1);
    }
  });

  test("a zip is checked before it is unpacked: too big, not a zip, lying sizes, nothing to import", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    const importZip = async (bytes: Uint8Array) => (await (await call("POST", "/api/account/import-zip", { cookie, bytes })).json()) as any;
    const zipOf = (files: Record<string, string | Uint8Array>) => new Bun.Archive(files, { format: "zip" }).bytes();

    // 11 MiB of zeros packs into a few kilobytes; its declared size gives it away.
    const bomb = await zipOf({ "drinks.csv": new Uint8Array(11 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(100_000);
    expect(await importZip(bomb)).toEqual({ ok: false, message: "Tiedosto on liian suuri.", files: [] });
    const many = await zipOf(Object.fromEntries(Array.from({ length: IMPORT_ZIP_LIMITS.maxEntries + 1 }, (_, i) => [`${i}.csv`, "a\n"])));
    expect((await importZip(many)).message).toBe("Tiedosto on liian suuri.");

    // A declared size smaller than the data: Bun.Archive refuses it rather than unpack it.
    const honest = await zipOf({ "drinks.csv": "x".repeat(5000) });
    const lying = new Uint8Array(honest);
    const view = new DataView(lying.buffer);
    for (let i = 0; i < lying.length - 4; i++) if ([0x04034b50, 0x02014b50].includes(view.getUint32(i, true))) view.setUint32(i + (view.getUint32(i, true) === 0x04034b50 ? 22 : 24), 10, true);
    expect(zipDirectory(lying)).toEqual([{ name: "drinks.csv", size: 10 }]);
    expect((await importZip(lying)).message).toBe(S.import.bad_zip);

    expect(zipDirectory(new TextEncoder().encode("userid,alcohol,created\n"))).toBeNull();
    expect((await importZip(new TextEncoder().encode("userid,alcohol,created\n"))).message).toBe(S.import.bad_zip);
    expect((await importZip(await zipOf({ "barcodes.csv": "ean,kind,name,size_l,abv\n1,olut,x,0.33,4.7\n", "readme.txt": "hi" }))).message).toBe(S.import.nothing_to_import);
    expect(services.drinks.since(alice.id, 0)).toHaveLength(0);
  });

  test("in the Mini App a POST holds the file for Telegram's downloader, a few minutes and without a cookie", async () => {
    const { call, alice, cookieOf, clock, services } = world();
    const cookie = cookieOf(alice.id);
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    const res = await call("POST", "/api/account/export", { cookie });
    expect(res.status).toBe(200);
    const { url, fileName } = (await res.json()) as { url: string; fileName: string };
    expect(fileName).toMatch(/^blakkiskili-\d{4}-\d\d-\d\d\.zip$/);
    expect(url).toMatch(new RegExp(`^${ORIGIN}/api/download/[0-9a-f]{64}$`));
    const path = url.slice(ORIGIN.length);

    // Telegram fetches it without our cookie, and may fetch it again.
    for (let i = 0; i < 2; i++) {
      const file = await call("GET", path);
      expect(file.status).toBe(200);
      expect(file.headers.get("content-type")).toBe("application/zip");
      expect(file.headers.get("content-disposition")).toBe(`attachment; filename="${fileName}"`);
      expect(Object.keys(await unzip(await file.bytes()))).toContain("drinks.csv");
    }
    expect((await call("GET", "/api/download/" + "0".repeat(64))).status).toBe(404);
    expect((await call("GET", "/api/download/nope")).status).toBe(404);

    // Gone after a few minutes, and with the account.
    clock.now += DOWNLOAD_TTL_MS;
    expect((await call("GET", path)).status).toBe(404);
    const again = ((await (await call("POST", "/api/account/gdpr-export", { cookie })).json()) as { url: string }).url.slice(ORIGIN.length);
    expect((await call("GET", again)).status).toBe(200);
    expect((await call("DELETE", "/api/account", { cookie, body: { confirm: true } })).status).toBe(200);
    expect((await call("GET", again)).status).toBe(404);
    expect(services.accounts.get(alice.id)).toBeNull();

    // As the GET: signed in only.
    expect((await call("POST", "/api/account/export")).status).toBe(401);
  });

  test("export needs a session", async () => {
    const { call } = world();
    expect((await call("GET", "/api/account/export")).status).toBe(401);
    expect((await call("GET", "/api/account/gdpr-export")).status).toBe(401);
  });

  test("GDPR export includes account data and works without Telegram", async () => {
    const { call, cookieOf, services } = world();
    const account = services.accounts.upsert("no-telegram-account", {
      name: "Paikallinen nimi",
      fullName: "Paikallinen Nimi",
      weight: 71,
      height: 172,
      gender: "mies",
    }).profile;
    services.drinks.add(account.id, 10000, "Yksi juoma", { kcal: 42 });
    services.drinks.deleteByKey(account.id, "taken-back-1234567");
    services.favorites.add(account.id, { description: "Yksi juoma", alcoholMg: 10000, productId: null, kcal: 42 });
    const cookie = cookieOf(account.id);

    const res = await call("GET", "/api/account/gdpr-export", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="blakkiskili-gdpr-\d{4}-\d\d-\d\d\.zip"$/);
    // One JSON file per part, each listed in account.json, and the pages to look at them with.
    const entries = await new Bun.Archive(await res.bytes()).files();
    const file = async (name: string) => JSON.parse(await entries.get(`json/${name}`)!.text()) as any;
    const names = [...entries.keys()].filter((n) => n.startsWith("json/")).map((n) => n.slice(5)).sort();
    expect(await entries.get("index.html")!.text()).toContain("Paikallinen nimi");
    expect(await entries.get("html/drinks.html")!.text()).toContain("Yksi juoma");
    expect([...entries.keys()]).toContain("README.txt");
    expect(names).toEqual(
      ["account.json", "calibration.json", "drinks.json", "favorites.json", "feedback.json", "groups.json", "logins.json", "mixed-drinks.json", "mornings-after.json", "notifications.json", "products.json"],
    );
    const index = await file("account.json");
    expect(index.format).toBe("blakkiskili-gdpr-export");
    expect([...index.files].sort()).toEqual(names);
    expect(index.account).toMatchObject({ name: "Paikallinen nimi", weight: 71, height: 172, gender: "mies" });
    expect((await file("drinks.json")).deletedDrinkIdentifiers).toEqual([{ identifier: "taken-back-1234567", deletedAt: expect.any(String) }]);
    expect((await file("drinks.json")).drinks).toEqual([expect.objectContaining({ alcoholMg: 10000, description: "Yksi juoma", kcal: 42 })]);
    expect((await file("favorites.json")).favorites).toEqual([expect.objectContaining({ alcoholMg: 10000, description: "Yksi juoma" })]);
    expect((await file("logins.json")).identities).toEqual([]);
  });

  test("import takes the old bot's files, and only the person's own", async () => {
    const { call, alice, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    const drinks = (userid: string) =>
      toCsv(["id", "userid", "alcohol", "description", "created"], [{ id: 1, userid, alcohol: 12379, description: "🍺 33cl 4.7%", created: new Date("2024-05-01T18:30:00Z") }]);

    const foreign = (await (await call("POST", "/api/account/import", { cookie, text: drinks(legacyHash(2)) })).json()) as any;
    expect(foreign.ok).toBe(false);
    expect(foreign.message).toContain("ei ole sinun");
    expect(services.drinks.since(alice.id, 0)).toHaveLength(0);

    const mine = (await (await call("POST", "/api/account/import", { cookie, text: drinks(legacyHash(1)) })).json()) as any;
    expect(mine).toMatchObject({ ok: true });
    expect(mine.message).toContain("1 juomaa lisätty");
    expect(services.drinks.since(alice.id, 0)).toHaveLength(1);

    const junk = (await (await call("POST", "/api/account/import", { cookie, text: "a,b\n1,2\n" })).json()) as any;
    expect(junk.ok).toBe(false);
  });

  test("import rejects an oversized file", async () => {
    const { call, alice, cookieOf } = world();
    const res = await call("POST", "/api/account/import", { cookie: cookieOf(alice.id), text: "x".repeat(10 * 1024 * 1024 + 1) });
    expect(res.status).toBe(413);
  });

  test("deleting the account removes everything and signs out", async () => {
    const { call, alice, bob, cookieOf, services } = world();
    const cookie = cookieOf(alice.id);
    await call("POST", "/api/drinks", { cookie, body: { kind: "preset", id: "b33a" } });
    expect((await call("DELETE", "/api/account", { cookie })).status).toBe(400); // no confirmation
    expect(services.accounts.get(alice.id)).not.toBeNull();

    const res = await call("DELETE", "/api/account", { cookie, body: { confirm: true } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(services.accounts.get(alice.id)).toBeNull();
    expect(services.drinks.since(alice.id, 0)).toHaveLength(0);
    expect((await call("GET", "/api/me", { cookie })).status).toBe(401);
    expect(services.accounts.get(bob.id)).not.toBeNull();
  });
});

describe("API: restrictions", () => {
  const UNKNOWN_EAN = "4006381333948";
  const beer = { kind: "olut", name: "Kalja", sizeL: 0.33, abv: 4.7 };
  const restrictionsWorld = () => {
    const toUsers: [string, string][] = [];
    const w = world({
      adminIds: [1],
      barcodes: new Barcodes({ url: "https://api.test", fetch: (async () => new Response("{}", { status: 404 })) as unknown as typeof fetch }), // knows no codes
      messageAccount: async (id, html) => (toUsers.push([id, html]), true),
    });
    return { ...w, toUsers, admin: w.telegramCookie(w.alice.id, 1), bobCookie: w.telegramCookie(w.bob.id, 2) };
  };
  const error = async (res: Response) => [res.status, ((await res.json()) as any).error];

  test("a suspended account may only read /api/me, get its data, sign out and delete itself", async () => {
    const { call, bob, bobCookie, services, clock } = restrictionsWorld();
    services.restrictions.set(bob.id, "all", clock.now + HOUR_MS);

    const me = (await (await call("GET", "/api/me", { cookie: bobCookie })).json()) as any;
    expect(me.restrictions).toEqual([{ scope: "all", until: clock.now + HOUR_MS }]);
    expect(await error(await call("GET", "/api/dashboard", { cookie: bobCookie }))).toEqual([403, "suspended"]);
    expect(await error(await call("POST", "/api/drinks", { cookie: bobCookie, body: { kind: "preset", id: "b33a" } }))).toEqual([403, "suspended"]);
    expect(await error(await call("PATCH", "/api/me", { cookie: bobCookie, body: { weight: 80 } }))).toEqual([403, "suspended"]);
    expect((await call("GET", "/api/account/gdpr-export", { cookie: bobCookie })).status).toBe(200);
    expect((await call("GET", "/api/account/export", { cookie: bobCookie })).status).toBe(200);
    expect((await call("POST", "/api/account/gdpr-export", { cookie: bobCookie })).status).toBe(200); // the Mini App's download
    expect((await call("POST", "/api/account/export", { cookie: bobCookie })).status).toBe(200);

    // Ended: everything works again
    clock.now += HOUR_MS;
    expect((await call("GET", "/api/dashboard", { cookie: bobCookie })).status).toBe(200);
    services.restrictions.set(bob.id, "all", null);
    expect((await call("POST", "/api/auth/logout", { cookie: bobCookie })).status).toBe(200);
    expect((await call("DELETE", "/api/account", { cookie: freshSession(services, bob.id), body: { confirm: true } })).status).toBe(200);
    expect(services.accounts.get(bob.id)).toBeNull();
  });

  test("products and reports restrictions answer their own errors", async () => {
    const { call, alice, bob, bobCookie, services } = restrictionsWorld();
    services.restrictions.set(bob.id, "products", null);
    expect(await error(await call("PUT", `/api/barcodes/${UNKNOWN_EAN}/product`, { cookie: bobCookie, body: beer }))).toEqual([403, "products_restricted"]);
    expect(services.customProducts.save({ ean: UNKNOWN_EAN, ...beer, kind: "olut", kcal100: null }, alice.id, false).ok).toBe(true);
    services.restrictions.set(bob.id, "reports", null);
    expect(await error(await call("POST", `/api/barcodes/${UNKNOWN_EAN}/report`, { cookie: bobCookie, body: { message: "väärin" } }))).toEqual([403, "reports_restricted"]);
    expect((await call("GET", "/api/dashboard", { cookie: bobCookie })).status).toBe(200);
  });

  test("suspending an account from the admin page ends its open streams at once", async () => {
    const { call, admin, bobCookie } = restrictionsWorld();
    const { ref } = (await (await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: "2" } })).json()) as any;
    const open = async (cookie: string) => (await call("GET", "/api/events", { cookie })).body!.getReader();
    const next = async (r: Awaited<ReturnType<typeof open>>) => new TextDecoder().decode((await r.read()).value as Uint8Array);
    const [bobs, admins] = [await open(bobCookie), await open(admin)];
    expect(await next(bobs)).toContain("event: update");
    expect(await next(admins)).toContain("event: update");

    const restrict = (scope: string) => call("PUT", `/api/admin/accounts/${ref}/restrictions`, { cookie: admin, body: { scope, hours: 1 } });
    const waiting = next(bobs);
    expect((await restrict("products")).status).toBe(200); // a lesser one leaves them open
    expect(await Promise.race([waiting, Bun.sleep(50).then(() => "open")])).toBe("open");
    expect((await restrict("all")).status).toBe(200);
    expect(await Promise.race([waiting, Bun.sleep(500).then(() => "open")])).toContain("event: end");
    expect(await Promise.race([next(admins), Bun.sleep(50).then(() => "open")])).toBe("open"); // only that account's
    await Promise.all([bobs.cancel(), admins.cancel()]);
  });

  test("admins find accounts by login, restrict them (who are told) and lift it", async () => {
    const { call, bob, admin, bobCookie, services, toUsers, clock } = restrictionsWorld();
    services.identities.link(bob.id, { platform: "discord", platformUserId: "123456789012345678" });

    // Only admins; bad logins; unknown accounts
    expect((await call("POST", "/api/admin/accounts/find", { cookie: bobCookie, body: { login: "1" } })).status).toBe(404);
    expect(await error(await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: "@bob" } }))).toEqual([422, "invalid_login"]);
    expect(await error(await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: "999" } }))).toEqual([404, "not_found"]);

    const byTelegram = (await (await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: "2" } })).json()) as any;
    const byDiscord = (await (await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: " Discord:123456789012345678 " } })).json()) as any;
    expect(byDiscord).toEqual(byTelegram);
    expect(byTelegram).toEqual({ ref: expect.stringMatching(/^[0-9a-f]{16}$/), name: "bob", fullName: null, logins: ["telegram", "discord"], admin: false, restrictions: [] });
    const ref = byTelegram.ref;

    // Bad requests; admins can't be restricted
    const put = (body: unknown, r = ref, cookie = admin) => call("PUT", `/api/admin/accounts/${r}/restrictions`, { cookie, body });
    expect((await put({ scope: "everything", hours: 1 })).status).toBe(422);
    expect((await put({ scope: "all", hours: 0 })).status).toBe(422);
    expect((await put({ scope: "all", hours: 1.5 })).status).toBe(422);
    expect((await put({ scope: "all", hours: 24 * 366 })).status).toBe(422);
    expect((await put({ scope: "all" })).status).toBe(422);
    expect((await put({ scope: "all", hours: 1 }, "0".repeat(16))).status).toBe(404);
    expect((await put({ scope: "all", hours: 1 }, ref, bobCookie)).status).toBe(404);
    const adminRef = ((await (await call("POST", "/api/admin/accounts/find", { cookie: admin, body: { login: "1" } })).json()) as any).ref;
    expect(await error(await put({ scope: "all", hours: 1 }, adminRef))).toEqual([409, "admin"]);
    expect(services.restrictions.list()).toEqual([]);

    const set = (await (await put({ scope: "products", hours: 24 })).json()) as any;
    expect(set).toMatchObject({ ok: true, notified: true, account: { ref, restrictions: [{ scope: "products", until: clock.now + 24 * HOUR_MS }] } });
    expect(toUsers).toEqual([[bob.id, expect.stringContaining("tuotteiden lisäämisen ja muokkaamisen")]]);
    expect((await put({ scope: "all", hours: null })).status).toBe(200);
    expect(toUsers[1]![1]).toContain("toistaiseksi");

    const view = (await (await call("GET", "/api/admin", { cookie: admin })).json()) as any;
    expect(view.restricted).toEqual([{ ref, name: "bob", fullName: null, logins: ["telegram", "discord"], admin: false, restrictions: [
      { scope: "all", until: null, createdAt: clock.now },
      { scope: "products", until: clock.now + 24 * HOUR_MS, createdAt: clock.now },
    ] }]);
    expect(JSON.stringify(view)).not.toContain(bob.id); // handles, never account ids

    expect((await call("DELETE", `/api/admin/accounts/${ref}/restrictions/all`, { cookie: bobCookie })).status).toBe(404); // as for anyone not an admin
    expect((await call("DELETE", `/api/admin/accounts/${ref}/restrictions/nothing`, { cookie: admin })).status).toBe(404);
    const lifted = (await (await call("DELETE", `/api/admin/accounts/${ref}/restrictions/all`, { cookie: admin })).json()) as any;
    expect(lifted.account.restrictions.map((r: any) => r.scope)).toEqual(["products"]);
    expect((await call("DELETE", `/api/admin/accounts/${ref}/restrictions/all`, { cookie: admin })).status).toBe(404);
    expect((await call("GET", "/api/dashboard", { cookie: bobCookie })).status).toBe(200);
  });
});

/** A new session for the account (after signing out of the earlier one). */
function freshSession(services: ReturnType<typeof setup>["services"], accountId: string) {
  return `__Host-kili=${services.webSessions.createSession(accountId, null).sessionToken}`;
}
