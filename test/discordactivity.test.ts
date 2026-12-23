// The Discord Activity (web/src/routes/discord): its sign-in endpoint, the screen token it gets,
// the bearer-token screen routes, the one extra origin, and the page's framing policy.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityInstance } from "../src/discord/api.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { MINUTE_MS } from "../src/lib/units.ts";
import { ACTIVITY_SCREEN_TTL_MS, MAX_ACTIVITY_SCREENS_PER_GROUP, MAX_SCREENS_PER_TARGET } from "../src/services/screens.ts";
import { ACTIVITY_UNDO_MS } from "../src/server/api/activitydrinks.ts";
import { StaticSite } from "../src/server/static.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const APP_ID = "100000000000000001";
const ACTIVITY_ORIGIN = `https://${APP_ID}.discordsays.com`;
const GUILD = "500000000000000005";
const OTHER_GUILD = "500000000000000006";
const INSTANCE = "i-1234567890";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const apps: ReturnType<typeof serveTestApp>[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Discord's OAuth: each code is one person's; the Activity's exchange has no redirect URI or PKCE. */
function fakeOAuth() {
  const codes = new Map<string, string>(); // code → Discord user id
  const requests: URLSearchParams[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://discord.com/api/oauth2/token") {
      const form = new URLSearchParams(String(init?.body));
      requests.push(form);
      const user = codes.get(form.get("code") ?? "");
      return user ? Response.json({ access_token: `access-${user}`, token_type: "Bearer" }) : Response.json({ error: "invalid_grant" }, { status: 400 });
    }
    if (url === "https://discord.com/api/v10/users/@me") {
      const token = new Headers(init?.headers).get("authorization") ?? "";
      const m = /^Bearer access-(\d+)$/.exec(token);
      return m ? Response.json({ id: m[1] }) : Response.json({ message: "401" }, { status: 401 });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { codes, requests, fetchFn };
}

function world(opts: { activity?: boolean } = {}) {
  const w = setup();
  const user = (id: number, name: string, full: string) => w.services.accounts.register(tg(id), { name, fullName: full, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = user(1, "alice", "Alice Aalto");
  const bob = user(2, "bob", "Bob Berg");
  // The server's group, made by their /moro there.
  w.services.groups.joinDiscord(alice.id, GUILD, "Bileet");
  w.services.groups.joinDiscord(bob.id, GUILD, "Bileet");
  const group = w.services.groups.get(w.services.groups.discordGroupId(GUILD))!;

  const oauth = fakeOAuth();
  const instances = new Map<string, ActivityInstance>();
  const instanceCalls: string[] = [];
  let discordDown = false;
  const app = serveTestApp({
    services: w.services,
    botToken: "1:x",
    botUsername: "kili",
    origin: ORIGIN,
    auth: { discord: { clientId: APP_ID, clientSecret: "client-secret" }, passkeys: false, local: false },
    discordFetch: oauth.fetchFn,
    discordBot: { handle: async () => Response.json({ type: 1 }), handleEvent: async () => new Response(null, { status: 204 }) },
    ...(opts.activity === false
      ? {}
      : {
          discordActivity: {
            applicationId: APP_ID,
            instance: async (id: string) => {
              instanceCalls.push(id);
              if (discordDown) throw new Error("Discord GET: 503");
              return instances.get(id) ?? null;
            },
          },
        }),
    live: { tickMs: 1_000_000, minGapMs: 10 },
  });
  apps.push(app);

  /** Someone in a voice channel of `guild` opens the Activity: their code and the instance they're in. */
  let n = 0;
  const join = (userId: string, guild: string | null = GUILD, instanceId = INSTANCE) => {
    const existing = instances.get(instanceId);
    instances.set(instanceId, { instanceId, guildId: guild, channelId: "700000000000000007", users: [...(existing?.users ?? []), userId] });
    const code = `code-${(n += 1)}`;
    oauth.codes.set(code, userId);
    return code;
  };
  const post = (body: unknown, headers: Record<string, string> = { origin: ACTIVITY_ORIGIN, "x-kili": "1" }) =>
    app(new Request(`${ORIGIN}/api/discord/activity`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  const open = async (code: string, instanceId = INSTANCE) => {
    const res = await post({ code, instanceId });
    return { status: res.status, body: (await res.json()) as any };
  };
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const screen = (token: string) => app(new Request(`${ORIGIN}/api/screen`, { headers: bearer(token) }));
  return { ...w, alice, bob, group, app, oauth, instances, instanceCalls, join, post, open, bearer, screen, setDown: (v: boolean) => (discordDown = v) };
}

function reader(res: Response) {
  const r = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  return {
    async next(timeoutMs = 500): Promise<{ event: string; data: any } | null> {
      for (;;) {
        const end = buf.indexOf("\n\n");
        if (end >= 0) {
          const raw = buf.slice(0, end);
          buf = buf.slice(end + 2);
          if (raw.startsWith(":")) continue; // keepalive
          return { event: /event: (\w+)/.exec(raw)![1]!, data: JSON.parse(/data: (.*)/.exec(raw)![1]!) };
        }
        const chunk = await Promise.race([r.read(), sleep(timeoutMs).then(() => null)]);
        if (!chunk || chunk.done) return null;
        buf += dec.decode(chunk.value);
      }
    },
    cancel: () => r.cancel(),
  };
}

describe("Discord Activity: sign-in", () => {
  test("a participant gets an hour's screen token of the server's group; names follow the screen rules", async () => {
    const w = world();
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    w.services.drinks.add(w.bob.id, findPreset("b33a")!.mg, "y", { at: w.clock.now - 20 * MINUTE_MS });
    // Shown by the Discord login's own names, never the account's Telegram ones.
    const discord = { platform: "discord", platformUserId: "800000000000000009" } as const;
    w.services.identities.link(w.bob.id, discord);
    w.services.identities.setNames(w.services.identities.key(discord), "bob_dc", "Bob Discord");
    w.services.groups.setScreen(w.alice.id, w.group.id, "anonymous");

    const r = await w.open(w.join("800000000000000008"));
    expect(r.status).toBe(200);
    expect(r.body.accessToken).toBe("access-800000000000000008");
    expect(r.body.expiresAt).toBe(w.clock.now + ACTIVITY_SCREEN_TTL_MS);
    // The code is exchanged as the SDK's authorize gives it: no redirect URI, no PKCE verifier.
    const form = w.oauth.requests.at(-1)!;
    expect(form.get("redirect_uri")).toBeNull();
    expect(form.get("code_verifier")).toBeNull();
    expect(form.get("client_id")).toBe(APP_ID);

    const view = (await (await w.screen(r.body.token)).json()) as any;
    expect(view.title).toBe("Bileet");
    const text = JSON.stringify(view);
    expect(text).not.toContain("Alice");
    expect(text).toContain("Nimetön 1");
    expect(text).toContain("Bob Discord");
    expect(text).not.toContain("Bob Berg");
    for (const p of [w.alice, w.bob]) expect(text).not.toContain(p.id);
    // Someone who stays off screens isn't in the Activity either.
    w.services.groups.setScreen(w.alice.id, w.group.id, "absent");
    expect(((await (await w.screen(r.body.token)).json()) as any).members.map((m: any) => m.name)).toEqual(["Bob Discord"]);

    // The site tells the page which application it is.
    expect(((await (await w.app(new Request(`${ORIGIN}/api/config`))).json()) as any).discordActivity).toBe(APP_ID);
  });

  test("the server comes from Discord's instance, never from the page", async () => {
    const w = world();
    // An Activity on another server: whatever the page claims, that server has no group.
    const code = w.join("800000000000000008", OTHER_GUILD, "i-other");
    const r = await w.post({ code, instanceId: "i-other", guildId: GUILD });
    expect(r.status).toBe(404);
    expect(((await r.json()) as any).error).toBe("no_group");
    expect(w.instanceCalls).toEqual(["i-other"]);
    // In a DM call there's no server at all.
    expect((await w.open(w.join("800000000000000009", null, "i-dm"), "i-dm")).body.error).toBe("no_group");
  });

  test("only someone in the instance, with a code Discord accepts", async () => {
    const w = world();
    w.join("800000000000000008");
    // Someone else's code for this instance: they aren't in it.
    w.oauth.codes.set("stranger", "800000000000000010");
    expect(await w.open("stranger")).toMatchObject({ status: 403, body: { error: "not_in_activity" } });
    // An instance Discord doesn't know.
    w.oauth.codes.set("lost", "800000000000000008");
    expect(await w.open("lost", "i-unknown")).toMatchObject({ status: 403, body: { error: "not_in_activity" } });
    expect(await w.open("made-up")).toMatchObject({ status: 401, body: { error: "exchange_failed" } });
    for (const body of [{}, { code: 5, instanceId: INSTANCE }, { code: "x".repeat(201), instanceId: INSTANCE }, { code: "c", instanceId: "../x" }]) {
      expect((await w.post(body)).status).toBe(400);
    }
    // Discord unreachable: no token, a retryable error.
    w.setDown(true);
    expect(await w.open(w.join("800000000000000011"))).toMatchObject({ status: 502, body: { error: "discord_unavailable" } });
  });

  test("exactly the Activity's origin, with the custom header, and only on the Activity's endpoint", async () => {
    const w = world();
    const body = { code: w.join("800000000000000008"), instanceId: INSTANCE };
    expect((await w.post(body, {})).status).toBe(403);
    expect((await w.post(body, { origin: ACTIVITY_ORIGIN })).status).toBe(403);
    expect((await w.post(body, { origin: "https://999.discordsays.com", "x-kili": "1" })).status).toBe(403);
    expect((await w.post(body, { origin: `${ACTIVITY_ORIGIN}.evil.test`, "x-kili": "1" })).status).toBe(403);
    expect((await w.post(body, { origin: "https://discord.com", "x-kili": "1" })).status).toBe(403);
    // Our own origin works too (the page in a browser during development).
    expect((await w.post(body, { origin: ORIGIN, "x-kili": "1" })).status).toBe(200);

    // Any other write from the Activity's origin is refused, signed in or not.
    const cookie = `__Host-kili=${w.services.webSessions.createSession(w.alice.id, null).sessionToken}`;
    const other = await w.app(
      new Request(`${ORIGIN}/api/groups`, { method: "POST", headers: { cookie, origin: ACTIVITY_ORIGIN, "x-kili": "1", "content-type": "application/json" }, body: JSON.stringify({ name: "x" }) }),
    );
    expect(other.status).toBe(403);
  });

  test("off unless the bot is configured", async () => {
    const w = world({ activity: false });
    expect((await w.post({ code: "c", instanceId: INSTANCE })).status).toBe(404);
    expect(((await (await w.app(new Request(`${ORIGIN}/api/config`))).json()) as any).discordActivity).toBeNull();
  });
});

describe("Discord Activity: screen tokens", () => {
  test("one per person per instance: a new one replaces theirs; they last an hour", async () => {
    const w = world();
    const code1 = w.join("800000000000000008");
    const first = (await w.open(code1)).body.token;
    w.oauth.codes.set("again", "800000000000000008");
    const second = (await w.open("again")).body.token;
    expect((await w.screen(first)).status).toBe(401);
    expect((await w.screen(second)).status).toBe(200);
    // Someone else in the same instance has their own.
    const other = (await w.open(w.join("800000000000000009"))).body.token;
    expect((await w.screen(second)).status).toBe(200);
    expect((await w.screen(other)).status).toBe(200);

    w.clock.now += ACTIVITY_SCREEN_TTL_MS;
    expect((await w.screen(second)).status).toBe(401);
  });

  test("they don't use up the group's screen links, have their own cap, and aren't listed as links", async () => {
    const w = world();
    for (let i = 0; i < MAX_SCREENS_PER_TARGET; i += 1) expect(w.services.screens.create({ groupId: w.group.id }, w.alice.id)).not.toBe("limit");
    expect((await w.open(w.join("800000000000000008"))).status).toBe(200);
    expect(w.services.screens.list({ groupId: w.group.id })).toHaveLength(MAX_SCREENS_PER_TARGET);

    for (let i = 1; i < MAX_ACTIVITY_SCREENS_PER_GROUP; i += 1) expect(w.services.screens.createActivity(w.group.id, "i-many", String(i))).not.toBe("limit");
    expect(w.services.screens.createActivity(w.group.id, "i-many", "999")).toBe("limit");
    expect((await w.open(w.join("800000000000000009"))).body.error).toBe("too_many_screens");
    // Expired ones are pruned.
    w.clock.now += ACTIVITY_SCREEN_TTL_MS;
    expect(w.services.screens.prune()).toBeGreaterThanOrEqual(MAX_ACTIVITY_SCREENS_PER_GROUP);
  });

  test("the live stream takes the bearer token and follows the server's group", async () => {
    const w = world();
    const token = (await w.open(w.join("800000000000000008"))).body.token;
    const tv = reader(await w.app(new Request(`${ORIGIN}/api/screen/events`, { headers: w.bearer(token) })));
    expect((await tv.next())!.data.title).toBe("Bileet");
    w.services.drinks.add(w.bob.id, findPreset("b50")!.mg, "x", { at: w.clock.now - MINUTE_MS });
    expect((await tv.next())!.event).toBe("update");
    await tv.cancel();
  });

  test("the bearer token works on the screen routes only, and a wrong one is refused", async () => {
    const w = world();
    const token = (await w.open(w.join("800000000000000008"))).body.token;
    expect((await w.app(new Request(`${ORIGIN}/api/me`, { headers: w.bearer(token) }))).status).toBe(401);
    expect((await w.screen("x".repeat(32))).status).toBe(401);
    expect((await w.app(new Request(`${ORIGIN}/api/screen`, { headers: { authorization: "Basic abc" } }))).status).toBe(401);
    // A normal screen link works with the header too.
    const link = w.services.screens.create({ groupId: w.group.id }, w.alice.id);
    if (link === "limit") throw new Error("limit");
    expect((await w.screen(link.token)).status).toBe(200);
  });
});

describe("Discord Activity: logging drinks", () => {
  const CARL = "800000000000000008";

  async function opened(opts: { account?: boolean; member?: boolean } = {}) {
    const w = world();
    const register = () =>
      w.services.accounts.register({ platform: "discord", platformUserId: CARL }, { name: "carl", fullName: "Carl", weight: 80, height: 180, gender: "mies" }).profile;
    const carl = opts.account === false ? null : register();
    if (carl && opts.member !== false) w.services.groups.joinDiscord(carl.id, GUILD, "Bileet");
    const token: string = (await w.open(w.join(CARL))).body.token;
    const call = async (method: string, path = "", body?: unknown, headers: Record<string, string> = {}) => {
      const res = await w.app(
        new Request(`${ORIGIN}/api/discord/activity/drinks${path}`, {
          method,
          headers: { ...w.bearer(token), origin: ACTIVITY_ORIGIN, "x-kili": "1", "content-type": "application/json", ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      return { status: res.status, body: (await res.json()) as any };
    };
    return { ...w, carl: carl!, register, token, call };
  }

  test("the holder logs to their own account, and the chart follows", async () => {
    const w = await opened();
    expect((await w.call("GET")).body).toEqual({ account: true, member: true, permille: 0, favorites: [], last: null });
    const tv = reader(await w.app(new Request(`${ORIGIN}/api/screen/events`, { headers: w.bearer(w.token) })));
    await tv.next();

    const r = await w.call("POST", "", { kind: "preset", id: "b50" });
    expect(r.status).toBe(201);
    expect(r.body.drink.description).toBe(findPreset("b50")!.name);
    expect(r.body.state.last.id).toBe(r.body.drink.id);
    expect((await tv.next())!.event).toBe("update");
    await tv.cancel();

    expect((await w.call("POST", "", { kind: "repeat" })).status).toBe(201);
    expect((await w.call("POST", "", { kind: "custom", cl: 4, percent: 40 })).status).toBe(201);
    w.services.favorites.add(w.carl.id, w.services.drinks.last(w.carl.id)!);
    const [fav] = (await w.call("GET")).body.favorites;
    expect((await w.call("POST", "", { kind: "favorite", id: fav.id })).status).toBe(201);
    expect(w.services.drinks.since(w.carl.id, 0)).toHaveLength(4);
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(0);

    // Which product a drink was stays out of the answers: the popup shows no photos.
    w.clock.now += MINUTE_MS;
    w.services.favorites.add(w.carl.id, w.services.drinks.add(w.carl.id, 13_000, "Tuote 0,33 l", { productId: "700051" }));
    const state = (await w.call("GET")).body;
    expect(state.last.description).toBe("Tuote 0,33 l");
    for (const item of [state.last, ...state.favorites]) expect(item).not.toHaveProperty("productId");
  });

  test("drinks are named in the holder's language, as the bot names them", async () => {
    const w = await opened();
    w.services.accounts.setLocale(w.carl.id, "en");
    expect((await w.call("POST", "", { kind: "preset", id: "lonk" })).body.drink.description).toBe("Long drink 33cl 5.3%");
    expect((await w.call("POST", "", { kind: "custom", cl: 4, percent: 40 })).body.drink.description).toBe("Custom drink - 4cl 40%");
  });

  test("the sign-in is in the holder's export, and deleting the account unlinks it", async () => {
    const w = await opened();
    const gdpr = w.services.accounts.exportGdpr(w.carl.id)!["logins.json"] as any;
    expect(gdpr.activitySignIns).toEqual([{ groupId: w.group.id, createdAt: expect.any(String), expiresAt: expect.any(String) }]);
    expect(w.services.screens.activityViewer(w.token)).not.toBeNull();

    w.services.accounts.delete(w.carl.id);
    expect(w.services.screens.activityViewer(w.token)).toBeNull();
    // Anyone in the call may still watch.
    expect((await w.screen(w.token)).status).toBe(200);
  });

  test("undo takes back only the holder's own recent drinks", async () => {
    const w = await opened();
    const theirs = w.services.drinks.add(w.alice.id, 10_000, "x");
    expect((await w.call("DELETE", `/${theirs.id}`)).status).toBe(404);
    const own = (await w.call("POST", "", { kind: "preset", id: "b50" })).body.drink;
    expect((await w.call("DELETE", `/${own.id}`)).body.last).toBeNull();
    const old = w.services.drinks.add(w.carl.id, 10_000, "y", { at: w.clock.now - ACTIVITY_UNDO_MS - 1 });
    expect(await w.call("DELETE", `/${old.id}`)).toMatchObject({ status: 409, body: { error: "too_old" } });
    expect(w.services.drinks.since(w.alice.id, 0)).toHaveLength(1);
    expect(w.services.drinks.since(w.carl.id, 0)).toHaveLength(1);
  });

  test("no products or backdating, and the same limits on custom drinks", async () => {
    const w = await opened();
    for (const body of [{ kind: "product", productId: "1", serving: "x" }, { kind: "preset", id: "b50", at: w.clock.now - MINUTE_MS }, {}]) {
      expect((await w.call("POST", "", body)).status).toBe(400);
    }
    expect((await w.call("POST", "", { kind: "custom", cl: 250, percent: 99 })).status).toBe(422);
    expect(w.services.drinks.since(w.carl.id, 0)).toHaveLength(0);
  });

  test("without an account nothing is logged; a /moro afterwards counts", async () => {
    const w = await opened({ account: false });
    expect((await w.call("GET")).body).toEqual({ account: false });
    expect(await w.call("POST", "", { kind: "preset", id: "b50" })).toMatchObject({ status: 404, body: { error: "no_account" } });
    const carl = w.register();
    expect((await w.call("GET")).body).toMatchObject({ account: true, member: false });
    expect((await w.call("POST", "", { kind: "preset", id: "b50" })).status).toBe(201);
    expect(w.services.drinks.since(carl.id, 0)).toHaveLength(1);
  });

  test("only an Activity token, from the Activity's or our origin", async () => {
    const w = await opened();
    const drink = { kind: "preset", id: "b50" };
    expect((await w.call("POST", "", drink, { origin: "https://evil.test" })).status).toBe(403);
    expect((await w.call("POST", "", drink, { "x-kili": "" })).status).toBe(403);
    const link = w.services.screens.create({ groupId: w.group.id }, w.alice.id);
    if (link === "limit") throw new Error("limit");
    expect((await w.call("GET", "", undefined, w.bearer(link.token))).status).toBe(401);
    expect((await w.call("POST", "", drink, w.bearer(link.token))).status).toBe(401);
    w.clock.now += ACTIVITY_SCREEN_TTL_MS;
    expect((await w.call("POST", "", drink)).status).toBe(401);
    expect(w.services.drinks.since(w.carl.id, 0)).toHaveLength(0);
  });
});

describe("Discord Activity: the page", () => {
  function site(activity?: { applicationId: string }) {
    const root = mkdtempSync(join(tmpdir(), "kili-activity-"));
    dirs.push(root);
    mkdirSync(join(root, "_app"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<html><head></head><body><script>window.x=1</script></body></html>");
    return new StaticSite(root, undefined, activity);
  }
  const ancestors = (res: Response) => /frame-ancestors ([^;]*)/.exec(res.headers.get("content-security-policy") ?? "")![1];

  test("only /discord may be framed, and only by Discord", async () => {
    const s = site({ applicationId: APP_ID });
    const page = await s.serve("/discord");
    expect(ancestors(page)).toBe(`https://discord.com https://ptb.discord.com https://canary.discord.com https://${APP_ID}.discordsays.com`);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    for (const p of ["/", "/screen", "/groups/abc", "/discord/x", "/login"]) expect(ancestors(await s.serve(p))).toBe("'none'");
    // Without the bot, nothing may be framed.
    expect(ancestors(await site().serve("/discord"))).toBe("'none'");
  });

  test("Discord's start URL (the mapping's root with its launch parameters) goes to /discord with them", async () => {
    const s = site({ applicationId: APP_ID });
    const q = "?instance_id=i-1&location_id=l&launch_id=x&channel_id=7&frame_id=f&platform=desktop";
    const res = await s.serve("/", q);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/discord${q}`);
    expect((await s.serve("/", "?frame_id=f")).status).toBe(200);
    expect((await site().serve("/", q)).status).toBe(200);
  });
});
