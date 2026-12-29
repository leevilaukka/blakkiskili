// Where new people come from (SIGNUP_SOURCES): the address, the counts, and every way to sign up on
// the site. The bot's own way is in bot.test.ts.

import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { sourceOfUrl } from "../web/src/lib/auth/signupsource-core.ts";
import { DAY_MS } from "../src/lib/units.ts";
import { serveTestApp, setup } from "./helpers.ts";

const BOT_TOKEN = "123:TEST";
const ORIGIN = "https://kili.test";
const PROFILE = { name: "Kalle", weight: 80, height: 180, gender: "mies", acceptTerms: true };

const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world({ local = true } = {}) {
  const w = setup();
  const githubFetch = (async (input: string | URL | Request) =>
    String(input).includes("access_token") ? Response.json({ access_token: "gho", token_type: "bearer", scope: "" }) : Response.json({ id: 77 })) as typeof fetch;
  const app = serveTestApp({ services: w.services, botToken: BOT_TOKEN, botUsername: "kili_bot", origin: ORIGIN, auth: { github: { clientId: "c", clientSecret: "s" }, passkeys: false, local }, githubFetch });
  apps.push(app);
  const jar = new Map<string, string>();
  const call = async (method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1", "content-type": "application/json" });
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    for (const c of res.headers.getSetCookie()) {
      const [name, value] = c.split(";")[0]!.split("=") as [string, string];
      if (c.includes("Max-Age=0")) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  const telegram = (fields: Record<string, string | number>) => {
    const all: Record<string, string | number> = { auth_date: Math.floor(w.clock.now / 1000), ...fields };
    const text = Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join("\n");
    return { ...all, hash: createHmac("sha256", createHash("sha256").update(BOT_TOKEN).digest()).update(text).digest("hex") };
  };
  /** Starts signing in with GitHub, and the callback's answer to it. */
  const github = async (source: unknown, answer: Record<string, string> = { code: "abc" }) => {
    const { url } = (await (await call("POST", "/api/auth/github/start", { source })).json()) as { url: string };
    return call("GET", `/api/auth/github/callback?${new URLSearchParams({ ...answer, state: new URL(url).searchParams.get("state")! })}`);
  };
  return { ...w, call, telegram, github, sources: () => w.services.stats.signupSources() };
}

describe("the address", () => {
  const read = (path: string) => sourceOfUrl(new URL(path, ORIGIN));

  test("a known source is a visit, and is taken off the address", () => {
    expect(read("/?from=alkometriikka")).toEqual({ source: "alkometriikka", visit: true, stripped: "/" });
    expect(read("/help?lang=sv&from=alkometriikka#faq")).toEqual({ source: "alkometriikka", visit: true, stripped: "/help?lang=sv#faq" });
  });

  test("coming back from a sign-in isn't a new visit, and its fragment stays", () => {
    expect(read("/login?from=alkometriikka#tgAuthResult=abc")).toEqual({ source: "alkometriikka", visit: false, stripped: "/login#tgAuthResult=abc" });
    expect(read("/signup?from=alkometriikka")).toEqual({ source: "alkometriikka", visit: false, stripped: "/signup" });
  });

  test("anything else is left alone, the logbook's dates too", () => {
    for (const path of ["/", "/?from=muualta", "/logbook?range=custom&from=2026-12-01&to=2026-12-02"]) expect(read(path)).toBeNull();
  });
});

describe("the counts", () => {
  test("visits and local accounts, over 30 days and all time", async () => {
    const w = world();
    expect((await w.call("POST", "/api/signup-source", { source: "alkometriikka", event: "visit" })).status).toBe(200);
    w.clock.now += 40 * DAY_MS;
    await w.call("POST", "/api/signup-source", { source: "alkometriikka", event: "visit" });
    await w.call("POST", "/api/signup-source", { source: "alkometriikka", event: "local" });
    expect(w.sources()).toEqual([
      { source: "alkometriikka", visits: { last30: 1, total: 2 }, accounts: { last30: 0, total: 0 }, local: { last30: 1, total: 1 }, methods: [] },
    ]);
  });

  test("an unknown source, an account claimed by the page, and local accounts when they're off are refused", async () => {
    const w = world({ local: false });
    for (const body of [{ source: "muualta", event: "visit" }, { source: "alkometriikka", event: "account" }, { source: "alkometriikka", event: "local" }, {}]) {
      expect((await w.call("POST", "/api/signup-source", body)).status).toBe(400);
    }
    expect(w.sources()).toEqual([]);
  });
});

describe("signing up", () => {
  test("with Telegram on the site: an account under the bot's name, counted once", async () => {
    const w = world();
    const login = async () => {
      const { state } = (await (await w.call("POST", "/api/auth/telegram/start")).json()) as { state: string };
      return w.call("POST", "/api/auth/telegram", { state, user: w.telegram({ id: 999, first_name: "Kalle", last_name: "K", username: "kalle" }) });
    };
    expect((await login()).status).toBe(404);
    expect(await (await w.call("GET", "/api/auth/signup")).json()).toEqual({ method: "telegram", name: "kalle" });
    expect((await w.call("POST", "/api/auth/signup", { ...PROFILE, name: "", source: "alkometriikka" })).status).toBe(200);
    expect(((await (await w.call("GET", "/api/me")).json()) as { name: string }).name).toBe("kalle");
    const profile = w.services.accounts.byIdentity(w.services.identities.key({ platform: "telegram", platformUserId: 999 }))!;
    expect(profile).toMatchObject({ name: "kalle", fullName: "Kalle K", nameFollows: "telegram" });
    w.clock.now += 1000; // Telegram signs each sign-in anew
    expect((await login()).status).toBe(200); // the same login signs in from now on
    expect(w.sources()[0]).toMatchObject({ accounts: { last30: 1, total: 1 }, methods: [{ method: "telegram", last30: 1, total: 1 }] });
  });

  test("through a provider the source comes back with the redirect", async () => {
    const w = world();
    expect((await w.github("alkometriikka")).headers.get("location")).toBe("/signup?from=alkometriikka");
    await w.call("POST", "/api/auth/signup", { ...PROFILE, source: "alkometriikka" });
    expect(w.sources()[0]!.methods).toEqual([{ method: "github", last30: 1, total: 1 }]);
    // Cancelled there: back to the sign-in page, which still knows it.
    expect((await w.github("alkometriikka", { error: "access_denied" })).headers.get("location")).toBe("/login?from=alkometriikka#error=cancelled");
  });

  test("an unknown source never reaches an address or the counts", async () => {
    const w = world();
    expect((await w.github("//evil.example")).headers.get("location")).toBe("/signup");
    expect((await w.call("POST", "/api/auth/signup", { ...PROFILE, source: "//evil.example" })).status).toBe(200);
    expect(w.sources()).toEqual([]);
  });
});

describe("the site used without an account", () => {
  test("begun and used are counted per day, without who", async () => {
    const w = world();
    const say = (event: unknown) => w.call("POST", "/api/local-account/event", { event }).then((r) => r.status);
    expect([await say("started"), await say("used"), await say("used")]).toEqual([200, 200, 200]);
    w.clock.now += DAY_MS;
    expect(await say("used")).toBe(200);
    expect(await say("moved")).toBe(400); // only a real move counts
    const { started, moved, daily } = w.services.stats.localAccounts();
    expect({ started, moved }).toEqual({ started: { last30: 1, total: 1 }, moved: { last30: 0, total: 0 } });
    expect(daily).toHaveLength(30);
    expect(daily.slice(-2).map(({ started, used }) => ({ started, used }))).toEqual([{ started: 1, used: 2 }, { started: 0, used: 1 }]);
    w.clock.now += 40 * DAY_MS;
    expect(w.services.stats.localAccounts().started).toEqual({ last30: 0, total: 1 });
  });

  test("not counted where local accounts are off", async () => {
    const w = world({ local: false });
    expect((await w.call("POST", "/api/local-account/event", { event: "used" })).status).toBe(400);
    expect(w.db.query("SELECT * FROM local_account_usage").all()).toEqual([]);
  });
});
