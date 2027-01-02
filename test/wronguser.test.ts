// Every route of the site's API, tried as the wrong person. Alice has data and a group of her own;
// Bob is signed in to his own account and knows every id of hers. What he may get to is written
// down below for each route, and a route that isn't listed fails: a new one has to say who it is for.
//
// Each route gets a world of its own, and in it:
//   - without a session (a screen's or the Activity's token doesn't count as one): 401
//   - Bob with Alice's ids: exactly the answer he gets for ids that don't exist
//   - none of Bob's answers hold anything of Alice's, and no row but his own has changed
//   - last, the person it is for: the same request works, so the refusals above meant something

import { afterEach, describe, expect, test } from "bun:test";
import type { AdminLoadNow, AdminLoadView } from "../shared/api.ts";
import { createWebApp, type WebAppOptions } from "../src/server/app.ts";
import { memberRef } from "../src/server/boards.ts";
import { GroupAdmins } from "../src/server/groupadmins.ts";
import { GroupJoin } from "../src/server/groupjoin.ts";
import { HOUR_MS } from "../src/lib/units.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import { RESEARCH_CONSENT_VERSION } from "../src/services/research.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const ACTIVITY_ORIGIN = "https://777.discordsays.com";
/** 11:00 in Finland, so last night's recap is there too. */
const START = Date.parse("2026-12-20T09:00:00Z");
const EAN = "6410405060457";
const FREE_EAN = "4006381333931";
const CHAT = -100200300;
const DISCORD_BOB = "900000000000000002";
/** Ids of the right form that nobody has. */
const NO_ID = 999_999_999;
const NO_GROUP = "0".repeat(32);
const NO_REF = "0".repeat(16);
const NO_PASSKEY = "bm9ib2R5";

/** In everything of Alice's that only she (or her own group's members) may see. */
const SECRET = "salaisuus";

// ---------- The world ----------

const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function options(services: WebAppOptions["services"]): WebAppOptions {
  const client = { clientId: "777", clientSecret: "s" };
  const offline = (() => Promise.reject(new Error("no network in tests"))) as unknown as typeof fetch;
  const refuses = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as unknown as typeof fetch;
  // Telegram says Alice (1) is in the chat and nobody else is.
  const inChat = (async (url: string | URL | Request) =>
    Response.json({ ok: true, result: { status: /user_id=1\b/.test(String(url instanceof Request ? url.url : url)) ? "member" : "left", user: { id: 1, first_name: "x" } } })) as unknown as typeof fetch;
  return {
    services,
    botToken: "1:x",
    botUsername: "kili_bot",
    origin: ORIGIN,
    // Everything there is, so that every route is served.
    auth: { passkeys: true, local: true, google: client, microsoft: client, discord: client, github: client },
    oidcFetch: refuses,
    discordFetch: refuses,
    githubFetch: refuses,
    discordBot: { handle: async () => new Response(null, { status: 401 }), handleEvent: async () => new Response(null, { status: 401 }) },
    discordActivity: { applicationId: "777", instance: async () => null },
    groupAdmins: new GroupAdmins(services, { botToken: "1:x", fetch: offline }),
    groupJoin: new GroupJoin(services, { botToken: "1:x", fetch: inChat }),
    adminIds: [4],
    loadHistory: { view: () => ({}) as AdminLoadView, live: () => ({}) as AdminLoadNow },
    prepareMessage: async () => "prepared",
    uploadPhoto: async () => "file",
    docs: { fi: { privacy: "x" }, en: { privacy: "x" }, sv: { privacy: "x" } },
    live: { tickMs: 1_000_000, minGapMs: 10 },
  };
}

function world() {
  const barcodes = new Barcodes({ url: "https://worker.test", fetch: (async () => new Response(null, { status: 404 })) as unknown as typeof fetch });
  const w = setup(START, [], undefined, barcodes, true);
  const s = w.services;
  const register = (id: number, name: string, fullName: string) => s.accounts.register(tg(id), { name, fullName, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = register(1, "alice", `Alice ${SECRET}`);
  const bob = register(2, "bob", "Bob Berg");
  const carol = register(3, "carol", "Carol Cederberg");
  const dana = register(4, "dana", "Dana Dahl"); // the admin
  s.identities.link(bob.id, { platform: "discord", platformUserId: DISCORD_BOB });

  const made = <T>(v: T | "limit" | "full" | null): T => {
    if (v === "limit" || v === "full" || v === null) throw new Error("the world couldn't be made");
    return v as T;
  };
  /** What an account can have, with `mark` in every text. */
  const things = (id: string, mark: string) => {
    s.drinks.add(id, 14_000, `Ilta ${mark}`, { at: START - 12 * HOUR_MS });
    const drink = s.drinks.add(id, 14_000, `Olut ${mark}`, { at: START - HOUR_MS });
    s.drinks.setKey(id, drink.id, `client-key-${mark}`);
    s.favorites.add(id, drink);
    const mix = s.mixes.save(id, { name: `Booli ${mark}`, parts: [{ name: "Vodka", cl: 4, percent: 40, kcal100: null, productId: null }], alcoholMg: 12_640, kcal: null } as never);
    if (mix.result !== "saved") throw new Error("mix");
    const reading = { measuredAt: START - 2 * HOUR_MS, value: 0.4, unit: "permille", deviceMaker: "A", deviceModel: "B", notes: mark } as never;
    const observation = made(s.calibration.add(id, s.accounts.get(id)!, reading));
    s.hangovers.rate(id, "2026-12-19", 2);
    s.passkeys.add(id, { id: `cGFzc2tleS${mark}`, publicKey: new Uint8Array([1]), counter: 0 });
    s.push.upsert(id, { endpoint: `https://fcm.googleapis.com/fcm/send/${mark}`, p256dh: "p", auth: "a" });
    s.screens.create({ accountId: id }, id);
    const { token, item } = made(s.apiTokens.create(id, `Näyttö ${mark}`, 90, { canLog: true, canEditFavorites: true, canAddProducts: true }));
    return {
      apiToken: token,
      apiTokenRef: item.ref,
      drink: drink.id,
      favorite: s.favorites.list(id)[0]!.id,
      mix: mix.mix.id,
      observation: observation.id,
      passkey: `cGFzc2tleS${mark}`,
      endpoint: `https://fcm.googleapis.com/fcm/send/${mark}`,
      clientKey: `client-key-${mark}`,
      screen: s.screens.list({ accountId: id })[0]!.ref,
    };
  };
  /** A web group of `ownerId`'s with Carol in it, a pikakutsu and a screen. */
  const group = (ownerId: string, mark: string, members: string[] = [carol.id]) => {
    const { id } = made(s.groups.createWeb(ownerId, `Porukka ${mark}`));
    for (const m of members) if (!s.groups.redeemInvite(s.groups.createInvite(id, ownerId).code, m).ok) throw new Error("join");
    const { code } = s.groups.createInvite(id, ownerId);
    const jam = made(s.groups.startJam(id, ownerId, 12 * HOUR_MS, `Etkot ${mark}`));
    const token = made(s.screens.create({ groupId: id }, ownerId)).token;
    s.groups.setNote(id, { text: `Ovikoodi ${mark}`, onScreen: true });
    s.groups.setEvent(id, { from: START - 13 * HOUR_MS, to: START - 10 * HOUR_MS, onInvites: false });
    return { id, invite: code, jam: jam.ref, screen: s.screens.list({ groupId: id })[0]!.ref, token, carol: memberRef(s, id, carol.id) };
  };
  const hers = things(alice.id, SECRET);
  const his = things(bob.id, "bob");
  things(dana.id, "dana");
  const aliceGroup = group(alice.id, SECRET);
  const bobGroup = group(bob.id, "bob");
  /** Alice's, where Bob is a plain member. */
  const shared = group(alice.id, "yhteinen", [carol.id, bob.id]);
  s.groups.join(alice.id, CHAT, `Chat ${SECRET}`);
  s.groups.rememberChat(CHAT);
  const chat = s.groups.groupIdsOf(alice.id).find((id) => s.groups.get(id)!.kind === "telegram")!;
  s.customProducts.save({ ean: EAN, kind: "olut", name: "Alicen olut", sizeL: 0.33, abv: 5, kcal100: null } as never, alice.id, false);
  s.restrictions.set(carol.id, "products", null);
  s.passkeys.setAdmin("cGFzc2tleSdana", true);

  const app = serveTestApp(options(s));
  apps.push(app);
  const login = (id: string) => s.identities.list(id).find((i) => i.platform === "telegram")!.id;
  const cookieOf = (id: string, passkeyId?: string) => `__Host-kili=${s.webSessions.createSession(id, login(id), { passkeyId }).sessionToken}`;
  s.webSessions.createSession(alice.id, login(alice.id));
  const activity = made(s.screens.createActivity(bobGroup.id, "i-1", DISCORD_BOB)).token;
  return { ...w, alice, bob, carol, dana, hers, his, aliceGroup, bobGroup, shared, chat, app, cookieOf, activity, accountRef: (id: string) => w.crypto.webTokenKey(`account:${id}`).slice(0, 16) };
}
type World = ReturnType<typeof world>;

interface Sent {
  params?: Record<string, string | number>;
  query?: Record<string, string | number>;
  /** JSON, or bytes and text as they are. */
  body?: unknown;
}

async function send(w: World, key: string, { params = {}, query = {}, body }: Sent, headers: Record<string, string> = {}) {
  const [method, pattern] = key.split(" ") as [string, string];
  const path = pattern.replace(/:(\w+)/g, (_, name: string) => {
    if (params[name] === undefined) throw new Error(`${key}: no value for :${name}`);
    return encodeURIComponent(params[name]);
  });
  const url = new URL(path, ORIGIN);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  const h: Record<string, string> = { ...headers };
  if (method !== "GET") Object.assign(h, { origin: h.origin ?? ORIGIN, "x-kili": "1" });
  const raw = body instanceof Uint8Array || typeof body === "string";
  const res = await w.app(new Request(url.href, { method, headers: h, body: method === "GET" || body === undefined ? undefined : raw ? (body as string) : JSON.stringify(body) }));
  return { status: res.status, text: await textOf(res) };
}

/** An answer as text: a zip's files, a stream's first message, and pictures as nothing readable. */
async function textOf(res: Response): Promise<string> {
  const type = res.headers.get("content-type") ?? "";
  if (type.startsWith("text/event-stream")) {
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return new TextDecoder().decode(value);
  }
  if (type === "application/zip") {
    const files = await new Bun.Archive(await res.bytes()).files();
    return (await Promise.all([...files.values()].map((f) => f.text()))).join("\n");
  }
  if (type.startsWith("image/")) return `(${type})`;
  return res.text();
}

/** Counters without anyone in them. */
const COUNTERS = new Set(["account_deletions", "sqlite_sequence", "command_usage", "feature_usage", "app_install_usage", "year_review_usage", "group_year_review_usage", "signup_source_usage", "local_account_usage", "api_usage", "page_speed_usage"]);

/** Every row in the database that isn't Bob's or his own group's. */
function notBobs(w: World): string[] {
  const bobs = [w.bob.id, w.bobGroup.id, ...w.services.identities.list(w.bob.id).map((i) => i.id)];
  const tables = (w.db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).filter((t) => !COUNTERS.has(t.name));
  return tables.flatMap(({ name }) =>
    (w.db.query(`SELECT * FROM ${name}`).all() as Record<string, unknown>[])
      .filter((row) => !Object.values(row).some((v) => bobs.includes(v as string)))
      .map((row) => `${name} ${JSON.stringify(row)}`)
      .sort(),
  );
}

// ---------- Who each route is for ----------

type Of<T> = (w: World) => T;
/** What the person a route is for gets: 2xx, or this status when the world has nothing to answer with. */
type Works = { works?: number };

type Access =
  /** Needs no session. `status`: what an outsider gets for `send`. */
  | { for: "anyone"; status: number; send?: Sent }
  /** The session's own account; nothing in the request says whose. `hers`: ids of Alice's in the body or path, and the same with ids nobody has. */
  | ({ for: "own account"; send?: Of<Sent | Promise<Sent>>; hers?: Of<[Sent, Sent]> } & Works)
  /** One thing of the account's own, by its id in the path. */
  | ({ for: "own thing"; thing: Of<[hers: Sent, nobodys: Sent]> } & Works)
  /** A group's members. `ref`: of something in the group. `refused`: what a plain member of the group is told, when being one isn't enough. */
  | ({ for: "members"; ref?: { name: string; of: "jam" | "screen" | "carol" }; send?: Sent; invite?: true; refused?: string } & Works)
  | { for: "admins"; send?: Of<Sent> }
  /** Whoever holds a token (a screen's, the Activity's): a session is no use. */
  | ({ for: "token"; holder: Of<string>; hers?: Of<[Sent, Sent]>; send?: Sent } & Works);

const anyone = (status: number, send?: Sent): Access => ({ for: "anyone", status, send });
const own = (send?: Of<Sent | Promise<Sent>> | Sent, more: Partial<Extract<Access, { for: "own account" }>> = {}): Access => ({ for: "own account", send: typeof send === "function" ? send : () => send ?? {}, ...more });
const thing = (of: Of<[string | number, string | number]>, name = "id", body?: unknown, works?: number): Access => ({
  for: "own thing",
  thing: (w) => of(w).map((v) => ({ params: { [name]: v }, body })) as [Sent, Sent],
  works,
});
const members = (more: Omit<Extract<Access, { for: "members" }>, "for"> = {}): Access => ({ for: "members", ...more });
const admins = (send?: Of<Sent>): Access => ({ for: "admins", send });

const signup = { name: "Uusi", weight: 80, height: 180, gender: "mies", acceptTerms: true };
const reading = { measuredAt: START - 3 * HOUR_MS, value: 0.5, unit: "permille" };
const recipe = { name: "Uusi booli", parts: [{ name: "Vodka", cl: 4, percent: 40 }] };
const product = { kind: "olut", name: "Uusi olut", sizeL: 0.33, abv: 4.7, kcal100: null };
const telegramReturn = { state: "x", result: { id: 1, auth_date: 1, hash: "x" } };

const ROUTES: Record<string, Access> = {
  // Pages and files for everyone
  "GET /api/config": anyone(200),
  "GET /api/contact": anyone(200),
  "GET /api/coffee": anyone(418),
  "GET /api/tea": anyone(200),
  "GET /api/docs/:page": anyone(200, { params: { page: "privacy" } }),
  "GET /robots.txt": anyone(200),
  "GET /sitemap.xml": anyone(404),
  "GET /.well-known/passkey-endpoints": anyone(200),
  "GET /api/og/site": anyone(200),
  "GET /api/og/liity/:code": anyone(200, { params: { code: "x".repeat(20) } }), // the site's own card
  "GET /api/products": anyone(200, { query: { q: "olut" } }),
  "GET /api/products/:id": anyone(200, { params: { id: `e${EAN}` } }),
  "GET /api/products/:id/servings/:key": anyone(404, { params: { id: `e${EAN}`, key: "x" } }),
  "GET /api/products/:id/photo": anyone(404, { params: { id: "000706" } }),
  "POST /api/client-errors": anyone(204, { body: { message: "x" } }),
  "POST /api/signup-source": anyone(400, { body: {} }),
  "POST /api/local-account/event": anyone(400, { body: {} }),
  "POST /api/app/install-event": anyone(400, { body: {} }),
  "POST /api/page-speed": anyone(200, { body: { page: "/login", device: "phone", lcp: 900 } }),
  "POST /api/year/:year/event": anyone(400, { params: { year: 2026 }, body: {} }),
  "POST /api/jam/preview": anyone(404, { body: { code: "x".repeat(20) } }),

  // Signing in: what comes from Telegram, a provider, a passkey or a link is checked in logins.test.ts and web.test.ts
  "POST /api/auth/telegram/start": anyone(200),
  "POST /api/auth/telegram": anyone(401, { body: telegramReturn }),
  "POST /api/auth/telegram/miniapp": anyone(400, { body: { initData: "x" } }),
  "POST /api/auth/link/info": anyone(401, { body: { token: "x" } }),
  "POST /api/auth/link": anyone(401, { body: { token: "x" } }),
  "GET /api/auth/signup": anyone(404),
  "POST /api/auth/signup": anyone(401, { body: signup }),
  "POST /api/auth/passkey/login/options": anyone(200),
  "POST /api/auth/passkey/login": anyone(401, { body: { response: { id: "x", response: {} } } }),
  "POST /api/auth/passkey/signup/options": anyone(200, { body: { name: "Uusi" } }),
  ...Object.fromEntries(
    ["discord", "google", "microsoft", "github"].flatMap((p) => [
      [`POST /api/auth/${p}/start`, anyone(200, { body: {} })],
      [`GET /api/auth/${p}/callback`, anyone(303, { query: { code: "x", state: "x" } })],
      [`POST /api/auth/${p}/link`, own()],
      [`POST /api/auth/${p}/confirm`, own()],
    ]),
  ),

  // The session and the account's logins
  "POST /api/auth/logout": own(),
  "POST /api/auth/logout-all": own(),
  "GET /api/auth/sessions": own(),
  "GET /api/auth/logins": own(),
  "DELETE /api/auth/logins/:platform": own({ params: { platform: "passkey" } }),
  "POST /api/auth/telegram/link/start": own(),
  "POST /api/auth/telegram/link": own({ body: telegramReturn }, { works: 401 }),
  "GET /api/auth/confirm": own(),
  "POST /api/auth/confirm/telegram/start": own(),
  "POST /api/auth/confirm/telegram": own({ body: telegramReturn }, { works: 401 }),
  "POST /api/auth/confirm/passkey/options": own(),
  "POST /api/auth/confirm/passkey": own((w) => ({ body: { response: { id: w.hers.passkey, response: {} } } }), { works: 401 }),
  "POST /api/auth/passkey/add/options": own(),
  "POST /api/auth/passkey/add": own((w) => ({ body: { response: { id: w.hers.passkey, response: {} } } }), { works: 401 }),
  "DELETE /api/auth/passkeys/:id": thing((w) => [w.hers.passkey, NO_PASSKEY]),

  // The account
  "GET /api/me": own(),
  "PATCH /api/me": own({ body: { weight: 91 } }),
  "GET /api/dashboard": own(),
  "GET /api/offline": own(),
  "GET /api/events": own(),
  "GET /api/account/gdpr-export": own(),
  "POST /api/account/gdpr-export": own(),
  "GET /api/account/export": own(),
  "POST /api/account/export": own(),
  // Alice's own export, sent by Bob: refused inside the 200 (see below).
  "POST /api/account/import": own((w) => ({ body: w.services.accounts.exportCsv(w.alice.id, 1)!.find((f) => f.filename.startsWith("drinks"))!.csv })),
  "POST /api/account/import-zip": own(async (w) => ({ body: (await w.services.accounts.exportCsvZip(w.alice.id, 1))!.data })),
  "POST /api/account/local-import": own({ body: { drinks: [{ alcoholMg: 12_000, description: "Olut", createdAt: START - HOUR_MS }] } }),
  "GET /api/account/old-drinks": own(),
  "PUT /api/account/old-drinks": own({ body: { months: 14 } }),
  "DELETE /api/account": own({ body: { confirm: true } }),
  "GET /api/announcements": own(),
  "POST /api/announcements/seen": own(),
  "POST /api/app/opened": own(),
  "GET /api/push/key": own(),
  "POST /api/push/subscribe": own({ body: { endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "p", auth: "a" } } }),
  "POST /api/push/renew": own({ body: { endpoint: "https://fcm.googleapis.com/fcm/send/new", keys: { p256dh: "p", auth: "a" } } }, {
    hers: (w) => [
      { body: { endpoint: w.hers.endpoint, keys: { p256dh: "p", auth: "a" } } },
      { body: { endpoint: "https://fcm.googleapis.com/fcm/send/nobodys", keys: { p256dh: "p", auth: "a" } } },
    ],
  }),
  "POST /api/push/unsubscribe": own((w) => ({ body: { endpoint: w.his.endpoint } }), { hers: (w) => [{ body: { endpoint: w.hers.endpoint } }, { body: { endpoint: "https://fcm.googleapis.com/fcm/send/nobodys" } }] }),

  "GET /api/account/tokens": own(),
  "POST /api/account/tokens": own({ body: { name: "Kotinäyttö", days: 30, canLog: false } }),
  "DELETE /api/account/tokens/:ref": thing((w) => [w.hers.apiTokenRef, NO_REF], "ref"),

  // Drinks
  "GET /api/drinks": own(),
  "POST /api/drinks": own({ body: { kind: "repeat" } }),
  "GET /api/drinks/last": own(),
  "GET /api/drinks/chart": own({ query: { from: START - 13 * HOUR_MS, to: START - 11 * HOUR_MS } }),
  "POST /api/drinks/undo": own(),
  "DELETE /api/drinks/key/:key": own((w) => ({ params: { key: `${w.his.clientKey}-xx` } }), {
    hers: (w) => [{ params: { key: w.hers.clientKey } }, { params: { key: "client-key-nobodys" } }],
  }),
  "PATCH /api/drinks/:id": thing((w) => [w.hers.drink, NO_ID], "id", { at: START - 2 * HOUR_MS }),
  "DELETE /api/drinks/:id": thing((w) => [w.hers.drink, NO_ID]),
  "GET /api/chart.png": own(),
  "POST /api/chart.png": own(),
  "POST /api/chart/share": own(),
  "GET /api/favorites": own(),
  "POST /api/favorites": own((w) => ({ body: { drinkId: w.his.drink } }), { hers: (w) => [{ body: { drinkId: w.hers.drink } }, { body: { drinkId: NO_ID } }] }),
  "DELETE /api/favorites/:id": thing((w) => [w.hers.favorite, NO_ID]),
  "GET /api/mixes": own(),
  "POST /api/mixes": own({ body: recipe }),
  "PUT /api/mixes/:id": thing((w) => [w.hers.mix, NO_ID], "id", recipe),
  "DELETE /api/mixes/:id": thing((w) => [w.hers.mix, NO_ID]),
  "GET /api/hangovers": own(),
  "GET /api/hangovers/ratings": own(),
  "GET /api/hangovers/prompt": own(),
  "PUT /api/hangovers/:night": own({ params: { night: "2026-12-19" }, body: { rating: 1 } }),
  "DELETE /api/hangovers/:night": own({ params: { night: "2026-12-19" } }),
  "GET /api/year/:year": own({ params: { year: 2026 } }),

  // Calibrate
  "GET /api/calibration": own(),
  "POST /api/calibration": own({ body: reading }),
  "DELETE /api/calibration": own({ body: { confirm: true } }),
  "PUT /api/calibration/model": own({ body: { model: "default" } }),
  "PUT /api/calibration/:id": thing((w) => [w.hers.observation, NO_ID], "id", reading),
  "DELETE /api/calibration/:id": thing((w) => [w.hers.observation, NO_ID]),
  "GET /api/research/consent": own(),
  "PUT /api/research/consent": own({ body: { consent: true, version: RESEARCH_CONSENT_VERSION } }),

  // Barcode products are everyone's to see, and their adder's to change
  "GET /api/barcodes/:ean": own({ params: { ean: EAN } }),
  "PUT /api/barcodes/:ean/product": own({ params: { ean: FREE_EAN }, body: product }),
  "DELETE /api/barcodes/:ean/product": own({ params: { ean: FREE_EAN } }, { works: 404 }),
  "POST /api/barcodes/:ean/report": own({ params: { ean: EAN }, body: { message: "Väärä koko" } }),

  "POST /api/feedback": own({ body: { kind: "idea", message: "Tumma tila", details: null } }),

  // Personal screens
  "GET /api/screens": own(),
  "POST /api/screens": own({ body: { hours: 2 } }),
  "DELETE /api/screens/:ref": thing((w) => [w.hers.screen, NO_REF], "ref"),

  // Groups
  "GET /api/groups": own(),
  "POST /api/groups": own({ body: { name: "Uusi porukka" } }),
  "PUT /api/groups/order": own((w) => ({ body: { ids: [w.shared.id, w.bobGroup.id] } }), { hers: (w) => [{ body: { ids: [w.aliceGroup.id] } }, { body: { ids: [NO_GROUP] } }] }),
  "POST /api/groups/join": own((w) => ({ body: { code: w.aliceGroup.invite } })), // the invitation is the permission
  "POST /api/jam/join": own({ body: { code: "x".repeat(20) } }, { works: 404 }),
  // Telegram is asked: Alice is in the chat, Bob isn't.
  "GET /api/groups/:group/join": thing((w) => [w.chat, NO_GROUP], "group"),
  "POST /api/groups/:group/join": thing((w) => [w.chat, NO_GROUP], "group"),
  "GET /api/groups/:group": members(),
  "PATCH /api/groups/:group": members({ send: { body: { name: "Uusi nimi" } }, refused: "not_admin" }),
  "DELETE /api/groups/:group": members({ refused: "not_owner" }),
  "GET /api/groups/:group/events": members(),
  "GET /api/groups/:group/chart.png": members(),
  "POST /api/groups/:group/chart.png": members(),
  "POST /api/groups/:group/chart/share": members(),
  "GET /api/groups/:group/year/:year": members({ send: { params: { year: 2026 } } }),
  "GET /api/groups/:group/night": members(),
  "GET /api/groups/:group/photo": members({ works: 404 }), // web groups have none: 404 no_photo, not not_found
  "PUT /api/groups/:group/note": members({ send: { body: { text: "Hei", onScreen: true } }, refused: "not_admin" }),
  "GET /api/groups/:group/event": members(),
  "PUT /api/groups/:group/event": members({ send: { body: { from: START + HOUR_MS, to: START + 5 * HOUR_MS } }, refused: "not_admin" }),
  "DELETE /api/groups/:group/event": members({ refused: "not_admin" }),
  "GET /api/groups/:group/event/calendar": members(),
  "POST /api/groups/:group/event/calendar": members(),
  "PATCH /api/groups/:group/me": members({ send: { body: { screen: "anonymous" } } }),
  "POST /api/groups/:group/leave": members(),
  "PATCH /api/groups/:group/members/:member": members({ ref: { name: "member", of: "carol" }, send: { body: { role: "inviter" } }, refused: "not_admin" }),
  "DELETE /api/groups/:group/members/:member": members({ ref: { name: "member", of: "carol" }, refused: "not_admin" }),
  "POST /api/groups/:group/jams": members({ send: { body: { hours: 2 } }, refused: "not_inviter" }),
  "PATCH /api/groups/:group/jams/:ref": members({ ref: { name: "ref", of: "jam" }, send: { body: { name: "Jatkot" } }, refused: "not_admin" }),
  "DELETE /api/groups/:group/jams/:ref": members({ ref: { name: "ref", of: "jam" }, refused: "not_admin" }),
  "POST /api/groups/:group/jams/:ref/share": members({ ref: { name: "ref", of: "jam" }, refused: "not_inviter" }),
  "POST /api/groups/:group/invite": members({ refused: "not_owner" }),
  "DELETE /api/groups/:group/invite": members({ refused: "not_owner" }),
  "POST /api/groups/:group/screens": members({ send: { body: { hours: 2 } }, invite: true, refused: "not_inviter" }),
  "PATCH /api/groups/:group/screens/:ref": members({ ref: { name: "ref", of: "screen" }, send: { body: { invite: null } }, invite: true, refused: "not_inviter" }),
  "PATCH /api/groups/:group/screens/:ref/look": members({ ref: { name: "ref", of: "screen" }, send: { body: { board: true } }, refused: "not_admin" }),
  "DELETE /api/groups/:group/screens/:ref": members({ ref: { name: "ref", of: "screen" }, refused: "not_admin" }),

  // The admin page
  "GET /api/admin": admins(),
  "GET /api/admin/trends": admins(),
  "GET /api/admin/growth": admins(),
  "GET /api/admin/load": admins(),
  "GET /api/admin/load/now": admins(),
  "PUT /api/admin/products/:ean": admins(() => ({ params: { ean: EAN }, body: product })),
  "DELETE /api/admin/products/:ean": admins(() => ({ params: { ean: EAN } })),
  "DELETE /api/admin/products/:ean/reports": admins(() => ({ params: { ean: EAN } })),
  "DELETE /api/admin/feedback/:id": admins(() => ({ params: { id: 1 } })),
  "PUT /api/admin/adders/:ref": admins((w) => ({ params: { ref: w.accountRef(w.alice.id) }, body: { trusted: true } })),
  "POST /api/admin/groups/find": admins((w) => ({ body: { link: `${ORIGIN}/groups/${w.shared.id}` } })),
  "PUT /api/admin/groups/:group/limit": admins((w) => ({ params: { group: w.shared.id }, body: { limit: 500 } })),
  "POST /api/admin/accounts/find": admins(() => ({ body: { login: "1" } })),
  "PUT /api/admin/accounts/:ref/restrictions": admins((w) => ({ params: { ref: w.accountRef(w.alice.id) }, body: { scope: "all", hours: 1 } })),
  "DELETE /api/admin/accounts/:ref/restrictions/:scope": admins((w) => ({ params: { ref: w.accountRef(w.carol.id), scope: "products" } })),

  // Tokens
  "GET /api/v1/estimate": { for: "token", holder: (w) => w.his.apiToken },
  "GET /api/v1/curve": { for: "token", holder: (w) => w.his.apiToken },
  "GET /api/v1/totals": { for: "token", holder: (w) => w.his.apiToken },
  "POST /api/v1/products": { for: "token", holder: (w) => w.his.apiToken, send: { body: { ean: FREE_EAN, kind: "beer", name: "Uusi", cl: 33, percent: 5 } } },
  "GET /api/v1/mixes": { for: "token", holder: (w) => w.his.apiToken },
  "DELETE /api/v1/drinks/key/:key": { for: "token", holder: (w) => w.his.apiToken, send: { params: { key: "client-key-nobodys" } } },
  "GET /api/v1/drinks": { for: "token", holder: (w) => w.his.apiToken },
  "POST /api/v1/drinks": {
    for: "token",
    holder: (w) => w.his.apiToken,
    send: { body: { cl: 33, percent: 4.7 } },
    hers: (w) => [{ body: { mixId: w.hers.mix } }, { body: { mixId: NO_ID } }],
  },
  "GET /api/v1/favorites": { for: "token", holder: (w) => w.his.apiToken },
  "POST /api/v1/favorites": {
    for: "token",
    holder: (w) => w.his.apiToken,
    send: { body: { cl: 33, percent: 4.7 } },
    hers: (w) => [{ body: { drinkId: w.hers.drink } }, { body: { drinkId: NO_ID } }],
  },
  "DELETE /api/v1/favorites/:id": { for: "token", holder: (w) => w.his.apiToken, hers: (w) => [{ params: { id: w.hers.favorite } }, { params: { id: NO_ID } }], works: 404, send: { params: { id: NO_ID } } },
  "POST /api/screen/open": anyone(404, { body: { token: "x" } }),
  "GET /api/screen": { for: "token", holder: (w) => w.bobGroup.token },
  "GET /api/screen/events": { for: "token", holder: (w) => w.bobGroup.token },
  "GET /api/screen/photo": { for: "token", holder: (w) => w.bobGroup.token, works: 404 },
  "DELETE /api/screen": { for: "token", holder: (w) => w.bobGroup.token, works: 404 }, // ends only a link that casting made
  "GET /api/download/:token": anyone(404, { params: { token: "0".repeat(64) } }),
  "POST /api/discord/activity": anyone(401, { body: { code: "x", instanceId: "i-1" } }),
  "GET /api/discord/activity/drinks": { for: "token", holder: (w) => w.activity },
  "POST /api/discord/activity/drinks": {
    for: "token",
    holder: (w) => w.activity,
    send: { body: { kind: "repeat" } },
    hers: (w) => [{ body: { kind: "favorite", id: w.hers.favorite } }, { body: { kind: "favorite", id: NO_ID } }],
  },
  "DELETE /api/discord/activity/drinks/:id": { for: "token", holder: (w) => w.activity, hers: (w) => [{ params: { id: w.hers.drink } }, { params: { id: NO_ID } }], works: 404, send: { params: { id: NO_ID } } },
  "POST /api/discord/interactions": anyone(401, { body: {} }), // signed by Discord (discord.test.ts)
  "POST /api/discord/events": anyone(401, { body: {} }),
};

// ---------- The attempts ----------

const ok = (status: number) => status >= 200 && status < 300;

/** Bob's request, which must answer nothing of Alice's and leave every row but his own as it was. */
async function asBob(w: World, key: string, sent: Sent, headers: Record<string, string> = { cookie: w.cookieOf(w.bob.id) }) {
  const before = notBobs(w);
  const res = await send(w, key, sent, headers);
  expect(res.status).toBeLessThan(500);
  expect(res.text).not.toContain(SECRET);
  expect(res.text).not.toContain(w.alice.id);
  expect(notBobs(w)).toEqual(before);
  return res;
}

/** With Alice's ids Bob hears the same as with ids nobody has, and it is a refusal unless `may`. */
async function sameAsNobodys(w: World, key: string, [hers, nobodys]: [Sent, Sent], headers?: Record<string, string>, may = false) {
  const got = await asBob(w, key, hers, headers);
  expect(got).toEqual(await asBob(w, key, nobodys, headers));
  if (!may) expect([400, 404]).toContain(got.status);
}

const expectWorks = (res: { status: number; text: string }, works: number | undefined) => {
  if (works !== undefined) expect(res.status).toBe(works);
  else if (!ok(res.status)) throw new Error(`it doesn't work for the person it is for: ${res.status} ${res.text.slice(0, 200)}`);
};

const with_ = (a: Sent, b: Sent): Sent => ({ ...a, ...b, params: { ...a.params, ...b.params } });

async function attempt(key: string, a: Access) {
  const w = world();
  const hers = w.cookieOf(w.alice.id);
  const his = w.cookieOf(w.bob.id);
  /** No session, but every token there is that isn't one. */
  const noSession = (sent: Sent) => send(w, key, sent, { cookie: `__Host-kili-screen=${w.shared.token}`, authorization: `Bearer ${w.activity}` });

  switch (a.for) {
    case "anyone":
      expect((await asBob(w, key, a.send ?? {}, {})).status).toBe(a.status);
      return;

    case "own account": {
      const sent = await a.send!(w);
      expect((await noSession(sent)).status).toBe(401);
      if (a.hers) await sameAsNobodys(w, key, a.hers(w), undefined, true);
      // Saying whose account it is changes nothing.
      const claim = { userId: w.alice.id, accountId: w.alice.id, user_id: w.alice.id, account: w.alice.id, user: w.alice.id };
      const plain = sent.body === undefined || (typeof sent.body === "object" && !(sent.body instanceof Uint8Array));
      const claimed = { ...sent, query: { ...sent.query, ...claim }, body: plain ? { ...(sent.body as object), ...claim } : sent.body };
      expectWorks(await asBob(w, key, claimed, { cookie: his, "x-user-id": w.alice.id }), a.works);
      return;
    }

    case "own thing": {
      const pair = a.thing(w);
      expect((await noSession(pair[0])).status).toBe(401);
      await sameAsNobodys(w, key, pair);
      expectWorks(await send(w, key, pair[0], { cookie: hers }), a.works);
      return;
    }

    case "members": {
      const to = (group: string, ref?: string, more: Sent = {}): Sent => with_(with_(a.send ?? {}, more), { params: { group, ...(a.ref ? { [a.ref.name]: ref! } : {}) } });
      const refOf = (g: World["aliceGroup"]) => (a.ref ? g[a.ref.of] : undefined);
      const right = to(w.aliceGroup.id, refOf(w.aliceGroup));
      expect((await noSession(right)).status).toBe(401);
      await sameAsNobodys(w, key, [right, to(NO_GROUP, refOf(w.aliceGroup))]);
      // His own group, with the ref of something in hers.
      if (a.ref) await sameAsNobodys(w, key, [to(w.bobGroup.id, refOf(w.aliceGroup)), to(w.bobGroup.id, NO_REF)]);
      if (a.invite) {
        const show = (invite: string) => to(w.bobGroup.id, refOf(w.bobGroup), { body: { hours: 2, invite } });
        await sameAsNobodys(w, key, [show(w.aliceGroup.jam), show(NO_REF)]);
      }
      if (a.refused) {
        const res = await asBob(w, key, to(w.shared.id, refOf(w.shared)));
        expect(res).toEqual({ status: 403, text: JSON.stringify({ error: a.refused }) });
      }
      const works = await send(w, key, right, { cookie: hers });
      expectWorks(works, a.works);
      if (a.works === 404) expect(works.text).not.toContain("not_found");
      return;
    }

    case "admins": {
      const sent = a.send?.(w) ?? {};
      expect((await noSession(sent)).status).toBe(401);
      expect(await asBob(w, key, sent)).toEqual({ status: 404, text: JSON.stringify({ error: "not_found" }) });
      expect((await send(w, key, sent, { cookie: w.cookieOf(w.dana.id) })).status).toBe(403); // signed in without the passkey
      expectWorks(await send(w, key, sent, { cookie: w.cookieOf(w.dana.id, "cGFzc2tleSdana") }), undefined);
      return;
    }

    case "token": {
      const sent = a.send ?? {};
      const origin = key.includes("/discord/") ? ACTIVITY_ORIGIN : ORIGIN;
      expect((await send(w, key, sent, { cookie: his, origin })).status).toBe(401); // a session isn't a token
      expect((await send(w, key, sent, { cookie: hers, authorization: "Bearer nobodys", origin })).status).toBe(401);
      if (key.includes("/discord/")) expect((await send(w, key, sent, { authorization: `Bearer ${w.bobGroup.token}`, origin })).status).toBe(401); // nor is a screen's token the Activity's
      const holder = { authorization: `Bearer ${a.holder(w)}`, origin };
      if (a.hers) await sameAsNobodys(w, key, a.hers(w), holder);
      expectWorks(await asBob(w, key, sent, holder), a.works);
      return;
    }
  }
}

describe("every route as the wrong user", () => {
  const { routes } = createWebApp(options(setup().services));
  const served = Object.entries(routes).flatMap(([path, methods]) => Object.keys(methods as object).map((m) => `${m} ${path}`));

  test("every route says who it is for", () => {
    expect(served.filter((key) => !ROUTES[key])).toEqual([]); // add it to ROUTES above
    expect(Object.keys(ROUTES).filter((key) => !served.includes(key))).toEqual([]);
  });

  for (const [key, access] of Object.entries(ROUTES)) test(`${key}: ${access.for}`, () => attempt(key, access));

  test("a personal API token opens nothing but /api/v1", async () => {
    const w = world();
    const others = served.filter((key) => ROUTES[key]!.for !== "anyone" && !key.includes(" /api/v1/"));
    expect(others.length).toBeGreaterThan(100);
    const before = notBobs(w);
    for (const key of others) {
      const params = Object.fromEntries([...key.matchAll(/:(\w+)/g)].map((m) => [m[1]!, "1"]));
      const origin = key.includes(" /api/discord/") ? ACTIVITY_ORIGIN : ORIGIN;
      expect(`${key} ${(await send(w, key, { params, body: {} }, { authorization: `Bearer ${w.hers.apiToken}`, origin })).status}`).toBe(`${key} 401`);
    }
    expect(notBobs(w)).toEqual(before);
  });

  // Ids in the body, by the kind of drink.
  for (const [kind, field, id] of [
    ["favorite", "id", "favorite"],
    ["mix", "id", "mix"],
    ["again", "drinkId", "drink"],
  ] as const) {
    test(`logging a drink from someone else's ${id}`, async () => {
      const w = world();
      const body = (v: number) => ({ body: { kind, [field]: v } });
      await sameAsNobodys(w, "POST /api/drinks", [body(w.hers[id]), body(NO_ID)]);
      expectWorks(await asBob(w, "POST /api/drinks", body(w.his[id])), undefined);
    });
  }

  test("taking back someone else's drink with a token answers as for a key nobody has", async () => {
    const w = world();
    const holder = { authorization: `Bearer ${w.his.apiToken}` };
    await sameAsNobodys(w, "DELETE /api/v1/drinks/key/:key", [{ params: { key: w.hers.clientKey } }, { params: { key: "client-key-nobodys" } }], holder, true);
  });

  test("logging someone else's favourite with a token", async () => {
    const w = world();
    const holder = { authorization: `Bearer ${w.his.apiToken}` };
    await sameAsNobodys(w, "POST /api/v1/drinks", [{ body: { favoriteId: w.hers.favorite } }, { body: { favoriteId: NO_ID } }], holder);
  });

  test("someone else's export can't be imported", async () => {
    for (const key of ["POST /api/account/import", "POST /api/account/import-zip"]) {
      const w = world();
      const drinks = w.services.drinks.last(w.bob.id);
      const res = await asBob(w, key, await (ROUTES[key] as Extract<Access, { for: "own account" }>).send!(w));
      expect(JSON.parse(res.text)).toMatchObject({ ok: false });
      expect(w.services.drinks.last(w.bob.id)).toEqual(drinks);
    }
  });

  test("someone else's barcode product can't be changed or deleted", async () => {
    const w = world();
    for (const [key, body] of [["PUT /api/barcodes/:ean/product", product], ["DELETE /api/barcodes/:ean/product", undefined]] as const) {
      expect(await asBob(w, key, { params: { ean: EAN }, body })).toEqual({ status: 403, text: JSON.stringify({ error: "not_allowed" }) });
      expectWorks(await send(w, key, { params: { ean: EAN }, body }, { cookie: w.cookieOf(w.alice.id) }), undefined);
    }
  });
});
