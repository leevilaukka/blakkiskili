// Website sign-in methods besides Telegram: the switches (Config.auth), Google and Microsoft
// (OpenID Connect against a fake provider), sign-up, linking and removing logins, and passkeys
// (against a software authenticator).

import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { docsHtml } from "../src/bot/context.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { PLATFORM_NAMES } from "../src/strings.ts";
import { webName } from "../src/services/accounts.ts";
import { FlowStore } from "../src/server/authflows.ts";
import { tellLoginChange } from "../src/bot/loginnotice.ts";
import { run as adminPasskeys } from "../src/ops/adminpasskeys.ts";
import { CONFIRM_MS, WATCH_MS } from "../src/server/api/guards.ts";
import { PROVIDERS } from "../src/server/oidc.ts";
import { serveTestApp, setup, testConfig, tg, DISCORD_BOT_ENV } from "./helpers.ts";

const BOT_TOKEN = "123:TEST";
const ORIGIN = "https://kili.test";
const GOOGLE = { clientId: "google-client", clientSecret: "google-secret" };
const MICROSOFT = { clientId: "ms-client", clientSecret: "ms-secret" };
const DISCORD = { clientId: "discord-client", clientSecret: "discord-secret" };
const DISCORD_ID = "1234567890123456789";
const GITHUB = { clientId: "github-client", clientSecret: "github-secret" };
const GITHUB_ID = 583231;
const MS_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

// ---------- A fake OpenID provider ----------

const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const otherRsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const JWK = { ...rsa.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };

function jwt(claims: Record<string, unknown>, key = rsa.privateKey, kid = "k1") {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg: "RS256", kid, typ: "JWT" })}.${enc(claims)}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(key).toString("base64url")}`;
}

/** The provider: issues an ID token for the next code exchanged, built by `token(nonce)`. */
function fakeProvider() {
  const state = {
    /** Claims for the next ID token; the nonce is the one the token request's code was issued for. */
    claims: (_nonce: string): Record<string, unknown> => ({}),
    key: rsa.privateKey,
    tokenStatus: 200,
    codes: new Map<string, string>(), // code → nonce
    tokenRequests: [] as URLSearchParams[],
    discordId: DISCORD_ID as unknown,
    discordTokenStatus: 200,
    discordUserStatus: 200,
    discordTokenRequests: [] as URLSearchParams[],
    githubId: GITHUB_ID as unknown,
    /** GitHub refuses a code with a 200 and `error` in the body. */
    githubToken: { access_token: "gho_access", token_type: "bearer", scope: "" } as Record<string, unknown>,
    githubTokenRequests: [] as URLSearchParams[],
    githubUserHeaders: [] as Headers[],
  };
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === PROVIDERS.google.jwksUrl || url === PROVIDERS.microsoft.jwksUrl) return Response.json({ keys: [JWK] });
    if (url === PROVIDERS.google.tokenUrl || url === PROVIDERS.microsoft.tokenUrl) {
      const form = new URLSearchParams(String(init?.body));
      state.tokenRequests.push(form);
      const nonce = state.codes.get(form.get("code") ?? "");
      if (state.tokenStatus !== 200 || nonce === undefined) return Response.json({ error: "invalid_grant" }, { status: state.tokenStatus === 200 ? 400 : state.tokenStatus });
      return Response.json({ id_token: jwt(state.claims(nonce), state.key) });
    }
    if (url === "https://discord.com/api/oauth2/token") {
      state.discordTokenRequests.push(new URLSearchParams(String(init?.body)));
      return state.discordTokenStatus === 200
        ? Response.json({ access_token: "discord-access", token_type: "Bearer" })
        : Response.json({ error: "invalid_grant" }, { status: state.discordTokenStatus });
    }
    if (url === "https://discord.com/api/v10/users/@me") {
      if (new Headers(init?.headers).get("authorization") !== "Bearer discord-access") return Response.json({ message: "unauthorized" }, { status: 401 });
      return Response.json({ id: state.discordId }, { status: state.discordUserStatus });
    }
    if (url === "https://github.com/login/oauth/access_token") {
      state.githubTokenRequests.push(new URLSearchParams(String(init?.body)));
      return Response.json(state.githubToken);
    }
    if (url === "https://api.github.com/user") {
      const headers = new Headers(init?.headers);
      state.githubUserHeaders.push(headers);
      if (headers.get("authorization") !== "Bearer gho_access") return Response.json({ message: "Bad credentials" }, { status: 401 });
      return Response.json({ login: "kalle", id: state.githubId, name: "Kalle", email: "kalle@example.com" });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  /** The person picks their account: the provider sends the browser back with a code for this sign-in. */
  const authorize = (startUrl: string) => {
    const q = new URL(startUrl).searchParams;
    const code = randomBytes(8).toString("hex");
    state.codes.set(code, q.get("nonce")!);
    return { code, state: q.get("state")!, nonce: q.get("nonce")!, query: q };
  };
  return Object.assign(state, { fetchFn, authorize });
}

// ---------- A software passkey authenticator ----------

/** Just enough CBOR for WebAuthn: unsigned/negative ints, byte and text strings, maps. */
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    const b = Buffer.alloc(3);
    b[0] = (major << 5) | 25;
    b.writeUInt16BE(n, 1);
    return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: unsupported");
}

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest();

function authenticator(rpId = "kili.test", origin = ORIGIN) {
  const credentials = new Map<string, { key: { privateKey: KeyObject; publicKey: KeyObject }; userHandle: string; counter: number }>();
  const flags = (attested: boolean) => 0x01 | 0x04 | (attested ? 0x40 : 0); // user present, verified, attested data

  return {
    credentials,
    /** navigator.credentials.create() for these options. */
    create(options: { challenge: string; user: { id: string } }, opts: { origin?: string } = {}) {
      const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
      const id = randomBytes(16);
      const jwk = key.publicKey.export({ format: "jwk" }) as { x: string; y: string };
      const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
      const idLen = Buffer.alloc(2);
      idLen.writeUInt16BE(id.length);
      const counter = Buffer.alloc(4);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags(true)]), counter, Buffer.alloc(16), idLen, id, cose]);
      const clientData = JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: opts.origin ?? origin, crossOrigin: false });
      credentials.set(b64u(id), { key, userHandle: options.user.id, counter: 0 });
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: "public-key",
        response: {
          clientDataJSON: b64u(Buffer.from(clientData)),
          attestationObject: b64u(cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]))),
          transports: ["internal"],
        },
        clientExtensionResults: {},
      };
    },
    /** navigator.credentials.get() with credential `id`. */
    get(options: { challenge: string }, id: string, opts: { counter?: number } = {}) {
      const cred = credentials.get(id)!;
      cred.counter = opts.counter ?? cred.counter + 1;
      const counter = Buffer.alloc(4);
      counter.writeUInt32BE(cred.counter);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags(false)]), counter]);
      const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: options.challenge, origin, crossOrigin: false }));
      const signature = createSign("SHA256").update(Buffer.concat([authData, sha256(clientData)])).sign(cred.key.privateKey);
      return {
        id,
        rawId: id,
        type: "public-key",
        response: {
          clientDataJSON: b64u(clientData),
          authenticatorData: b64u(authData),
          signature: b64u(signature),
          userHandle: cred.userHandle,
        },
        clientExtensionResults: {},
      };
    },
  };
}

// ---------- The app ----------

const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

const PROFILE = { name: "Kalle", weight: 80, height: 180, gender: "mies", acceptTerms: true };

/** What Telegram's login page gives back for `user`, signed with the bot's token as Telegram does. */
function telegramUser(w: { clock: { now: number } }, user: { id: number; first_name: string }) {
  const fields: Record<string, string | number> = { ...user, auth_date: Math.floor(w.clock.now / 1000) };
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = createHash("sha256").update(BOT_TOKEN).digest();
  return { ...fields, hash: new Bun.CryptoHasher("sha256", secret).update(check).digest("hex") };
}

function world(auth: Config["auth"] = { google: GOOGLE, microsoft: MICROSOFT, passkeys: true, local: false }, adminIds: number[] = []) {
  const w = setup();
  const provider = fakeProvider();
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
  const app = serveTestApp({ services: w.services, botToken: BOT_TOKEN, botUsername: "kili_bot", origin: ORIGIN, auth, adminIds, oidcFetch: provider.fetchFn, discordFetch: provider.fetchFn, githubFetch: provider.fetchFn });
  apps.push(app);

  /** A browser: keeps its cookies, like the real one. */
  const browser = (ip = "1.2.3.4") => {
    const jar = new Map<string, string>();
    const call = async (method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = {};
      if (jar.size) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1", "content-type": "application/json" });
      const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(";");
        const [name, value] = pair!.split("=") as [string, string];
        if (attrs.some((a) => a.trim() === "Max-Age=0")) jar.delete(name);
        else jar.set(name, value);
      }
      return res;
    };
    /** Starts a Google/Microsoft sign-in (or link) and comes back from the provider. */
    const viaProvider = async (platform: "google" | "microsoft", kind: "start" | "link" | "confirm" = "start", tweak?: (q: URLSearchParams) => void) => {
      const start = await call("POST", `/api/auth/${platform}/${kind}`, {});
      expect(start.status).toBe(200);
      const { url } = (await start.json()) as { url: string };
      const a = provider.authorize(url);
      const q = new URLSearchParams({ code: a.code, state: a.state });
      tweak?.(q);
      const res = await call("GET", `/api/auth/${platform}/callback?${q}`);
      return { res, location: res.headers.get("location"), authorize: a };
    };
    const viaDiscord = async (kind: "start" | "link" = "start", tweak?: (q: URLSearchParams) => void) => {
      const start = await call("POST", `/api/auth/discord/${kind}`, {});
      expect(start.status).toBe(200);
      const { url } = (await start.json()) as { url: string };
      const q = new URL(url).searchParams;
      const code = randomBytes(8).toString("hex");
      const callback = new URLSearchParams({ code, state: q.get("state")!, iss: "https://discord.com" });
      tweak?.(callback);
      const res = await call("GET", `/api/auth/discord/callback?${callback}`);
      return { res, location: res.headers.get("location"), url, query: q };
    };
    const viaGitHub = async (kind: "start" | "link" = "start", tweak?: (q: URLSearchParams) => void) => {
      const start = await call("POST", `/api/auth/github/${kind}`, {});
      expect(start.status).toBe(200);
      const { url } = (await start.json()) as { url: string };
      const q = new URL(url).searchParams;
      const callback = new URLSearchParams({ code: randomBytes(8).toString("hex"), state: q.get("state")! });
      tweak?.(callback);
      const res = await call("GET", `/api/auth/github/callback?${callback}`);
      return { res, location: res.headers.get("location"), url, query: q };
    };
    return { call, jar, viaProvider, viaDiscord, viaGitHub, cookie: (name: string) => jar.get(name) };
  };

  const googleClaims = (sub: string, over: Record<string, unknown> = {}) => (nonce: string) => ({
    iss: "https://accounts.google.com",
    aud: GOOGLE.clientId,
    sub,
    nonce,
    iat: Math.floor(w.clock.now / 1000),
    exp: Math.floor(w.clock.now / 1000) + 3600,
    ...over,
  });

  return { ...w, provider, app, alice, browser, googleClaims };
}

// ---------- Tests ----------

describe("switches (Config.auth)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const load = (env: Record<string, string>) => {
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), ...env };
    for (const k of ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "PASSKEYS", ...DISCORD_BOT_ENV]) {
      if (!(k in env)) delete process.env[k];
    }
    return loadConfig().auth;
  };

  test("a provider is on only with both of its variables; one alone stops the start", () => {
    expect(load({})).toEqual({ discord: undefined, google: undefined, microsoft: undefined, github: undefined, passkeys: false, local: false });
    expect(load({ DISCORD_CLIENT_ID: "id", DISCORD_CLIENT_SECRET: "s" }).discord).toEqual({ clientId: "id", clientSecret: "s" });
    expect(() => load({ DISCORD_CLIENT_ID: "id" })).toThrow("DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET");
    expect(load({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "s" }).google).toEqual({ clientId: "id", clientSecret: "s" });
    expect(() => load({ GOOGLE_CLIENT_ID: "id" })).toThrow("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
    expect(() => load({ MICROSOFT_CLIENT_SECRET: "s" })).toThrow("MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET");
    expect(load({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "s" }).github).toEqual({ clientId: "id", clientSecret: "s" });
    expect(() => load({ GITHUB_CLIENT_ID: "id" })).toThrow("GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET");
    expect(load({ GOOGLE_CLIENT_ID: " ", GOOGLE_CLIENT_SECRET: "" }).google).toBeUndefined();
    expect(load({ PASSKEYS: "true" }).passkeys).toBe(true);
  });

  test("/api/config lists only what is configured; the others' routes don't exist", async () => {
    const off = world({ passkeys: false, local: false }).browser();
    expect(((await (await off.call("GET", "/api/config")).json()) as { loginProviders: string[] }).loginProviders).toEqual(["telegram"]);
    for (const path of ["/api/auth/discord/start", "/api/auth/google/start", "/api/auth/microsoft/start", "/api/auth/github/start", "/api/auth/passkey/login/options", "/api/auth/passkey/signup/options"]) {
      expect((await off.call("POST", path, {})).status).toBe(404);
    }
    expect((await off.call("GET", "/api/auth/discord/callback?code=x&state=y&iss=https%3A%2F%2Fdiscord.com")).status).toBe(404);
    expect((await off.call("GET", "/api/auth/google/callback?code=x&state=y")).status).toBe(404);
    expect((await off.call("GET", "/api/auth/github/callback?code=x&state=y")).status).toBe(404);

    const some = world({ microsoft: MICROSOFT, passkeys: false, local: false }).browser();
    expect(((await (await some.call("GET", "/api/config")).json()) as { loginProviders: string[] }).loginProviders).toEqual(["telegram", "microsoft"]);
    expect((await some.call("POST", "/api/auth/google/start", {})).status).toBe(404);

    const discord = world({ discord: DISCORD, passkeys: false, local: false }).browser();
    expect(((await (await discord.call("GET", "/api/config")).json()) as { loginProviders: string[] }).loginProviders).toEqual(["telegram", "discord"]);
    expect((await discord.call("POST", "/api/auth/discord/start", {})).status).toBe(200);

    const github = world({ github: GITHUB, passkeys: false, local: false }).browser();
    expect(((await (await github.call("GET", "/api/config")).json()) as { loginProviders: string[] }).loginProviders).toEqual(["telegram", "github"]);
    expect((await github.call("POST", "/api/auth/github/start", {})).status).toBe(200);

    const all = world().browser();
    expect(((await (await all.call("GET", "/api/config")).json()) as { loginProviders: string[] }).loginProviders).toEqual(["telegram", "google", "microsoft", "passkey"]);
  });

  test("a signup with a passkey answer is refused when passkeys are off", async () => {
    const b = world({ google: GOOGLE, passkeys: false, local: false }).browser();
    expect((await b.call("POST", "/api/auth/signup", { ...PROFILE, passkey: {} })).status).toBe(404);
  });

  test("the privacy text names exactly the configured methods", () => {
    const base = testConfig();
    const web = { ...base, web: { ...base.web, enabled: true } };
    const off = docsHtml({ ...web, auth: { passkeys: false, local: false } }).privacy;
    expect(off).toContain("kirjaudutaan Telegramilla tai botin /web-linkillä");
    expect(off).not.toContain("Google");
    expect(off).not.toContain("Pääsyavaimesta");
    const on = docsHtml({ ...web, auth: { google: GOOGLE, passkeys: true, local: false } }).privacy;
    expect(on).toContain("kirjaudutaan Telegramilla, Googlella, pääsyavaimella tai botin /web-linkillä");
    expect(on).toContain("Kun kirjaudut Googlella, palvelu kertoo");
    expect(on).toContain("Google näkee");
    expect(on).not.toContain("Microsoft");
    expect(on).toContain("Pääsyavaimesta tallennetaan");
    const discord = docsHtml({ ...web, auth: { discord: DISCORD, passkeys: false, local: false } }).privacy;
    expect(discord).toContain("Discordilla");
    expect(discord).toContain("Discord palauttaa profiilisi perustietoja");
    expect(discord).not.toContain("Google");
    expect(on).toContain(`ei ole käytetty ${base.inactivity.deleteAfterDays} päivään`);
    // Discord DMs the deletion warning only with the Discord bot on, not with sign-in alone.
    expect(discord).toContain("Ilman Telegram-kirjautumista poistovaroitus");
    const bot = { applicationId: "1", clientSecret: "s", botToken: "t", publicKey: "ab".repeat(32), activity: false, userInstall: false };
    const withBot = docsHtml({ ...web, discord: bot, auth: { discord: DISCORD, passkeys: false, local: false } }).privacy;
    expect(withBot).toContain("Ilman Telegram- tai Discord-kirjautumista poistovaroitus");
    const both = docsHtml({ ...web, auth: { google: GOOGLE, microsoft: MICROSOFT, passkeys: false, local: false } }).privacy;
    expect(both).toContain("Kun kirjaudut Googlella tai Microsoftilla");
    expect(both).toContain("Google tai Microsoft näkee");
    const github = docsHtml({ ...web, auth: { google: GOOGLE, github: GITHUB, passkeys: false, local: false } }).privacy;
    expect(github).toContain("kirjaudutaan Telegramilla, Googlella, GitHubilla tai botin /web-linkillä");
    expect(github).toContain("Kun kirjaudut GitHubilla, sivusto ei pyydä mitään käyttöoikeuksia");
    expect(github).toContain("Ilman Telegram-kirjautumista poistovaroitus");
    expect(docsHtml({ ...web, auth: { google: GOOGLE, passkeys: false, local: false } }).privacy).not.toContain("GitHub");
  });
});

describe("GitHub", () => {
  test("asks for no scope, uses PKCE and the account picker, and stores only a derived identity", async () => {
    const w = world({ github: GITHUB, passkeys: false, local: false });
    const b = w.browser();
    const signed = await b.viaGitHub();
    const url = new URL(signed.url);
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/login/oauth/authorize");
    expect(signed.query.get("client_id")).toBe(GITHUB.clientId);
    expect(signed.query.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/github/callback`);
    expect(signed.query.has("scope")).toBe(false);
    expect(signed.query.get("prompt")).toBe("select_account");
    expect(signed.query.get("code_challenge_method")).toBe("S256");
    expect(signed.location).toBe("/signup");

    const tokenRequest = w.provider.githubTokenRequests[0]!;
    expect(tokenRequest.get("client_id")).toBe(GITHUB.clientId);
    expect(tokenRequest.get("client_secret")).toBe(GITHUB.clientSecret);
    expect(tokenRequest.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/github/callback`);
    expect(createHash("sha256").update(tokenRequest.get("code_verifier")!).digest("base64url")).toBe(signed.query.get("code_challenge")!);
    // GitHub's API refuses requests without a User-Agent.
    expect(w.provider.githubUserHeaders[0]!.get("user-agent")).toBeTruthy();

    expect(await (await b.call("GET", "/api/auth/signup")).json()).toEqual({ method: "github", name: null });
    expect((await b.call("POST", "/api/auth/signup", PROFILE)).status).toBe(200);
    const row = w.db.query("SELECT id, contact_enc FROM identities WHERE platform = 'github'").get() as { id: string; contact_enc: string | null };
    expect(row.id).toBe(w.services.identities.key({ platform: "github", platformUserId: String(GITHUB_ID) }));
    expect(row.contact_enc).toBeNull();

    // The same GitHub account again signs in to that account.
    const again = await w.browser().viaGitHub();
    expect(again.location).toBe("/login#signedin");
  });

  test("a refused code, a bad token type or a strange id fails the sign-in", async () => {
    const w = world({ github: GITHUB, passkeys: false, local: false });
    w.provider.githubToken = { error: "bad_verification_code", error_description: "The code passed is incorrect or expired." };
    expect((await w.browser().viaGitHub()).location).toBe("/login#error=provider_failed");
    w.provider.githubToken = { access_token: "gho_access", token_type: "mac" };
    expect((await w.browser().viaGitHub()).location).toBe("/login#error=provider_failed");
    w.provider.githubToken = { access_token: "gho_access", token_type: "bearer" };
    for (const id of ["583231", 0, -1, 1.5, null]) {
      w.provider.githubId = id;
      expect((await w.browser().viaGitHub()).location).toBe("/login#error=provider_failed");
    }
    expect(w.db.query("SELECT COUNT(*) AS n FROM identities WHERE platform = 'github'").get()).toEqual({ n: 0 });
  });

  test("adds GitHub to a signed-in account from Settings", async () => {
    const w = world({ github: GITHUB, passkeys: false, local: false });
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    expect((await b.viaGitHub("link")).location).toBe("/settings#linked=github");
    expect(w.services.identities.accountOf(w.services.identities.key({ platform: "github", platformUserId: String(GITHUB_ID) }))).toBe(w.alice.id);
    const logins = (await (await b.call("GET", "/api/auth/logins")).json()) as { logins: { platform: string; usable: boolean }[] };
    expect(logins.logins.find((l) => l.platform === "github")?.usable).toBe(true);
  });
});

describe("Discord", () => {
  test("uses identify and PKCE, validates the issuer, then stores a derived identity and encrypted contact", async () => {
    const w = world({ discord: DISCORD, passkeys: false, local: false });
    const b = w.browser();
    const start = await b.call("POST", "/api/auth/discord/start", {});
    const { url } = (await start.json()) as { url: string };
    const q = new URL(url).searchParams;
    expect(url.startsWith("https://discord.com/oauth2/authorize?")).toBe(true);
    expect(q.get("client_id")).toBe(DISCORD.clientId);
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/discord/callback`);
    expect(q.get("scope")).toBe("identify");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(b.cookie("__Host-kili-oauth")).toBeTruthy();

    const state = q.get("state")!;
    const wrongIssuer = await b.call("GET", `/api/auth/discord/callback?code=x&state=${state}&iss=https%3A%2F%2Fevil.example`);
    expect(wrongIssuer.headers.get("location")).toBe("/login#error=provider_failed");
    expect(w.provider.discordTokenRequests).toHaveLength(0);

    const fresh = w.browser();
    const signed = await fresh.viaDiscord();
    expect(signed.location).toBe("/signup");
    const tokenRequest = w.provider.discordTokenRequests[0]!;
    expect(tokenRequest.get("client_id")).toBe(DISCORD.clientId);
    expect(tokenRequest.get("client_secret")).toBe(DISCORD.clientSecret);
    expect(createHash("sha256").update(tokenRequest.get("code_verifier")!).digest("base64url")).toBe(signed.query.get("code_challenge")!);
    expect(await (await fresh.call("GET", "/api/auth/signup")).json()).toEqual({ method: "discord", name: null });
    expect((await fresh.call("POST", "/api/auth/signup", PROFILE)).status).toBe(200);

    const row = w.db.query("SELECT id, platform, contact_enc FROM identities WHERE platform = 'discord'").get() as { id: string; platform: string; contact_enc: string | null };
    expect(row.id).toBe(w.services.identities.key({ platform: "discord", platformUserId: DISCORD_ID }));
    expect(row.platform).toBe("discord");
    expect(row.contact_enc).not.toBeNull();
    expect(w.crypto.open("identities.contact_enc", row.id, row.contact_enc!)).toBe(DISCORD_ID);
    expect(row.id).not.toContain(DISCORD_ID);

    const again = w.browser();
    expect((await again.viaDiscord()).location).toBe("/login#signedin");
    expect(((await (await again.call("GET", "/api/me")).json()) as { name: string }).name).toBe(PROFILE.name);
  });

  test("rejects failed token exchanges and malformed Discord user IDs", async () => {
    const w = world({ discord: DISCORD, passkeys: false, local: false });
    w.provider.discordTokenStatus = 500;
    expect((await w.browser().viaDiscord()).location).toBe("/login#error=provider_failed");

    w.provider.discordTokenStatus = 200;
    w.provider.discordId = 123456789;
    expect((await w.browser().viaDiscord()).location).toBe("/login#error=provider_failed");
    w.provider.discordId = "not-a-snowflake";
    expect((await w.browser().viaDiscord()).location).toBe("/login#error=provider_failed");
  });
});

describe("Google and Microsoft", () => {
  test("the provider gets PKCE, a nonce and our callback, and only the openid scope", async () => {
    const w = world();
    const b = w.browser();
    const res = await b.call("POST", "/api/auth/google/start", {});
    const { url } = (await res.json()) as { url: string };
    const q = new URL(url).searchParams;
    expect(url.startsWith(PROVIDERS.google.authorizeUrl)).toBe(true);
    expect(q.get("client_id")).toBe(GOOGLE.clientId);
    expect(q.get("redirect_uri")).toBe(`${ORIGIN}/api/auth/google/callback`);
    expect(q.get("scope")).toBe("openid");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("nonce")!.length).toBeGreaterThan(20);
    expect(b.cookie("__Host-kili-oauth")).toBeTruthy();
    // The flow cookie is HttpOnly and lives about as long as the flow.
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
  });

  test("a new person signs up, then signs in again with the same Google account", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-123");
    const b = w.browser();
    const first = await b.viaProvider("google");
    expect(first.location).toBe("/signup");
    expect(b.cookie("__Host-kili")).toBeUndefined();
    expect(b.cookie("__Host-kili-oauth")).toBeUndefined(); // used up
    // The code went to the token endpoint with the PKCE verifier matching the challenge.
    const verifier = w.provider.tokenRequests[0]!.get("code_verifier")!;
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(first.authorize.query.get("code_challenge")!);

    expect(await (await b.call("GET", "/api/auth/signup")).json()).toEqual({ method: "google", name: null });
    expect((await b.call("POST", "/api/auth/signup", { ...PROFILE, acceptTerms: false })).status).toBe(422);
    expect((await b.call("POST", "/api/auth/signup", { ...PROFILE, name: "@alice" })).status).toBe(422);
    expect((await b.call("POST", "/api/auth/signup", { ...PROFILE, weight: 5 })).status).toBe(422);
    const ok = await b.call("POST", "/api/auth/signup", PROFILE);
    expect(ok.status).toBe(200);
    expect(b.cookie("__Host-kili-signup")).toBeUndefined();
    const me = (await (await b.call("GET", "/api/me")).json()) as { name: string; telegram: boolean; admin: boolean };
    expect(me).toMatchObject({ name: "Kalle", telegram: false, admin: false });

    // Only an HMAC of the Google id is stored, and no contact for it.
    const row = w.db.query("SELECT id, platform, contact_enc FROM identities WHERE platform = 'google'").get() as { id: string; contact_enc: string | null };
    expect(row.id).toBe(w.services.identities.key({ platform: "google", platformUserId: "g-123" }));
    expect(row.contact_enc).toBeNull();

    // The ticket is single-use.
    expect((await b.call("POST", "/api/auth/signup", PROFILE)).status).toBe(401);

    const again = w.browser();
    const second = await again.viaProvider("google");
    expect(second.location).toBe("/login#signedin");
    expect(((await (await again.call("GET", "/api/me")).json()) as { name: string }).name).toBe("Kalle");
    expect(w.db.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 2 }); // alice and Kalle
  });

  test("Microsoft: the issuer must be the person's tenant", async () => {
    const w = world();
    const claims = (over: Record<string, unknown>) => (nonce: string) => ({
      iss: `https://login.microsoftonline.com/${MS_TENANT}/v2.0`,
      tid: MS_TENANT,
      aud: MICROSOFT.clientId,
      sub: "ms-1",
      nonce,
      exp: Math.floor(w.clock.now / 1000) + 600,
      ...over,
    });
    w.provider.claims = claims({});
    expect((await w.browser().viaProvider("microsoft")).location).toBe("/signup");
    w.provider.claims = claims({ iss: "https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/v2.0" });
    expect((await w.browser().viaProvider("microsoft")).location).toBe("/login#error=provider_failed");
    w.provider.claims = claims({ tid: "x", iss: "https://login.microsoftonline.com/x/v2.0" });
    expect((await w.browser().viaProvider("microsoft")).location).toBe("/login#error=provider_failed");
  });

  test("a token that isn't right for us is refused", async () => {
    const w = world();
    const bad: [string, (nonce: string) => Record<string, unknown>][] = [
      ["wrong audience", w.googleClaims("g", { aud: "someone-else" })],
      ["wrong issuer", w.googleClaims("g", { iss: "https://evil.example" })],
      ["expired", w.googleClaims("g", { exp: Math.floor(w.clock.now / 1000) - 3600 })],
      ["issued in the future", w.googleClaims("g", { iat: Math.floor(w.clock.now / 1000) + 3600 })],
      ["another sign-in's nonce", (_n) => w.googleClaims("g")("other-nonce")],
      ["no sub", w.googleClaims("", {})],
    ];
    // Each from its own address: sign-in is rate limited per address.
    let ip = 0;
    const fresh = () => w.browser(`10.0.0.${++ip}`);
    for (const [why, claims] of bad) {
      w.provider.claims = claims;
      expect({ why, location: (await fresh().viaProvider("google")).location }).toEqual({ why, location: "/login#error=provider_failed" });
    }
    w.provider.claims = w.googleClaims("g");
    w.provider.key = otherRsa.privateKey; // signed by a key that isn't the provider's
    expect((await fresh().viaProvider("google")).location).toBe("/login#error=provider_failed");
    w.provider.key = rsa.privateKey;
    w.provider.tokenStatus = 500;
    expect((await fresh().viaProvider("google")).location).toBe("/login#error=provider_failed");
    // And the same person with a good token is let through (the checks above aren't failing for another reason).
    w.provider.tokenStatus = 200;
    expect((await fresh().viaProvider("google")).location).toBe("/signup");
    expect(w.db.query("SELECT count(*) AS n FROM identities WHERE platform = 'google'").get()).toEqual({ n: 0 });
  });

  test("the callback works only in the browser that started it, once, with its state", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-1");
    // Wrong state.
    expect((await w.browser().viaProvider("google", "start", (q) => q.set("state", "forged"))).location).toBe("/login#error=invalid_state");
    // Cancelled at the provider.
    expect((await w.browser().viaProvider("google", "start", (q) => (q.delete("code"), q.set("error", "access_denied")))).location).toBe("/login#error=cancelled");
    // Another browser (an attacker's code and state, the victim's cookies): no flow there.
    const attacker = w.browser();
    const start = await attacker.call("POST", "/api/auth/google/start", {});
    const a = w.provider.authorize(((await start.json()) as { url: string }).url);
    const victim = w.browser();
    const res = await victim.call("GET", `/api/auth/google/callback?code=${a.code}&state=${a.state}`);
    expect(res.headers.get("location")).toBe("/login#error=invalid_state");
    // Google's callback isn't Microsoft's.
    const b = w.browser();
    const s = await b.call("POST", "/api/auth/google/start", {});
    const g = w.provider.authorize(((await s.json()) as { url: string }).url);
    expect((await b.call("GET", `/api/auth/microsoft/callback?code=${g.code}&state=${g.state}`)).headers.get("location")).toBe("/login#error=invalid_state");
    // Used up: the same callback again fails.
    expect((await b.call("GET", `/api/auth/google/callback?code=${g.code}&state=${g.state}`)).headers.get("location")).toBe("/login#error=invalid_state");
  });

  test("starting needs our origin and header (login CSRF)", async () => {
    const w = world();
    const res = await w.app(new Request(`${ORIGIN}/api/auth/google/start`, { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" }));
    expect(res.status).toBe(403);
  });
});

describe("a sign-in ends the session the browser had", () => {
  type World = ReturnType<typeof world>;
  type Browser = ReturnType<World["browser"]>;
  /** A browser signed in as alice, and her session on another device. */
  const signedIn = (w: World) => {
    const session = () => w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken;
    const [old, elsewhere] = [session(), session()];
    const b = w.browser();
    b.jar.set("__Host-kili", old);
    return { b, old, elsewhere };
  };
  const expectReplaced = async (w: World, { b, old, elsewhere }: ReturnType<typeof signedIn>, name: string) => {
    expect(b.cookie("__Host-kili")).not.toBe(old);
    expect(w.services.webSessions.authenticate(old)).toBeNull();
    expect(w.services.webSessions.authenticate(elsewhere)).not.toBeNull();
    expect(((await (await b.call("GET", "/api/me")).json()) as { name: string }).name).toBe(name);
  };
  const viaTelegram = async (w: World, b: Browser, id: number) => {
    const { state } = (await (await b.call("POST", "/api/auth/telegram/start")).json()) as { state: string };
    return b.call("POST", "/api/auth/telegram", { state, user: telegramUser(w, { id, first_name: "X" }) });
  };

  test("Telegram, to the same account; one that fails ends nothing", async () => {
    const w = world();
    const s = signedIn(w);
    expect((await s.b.call("POST", "/api/auth/telegram", { state: "x", user: telegramUser(w, { id: 1, first_name: "X" }) })).status).toBe(401);
    expect(w.services.webSessions.authenticate(s.old)).not.toBeNull();
    expect((await viaTelegram(w, s.b, 1)).status).toBe(200);
    await expectReplaced(w, s, "alice");
    expect(w.services.webSessions.count(w.alice.id)).toBe(2);
  });

  test("a provider, and a sign-up through one to another account", async () => {
    const w = world();
    w.services.identities.link(w.alice.id, { platform: "google", platformUserId: "g-alice" });
    w.provider.claims = w.googleClaims("g-alice");
    const s = signedIn(w);
    expect((await s.b.viaProvider("google")).location).toBe("/login#signedin");
    await expectReplaced(w, s, "alice");

    w.provider.claims = w.googleClaims("g-kalle");
    const t = signedIn(w);
    expect((await t.b.viaProvider("google")).location).toBe("/signup");
    expect(w.services.webSessions.authenticate(t.old)).not.toBeNull(); // not signed in as anyone else yet
    expect((await t.b.call("POST", "/api/auth/signup", PROFILE)).status).toBe(200);
    await expectReplaced(w, t, PROFILE.name);
  });

  test("a passkey, signing up and signing in", async () => {
    const w = world();
    const key = authenticator();
    const s = signedIn(w);
    const create = (await (await s.b.call("POST", "/api/auth/passkey/signup/options", { name: "Kalle" })).json()) as { challenge: string; user: { id: string } };
    const credential = key.create(create);
    expect((await s.b.call("POST", "/api/auth/signup", { ...PROFILE, passkey: credential })).status).toBe(200);
    await expectReplaced(w, s, PROFILE.name);

    const t = signedIn(w);
    const get = (await (await t.b.call("POST", "/api/auth/passkey/login/options", {})).json()) as { challenge: string };
    expect((await t.b.call("POST", "/api/auth/passkey/login", { response: key.get(get, credential.id) })).status).toBe(200);
    await expectReplaced(w, t, PROFILE.name);
  });
});

describe("linking and removing logins", () => {
  const signInAlice = (w: ReturnType<typeof world>) => {
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    return b;
  };

  test("a Telegram account adds Google, then signs in with it", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-alice");
    const b = signInAlice(w);
    expect((await b.call("POST", "/api/auth/google/link", {})).status).toBe(200);
    const linked = await b.viaProvider("google", "link");
    expect(linked.location).toBe("/settings#linked=google");
    const view = (await (await b.call("GET", "/api/auth/logins")).json()) as { logins: { platform: string; current: boolean; usable: boolean }[] };
    expect(view.logins).toEqual([
      expect.objectContaining({ platform: "telegram", current: true, usable: true }),
      expect.objectContaining({ platform: "google", current: false, usable: true }),
    ]);

    const other = w.browser();
    expect((await other.viaProvider("google")).location).toBe("/login#signedin");
    expect(((await (await other.call("GET", "/api/me")).json()) as { name: string; telegram: boolean })).toMatchObject({ name: "alice", telegram: true });
  });

  test("never merges accounts: a Google login with its own account can't be linked", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-kalle");
    const k = w.browser();
    await k.viaProvider("google");
    await k.call("POST", "/api/auth/signup", PROFILE);

    const b = signInAlice(w);
    expect((await b.viaProvider("google", "link")).location).toBe("/settings#error=has_account");
    // A second Google account on the same account isn't allowed either.
    w.provider.claims = w.googleClaims("g-alice");
    expect((await b.viaProvider("google", "link")).location).toBe("/settings#linked=google");
    w.provider.claims = w.googleClaims("g-alice-2");
    expect((await b.viaProvider("google", "link")).location).toBe("/settings#error=platform_taken");
  });

  test("linking needs a session, and that session still signed in when the provider sends the browser back", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-alice");
    expect((await w.browser().call("POST", "/api/auth/google/link", {})).status).toBe(401);

    const b = signInAlice(w);
    const start = await b.call("POST", "/api/auth/google/link", {});
    const a = w.provider.authorize(((await start.json()) as { url: string }).url);
    w.services.webSessions.revokeAll(w.alice.id); // signed out (everywhere) meanwhile
    const res = await b.call("GET", `/api/auth/google/callback?code=${a.code}&state=${a.state}`);
    expect(res.headers.get("location")).toBe("/settings#error=unauthorized");
    expect(w.services.identities.find(w.alice.id, "google")).toBeNull();
  });

  test("removing: not the current login, not the last usable one", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-alice");
    const b = signInAlice(w);
    await b.viaProvider("google", "link");
    expect((await b.call("DELETE", "/api/auth/logins/telegram")).status).toBe(409); // current
    expect((await b.call("DELETE", "/api/auth/logins/discord")).status).toBe(404);
    expect((await b.call("DELETE", "/api/auth/logins/nonsense")).status).toBe(404);
    expect((await b.call("DELETE", "/api/auth/logins/google")).status).toBe(200);
    expect(w.services.identities.find(w.alice.id, "google")).toBeNull();

    // Signed in with Google, Telegram can go; then Google is the only one and stays.
    await b.viaProvider("google", "link");
    const g = w.browser();
    await g.viaProvider("google");
    expect((await g.call("DELETE", "/api/auth/logins/telegram")).status).toBe(200);
    expect((await g.call("DELETE", "/api/auth/logins/google")).status).toBe(409);
    // Alice's Telegram session ended with its login.
    expect((await b.call("GET", "/api/me")).status).toBe(401);
  });

  test("a login whose provider has been switched off doesn't count as a way in", async () => {
    const w = world({ passkeys: false, local: false }); // no Google configured
    w.services.identities.attach(w.alice.id, { platform: "google", platformUserId: "g-alice" });
    const g = w.browser();
    g.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key({ platform: "google", platformUserId: "g-alice" })).sessionToken);
    const view = (await (await g.call("GET", "/api/auth/logins")).json()) as { logins: { platform: string; usable: boolean }[] };
    expect(view.logins.find((l) => l.platform === "google")?.usable).toBe(false);
    // Telegram is the only login that still works, so it can't be removed.
    expect((await g.call("DELETE", "/api/auth/logins/telegram")).status).toBe(409);
  });

  test("a link with someone else's Telegram sign-in in it adds nothing to the account that opens it", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-victim");
    const victim = w.browser();
    await victim.viaProvider("google");
    await victim.call("POST", "/api/auth/signup", PROFILE);
    // The attacker's own, really signed by Telegram: /settings#tgAuthResult=… makes the victim's page post it.
    const user = telegramUser(w, { id: 666, first_name: "Mallory" });
    const attacker = w.browser();
    const { state } = (await (await attacker.call("POST", "/api/auth/telegram/start")).json()) as { state: string };
    for (const body of [user, { user }, { user, state }, { user, state: null }]) {
      const res = await victim.call("POST", "/api/auth/telegram/link", body);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_state" });
    }
    // Not even while the victim is adding a Telegram of their own: the state isn't theirs.
    await victim.call("POST", "/api/auth/telegram/link/start");
    expect((await victim.call("POST", "/api/auth/telegram/link", { user, state })).status).toBe(401);
    expect(w.services.identities.accountOf(w.services.identities.key(tg(666)))).toBeNull();
  });

  test("Telegram can be added to a website account", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-kalle");
    const b = w.browser();
    await b.viaProvider("google");
    await b.call("POST", "/api/auth/signup", PROFILE);
    const add = async (user: unknown) => {
      const { state } = (await (await b.call("POST", "/api/auth/telegram/link/start")).json()) as { state: string };
      return b.call("POST", "/api/auth/telegram/link", { state, user });
    };
    const kalle = telegramUser(w, { id: 77, first_name: "Kalle" });
    expect((await add({ ...kalle, hash: "0".repeat(64) })).status).toBe(400);
    // A visit started for signing in isn't one for adding a login, nor the other way round.
    const { state } = (await (await b.call("POST", "/api/auth/telegram/start")).json()) as { state: string };
    expect((await b.call("POST", "/api/auth/telegram/link", { state, user: kalle })).status).toBe(401);
    const link = (await (await b.call("POST", "/api/auth/telegram/link/start")).json()) as { state: string };
    expect((await b.call("POST", "/api/auth/telegram", { state: link.state, user: kalle })).status).toBe(401);
    expect((await w.browser().call("POST", "/api/auth/telegram/link/start")).status).toBe(401); // signed out
    expect((await add(kalle)).status).toBe(200);
    expect(((await (await b.call("GET", "/api/me")).json()) as { telegram: boolean }).telegram).toBe(true);
    // Alice's Telegram has its own account.
    const res = await add(telegramUser(w, { id: 1, first_name: "Kalle" }));
    expect(res.status).toBe(409);
  });
});

describe("names chosen on the website", () => {
  test("a new name on the site replaces the full name charts show; saving the same name keeps it", async () => {
    const w = world();
    const { profile } = w.services.accounts.register({ platform: "discord", platformUserId: "9001" }, { name: "kalle_dc", fullName: "Kalle Discord", weight: 80, height: 180, gender: "mies" });
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(profile.id, w.services.identities.key({ platform: "discord", platformUserId: "9001" })).sessionToken);
    expect(await (await b.call("PATCH", "/api/me", { name: "kalle_dc", weight: 81 })).json()).toMatchObject({ chartLabel: "Kalle Discord", weight: 81 });
    expect(await (await b.call("PATCH", "/api/me", { name: "Kalle K" })).json()).toMatchObject({ name: "Kalle K", chartLabel: "Kalle K" });
    expect(w.services.accounts.get(profile.id)!.fullName).toBeNull();
  });

  test("a typed name can still be changed after linking Telegram", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-kalle");
    const b = w.browser();
    await b.viaProvider("google");
    await b.call("POST", "/api/auth/signup", PROFILE);
    const id = w.services.identities.accountOf(w.services.identities.key({ platform: "google", platformUserId: "g-kalle" })) ?? w.services.webSessions.authenticate(b.jar.get("__Host-kili")!)!.accountId;
    expect(w.services.identities.link(id, tg(55))).toBe("ok");
    w.services.identities.setNames(w.services.identities.key(tg(55)), "kalle_tg", "Kalle Telegram");
    expect(await (await b.call("GET", "/api/me")).json()).toMatchObject({ name: "Kalle", chartLabel: "Kalle", nameFollows: null, telegram: true });
    expect(await (await b.call("PATCH", "/api/me", { name: "Kalle 2" })).json()).toMatchObject({ name: "Kalle 2" });
  });

  test("webName", () => {
    expect(webName("  Kalle   K ")).toBe("Kalle K");
    expect(webName("@kalle")).toBeNull();
    expect(webName("K")).toBeNull();
    expect(webName("x".repeat(33))).toBeNull();
    expect(webName("a‮b")).toBeNull(); // bidi override
    expect(webName(5)).toBeNull();
  });

  test("an account without Telegram changes its name; one with Telegram chooses", async () => {
    const w = world();
    w.provider.claims = w.googleClaims("g-kalle");
    const b = w.browser();
    await b.viaProvider("google");
    await b.call("POST", "/api/auth/signup", PROFILE);
    const res = await b.call("PATCH", "/api/me", { name: "Kalle 2" });
    expect(((await res.json()) as { name: string }).name).toBe("Kalle 2");
    expect((await b.call("PATCH", "/api/me", { name: "@x" })).status).toBe(422);

    const a = w.browser();
    a.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    // With Telegram: the login's name until one is typed, and back.
    const patch = async (body: object) => (await a.call("PATCH", "/api/me", body)).json();
    expect(await patch({ nameFollows: "telegram", weight: 71 })).toMatchObject({ name: "alice", nameFollows: "telegram", loginNames: [{ platform: "telegram", name: "alice" }] });
    expect(await patch({ name: "alice", weight: 72 })).toMatchObject({ nameFollows: "telegram" }); // an older page's save
    expect(await patch({ name: "alice", nameFollows: null })).toMatchObject({ name: "alice", nameFollows: null });
    expect(await patch({ name: "Someone", nameFollows: null })).toMatchObject({ name: "Someone", chartLabel: "Someone", nameFollows: null });
    expect(await patch({ nameFollows: "telegram" })).toMatchObject({ name: "alice", nameFollows: "telegram" });
    expect((await a.call("PATCH", "/api/me", { nameFollows: "discord" })).status).toBe(409); // no such login
    expect((await a.call("PATCH", "/api/me", { nameFollows: "google" })).status).toBe(422);
    expect((await a.call("PATCH", "/api/me", { nameFollows: null })).status).toBe(422);
  });
});

describe("passkeys", () => {
  type Options = { challenge: string; user: { id: string }; rp: { id: string }; excludeCredentials?: { id: string }[] };

  const signUp = async (w: ReturnType<typeof world>, auth = authenticator()) => {
    const b = w.browser();
    const options = (await (await b.call("POST", "/api/auth/passkey/signup/options", { name: "Kalle" })).json()) as Options;
    expect(options.rp.id).toBe("kili.test");
    const credential = auth.create(options);
    const res = await b.call("POST", "/api/auth/signup", { ...PROFILE, passkey: credential });
    return { b, res, auth, credential };
  };

  test("sign up with a passkey, then sign in with it on another browser", async () => {
    const w = world();
    const { b, res, auth, credential } = await signUp(w);
    expect(res.status).toBe(200);
    expect(((await (await b.call("GET", "/api/me")).json()) as { name: string }).name).toBe("Kalle");

    const other = w.browser();
    const options = (await (await other.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    const login = await other.call("POST", "/api/auth/passkey/login", { response: auth.get(options, credential.id) });
    expect(login.status).toBe(200);
    expect(((await (await other.call("GET", "/api/me")).json()) as { name: string }).name).toBe("Kalle");
    expect(w.services.passkeys.get(credential.id)?.counter).toBe(1);
    expect(w.services.passkeys.get(credential.id)?.lastUsedAt).toBe(w.clock.now);
  });

  test("a challenge works once, and only for what it was made for", async () => {
    const w = world();
    const { auth, credential } = await signUp(w);
    const b = w.browser();
    const options = (await (await b.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    const answer = auth.get(options, credential.id);
    expect((await b.call("POST", "/api/auth/passkey/login", { response: answer })).status).toBe(200);
    // Replayed: the challenge is gone.
    expect((await b.call("POST", "/api/auth/passkey/login", { response: answer })).status).toBe(401);
    // Answering a challenge from another browser.
    const c = w.browser();
    await c.call("POST", "/api/auth/passkey/login/options", {});
    expect((await c.call("POST", "/api/auth/passkey/login", { response: auth.get(options, credential.id) })).status).toBe(401);
    // A sign-in challenge can't be used to sign up.
    const d = w.browser();
    const o2 = (await (await d.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    expect((await d.call("POST", "/api/auth/signup", { ...PROFILE, passkey: authenticator().create({ ...o2, user: { id: "x" } }) })).status).toBe(401);
  });

  test("a passkey made for another site, or a cloned one (counter going back), doesn't sign in", async () => {
    const w = world();
    const b = w.browser();
    const options = (await (await b.call("POST", "/api/auth/passkey/signup/options", {})).json()) as Options;
    const phishing = authenticator().create(options, { origin: "https://kili.evil" });
    expect((await b.call("POST", "/api/auth/signup", { ...PROFILE, passkey: phishing })).status).toBe(400);
    expect(w.db.query("SELECT count(*) AS n FROM users").get()).toEqual({ n: 1 });

    const { auth, credential } = await signUp(w);
    const sign = async (counter: number) => {
      const c = w.browser();
      const o = (await (await c.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
      return (await c.call("POST", "/api/auth/passkey/login", { response: auth.get(o, credential.id, { counter }) })).status;
    };
    expect(await sign(5)).toBe(200);
    expect(await sign(3)).toBe(401);
    // An unknown passkey.
    const c = w.browser();
    const o = (await (await c.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    const stranger = authenticator();
    const made = stranger.create({ challenge: "x", user: { id: "y" } });
    expect((await c.call("POST", "/api/auth/passkey/login", { response: stranger.get(o, made.id) })).status).toBe(401);
  });

  test("adding a second passkey and removing passkeys", async () => {
    const w = world();
    const { b, credential } = await signUp(w);
    const laptop = authenticator();
    const options = (await (await b.call("POST", "/api/auth/passkey/add/options", {})).json()) as Options;
    expect(options.excludeCredentials?.map((c) => c.id)).toEqual([credential.id]);
    expect((await b.call("POST", "/api/auth/passkey/add", { response: laptop.create(options) })).status).toBe(200);
    const view = (await (await b.call("GET", "/api/auth/logins")).json()) as { logins: { platform: string }[]; passkeys: { id: string }[] };
    expect(view.logins.map((l) => l.platform)).toEqual(["passkey"]);
    expect(view.passkeys).toHaveLength(2);

    // One of two can go, but not the one this browser signed in with; the last one is the only way in.
    expect((await b.call("DELETE", `/api/auth/passkeys/${credential.id}`)).status).toBe(409);
    expect((await b.call("DELETE", `/api/auth/passkeys/${view.passkeys[1]!.id}`)).status).toBe(200);
    expect((await b.call("DELETE", `/api/auth/passkeys/${credential.id}`)).status).toBe(409);
    expect((await b.call("DELETE", "/api/auth/passkeys/someone-elses")).status).toBe(404);
  });

  test("a passkey is added only in the session that asked for it", async () => {
    const w = world();
    const signedIn = () => {
      const b = w.browser();
      b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
      return b;
    };
    const b = signedIn();
    const before = new Set(b.jar.keys());
    const options = (await (await b.call("POST", "/api/auth/passkey/add/options", {})).json()) as Options;
    const flow = [...b.jar].find(([name]) => !before.has(name))!;
    // The same account in another session, holding the first one's flow cookie.
    const other = signedIn();
    other.jar.set(...flow);
    const res = await other.call("POST", "/api/auth/passkey/add", { response: authenticator().create(options) });
    expect([res.status, await res.json()]).toEqual([401, { error: "passkey_expired" }]);
    expect(w.services.passkeys.list(w.alice.id)).toEqual([]);
  });

  test("a Telegram account adds a passkey; its last passkey can go while Telegram is left", async () => {
    const w = world();
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const auth = authenticator();
    const options = (await (await b.call("POST", "/api/auth/passkey/add/options", {})).json()) as Options;
    const made = auth.create(options);
    expect((await b.call("POST", "/api/auth/passkey/add", { response: made })).status).toBe(200);
    expect(w.services.identities.list(w.alice.id).map((i) => i.platform)).toEqual(["telegram", "passkey"]);
    // Someone else's passkey can't be removed through this account.
    const other = await signUp(w);
    expect((await b.call("DELETE", `/api/auth/passkeys/${other.credential.id}`)).status).toBe(404);
    expect((await b.call("DELETE", `/api/auth/passkeys/${made.id}`)).status).toBe(200);
    expect(w.services.identities.list(w.alice.id).map((i) => i.platform)).toEqual(["telegram"]);
  });
});

describe("confirming again", () => {
  type Options = { challenge: string; user: { id: string }; allowCredentials?: { id: string }[] };
  type World = ReturnType<typeof world>;
  type Browser = ReturnType<World["browser"]>;
  const error = async (res: Response) => `${res.status} ${((await res.json()) as { error?: string }).error}`;

  /** Alice's browser, signed in with Telegram so long ago that she must confirm. */
  const stale = (w: World) => {
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    w.clock.now += CONFIRM_MS;
    return b;
  };
  const addPasskey = async (b: Browser, auth = authenticator()) => {
    const made = auth.create((await (await b.call("POST", "/api/auth/passkey/add/options", {})).json()) as Options);
    expect((await b.call("POST", "/api/auth/passkey/add", { response: made })).status).toBe(200);
    return { auth, id: made.id };
  };
  const withPasskey = async (b: Browser, key: { auth: ReturnType<typeof authenticator>; id: string }) => {
    const options = (await (await b.call("POST", "/api/auth/confirm/passkey/options", {})).json()) as Options;
    return b.call("POST", "/api/auth/confirm/passkey", { response: key.auth.get(options, key.id) });
  };
  const viaTelegram = async (w: World, b: Browser, id: number) => {
    const { state } = (await (await b.call("POST", "/api/auth/confirm/telegram/start", {})).json()) as { state: string };
    return b.call("POST", "/api/auth/confirm/telegram", { state, user: telegramUser(w, { id, first_name: "A" }) });
  };

  const GUARDED: [string, string, unknown?][] = [
    ["GET", "/api/account/gdpr-export"],
    ["POST", "/api/account/gdpr-export", {}],
    ["GET", "/api/account/export"],
    ["POST", "/api/account/export", {}],
    ["PUT", "/api/account/old-drinks", { months: 24 }],
    ["DELETE", "/api/account", { confirm: true }],
    ["POST", "/api/auth/google/link", {}],
    ["POST", "/api/auth/telegram/link/start", {}],
    ["POST", "/api/auth/passkey/add/options", {}],
    ["DELETE", "/api/auth/passkeys/x"],
    ["DELETE", "/api/auth/logins/google"],
  ];

  test("a session older than ten minutes can't export, delete or change logins; the rest goes on", async () => {
    const w = world();
    const b = stale(w);
    for (const [method, path, body] of GUARDED) expect(`${method} ${path}: ${await error(await b.call(method, path, body))}`).toBe(`${method} ${path}: 403 confirm_needed`);
    expect(w.services.accounts.get(w.alice.id)).not.toBeNull();
    for (const path of ["/api/me", "/api/auth/logins", "/api/auth/confirm"]) expect((await b.call("GET", path)).status).toBe(200);
  });

  test("a new passkey's answer needs a challenge given to a confirmed session", async () => {
    const w = world();
    const b = stale(w);
    const made = authenticator().create({ challenge: "x", user: { id: "y" } });
    expect((await b.call("POST", "/api/auth/passkey/add", { response: made })).status).toBe(401);
    expect(w.services.passkeys.list(w.alice.id)).toEqual([]);
  });

  test("Telegram confirms for ten minutes, only as the account's own login and with this visit's state", async () => {
    const w = world();
    const b = stale(w);
    expect(await (await b.call("GET", "/api/auth/confirm")).json()).toEqual({ methods: ["telegram"] });
    expect(await error(await viaTelegram(w, b, 999))).toBe("403 confirm_other_login");
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(403);
    // A result Telegram signed, but for a visit made to sign in.
    const { state } = (await (await b.call("POST", "/api/auth/telegram/start", {})).json()) as { state: string };
    expect((await b.call("POST", "/api/auth/confirm/telegram", { state, user: telegramUser(w, { id: 1, first_name: "A" }) })).status).toBe(401);

    expect((await viaTelegram(w, b, 1)).status).toBe(200);
    w.clock.now += CONFIRM_MS - 1;
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(200);
    w.clock.now += 1;
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(403);
    // It confirmed this browser's session, not the account's others.
    const other = stale(w);
    await viaTelegram(w, b, 1);
    expect((await other.call("GET", "/api/account/gdpr-export")).status).toBe(403);
  });

  test("Google confirms through its callback; a stranger's Google doesn't, nor does it link", async () => {
    const w = world();
    w.services.identities.link(w.alice.id, { platform: "google", platformUserId: "g-alice" });
    const b = stale(w);
    w.provider.claims = w.googleClaims("g-mallory");
    expect((await b.viaProvider("google", "confirm")).location).toBe("/settings#confirm_error=confirm_other_login");
    expect((await b.call("DELETE", "/api/auth/logins/google")).status).toBe(403);
    expect(w.services.identities.accountOf(w.services.identities.key({ platform: "google", platformUserId: "g-mallory" }))).toBeNull();
    w.provider.claims = w.googleClaims("g-alice");
    expect((await b.viaProvider("google", "confirm")).location).toBe("/settings#confirmed");
    expect((await b.call("DELETE", "/api/auth/logins/google")).status).toBe(200);
  });

  test("a passkey confirms, only the account's own and once", async () => {
    const w = world();
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const key = await addPasskey(b);
    w.clock.now += CONFIRM_MS;
    expect(await error(await b.call("GET", "/api/account/gdpr-export"))).toBe("403 confirm_needed");
    // Mallory's passkey, for an account of their own.
    const mallory = w.browser("6.6.6.6");
    const auth = authenticator();
    const made = auth.create((await (await mallory.call("POST", "/api/auth/passkey/signup/options", { name: "M" })).json()) as Options);
    expect((await mallory.call("POST", "/api/auth/signup", { ...PROFILE, passkey: made })).status).toBe(200);
    expect(await error(await withPasskey(b, { auth, id: made.id }))).toBe("403 confirm_other_login");
    // A sign-in's challenge doesn't confirm.
    const options = (await (await b.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    expect((await b.call("POST", "/api/auth/confirm/passkey", { response: key.auth.get(options, key.id) })).status).toBe(401);

    expect((await withPasskey(b, key)).status).toBe(200);
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(200);
  });

  test("a suspended account can confirm, and so get its data and delete it", async () => {
    const w = world();
    const b = stale(w);
    w.services.restrictions.set(w.alice.id, "all", null);
    expect(await error(await b.call("GET", "/api/account/gdpr-export"))).toBe("403 confirm_needed");
    expect((await viaTelegram(w, b, 1)).status).toBe(200);
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(200);
    expect((await b.call("DELETE", "/api/account", { confirm: true })).status).toBe(200);
  });

  test("an account whose only logins are switched off has nothing to confirm with, and isn't locked out of its data", async () => {
    const w = world({ passkeys: false, local: false });
    const ref = { platform: "google", platformUserId: "g-x" } as const;
    const { id } = w.services.accounts.register(ref, { name: "kalle", weight: 80, height: 180, gender: "mies" }).profile;
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(id, w.services.identities.key(ref)).sessionToken);
    w.clock.now += CONFIRM_MS;
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(200);
  });

  test("with nothing to confirm with, only the data and the deletion open, never a lasting way in", async () => {
    // Google is switched off; the account has nothing else. Others' ways in (Telegram, passkeys, Discord) are on.
    const w = world({ discord: DISCORD, passkeys: true, local: false });
    const ref = { platform: "google", platformUserId: "g-x" } as const;
    const { id } = w.services.accounts.register(ref, { name: "kalle", weight: 80, height: 180, gender: "mies" }).profile;
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(id, w.services.identities.key(ref)).sessionToken);
    w.clock.now += CONFIRM_MS;
    expect(await (await b.call("GET", "/api/auth/confirm")).json()).toEqual({ methods: [] });
    const shut: [string, string, unknown?][] = [
      ["POST", "/api/account/tokens", { name: "x", days: 365, canReadDrinks: true, canLog: true, canEditFavorites: true, canAddProducts: true }],
      ["POST", "/api/auth/discord/link", {}],
      ["POST", "/api/auth/telegram/link/start", {}],
      ["POST", "/api/auth/passkey/add/options", {}],
      ["DELETE", "/api/auth/passkeys/x"],
      ["DELETE", "/api/auth/logins/google"],
      ["PUT", "/api/account/old-drinks", { months: 24 }],
    ];
    for (const [method, path, body] of shut) expect(`${method} ${path}: ${await error(await b.call(method, path, body))}`).toBe(`${method} ${path}: 403 confirm_needed`);
    expect(w.services.apiTokens.list(id)).toEqual([]);
    expect((await b.call("GET", "/api/account/gdpr-export")).status).toBe(200);
    expect((await b.call("POST", "/api/account/gdpr-export", {})).status).toBe(200);

    // A link from a bot that knows the account is a fresh proof.
    const { token } = w.services.webSessions.createLoginLink(id, w.services.identities.key(ref));
    expect((await b.call("POST", "/api/auth/link", { token })).status).toBe(200);
    expect((await b.call("POST", "/api/auth/telegram/link/start", {})).status).toBe(200);
    w.clock.now += CONFIRM_MS;
    expect((await b.call("DELETE", "/api/account", { confirm: true })).status).toBe(200);
  });

  test("removing a passkey ends the sessions signed in with it", async () => {
    const w = world();
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const key = await addPasskey(b);
    await addPasskey(b);
    const phone = w.browser();
    const options = (await (await phone.call("POST", "/api/auth/passkey/login/options", {})).json()) as Options;
    expect((await phone.call("POST", "/api/auth/passkey/login", { response: key.auth.get(options, key.id) })).status).toBe(200);
    expect((await phone.call("DELETE", `/api/auth/passkeys/${key.id}`)).status).toBe(409); // its own
    expect((await b.call("DELETE", `/api/auth/passkeys/${key.id}`)).status).toBe(200);
    expect((await phone.call("GET", "/api/me")).status).toBe(401);
    expect((await b.call("GET", "/api/me")).status).toBe(200);
  });

  test("/admin opens only with a passkey approved on the server, used lately", async () => {
    const w = world(undefined, [1]);
    const config = { adminIds: [1] };
    const tool = (...args: string[]) => adminPasskeys(w.services, config, args);
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const admin = async () => error(await b.call("GET", "/api/admin"));
    // A fresh sign-in with Telegram isn't enough.
    expect(await admin()).toBe("403 passkey_needed");
    const key = await addPasskey(b);
    expect(await admin()).toBe("403 passkey_needed"); // made, but not used
    expect((await withPasskey(b, key)).status).toBe(200);
    expect(await admin()).toBe("403 passkey_not_approved");

    expect(tool().text).toContain(`${key.id.slice(0, 8)}  added`);
    expect(tool("approve", key.id.slice(0, 4)).ok).toBe(false);
    expect(tool("approve", key.id.slice(0, 8)).ok).toBe(true);
    expect((await b.call("GET", "/api/admin")).status).toBe(200);

    // Another one, added right after using it, isn't approved with it: a stolen session could else keep /admin.
    const second = await addPasskey(b);
    expect(w.services.passkeys.get(second.id)?.adminSince).toBeNull();
    expect((await withPasskey(b, second)).status).toBe(200);
    expect(await admin()).toBe("403 passkey_not_approved");
    expect(tool("approve", second.id.slice(0, 8)).ok).toBe(true);
    w.clock.now += 1;
    expect((await viaTelegram(w, b, 1)).status).toBe(200);
    expect(await admin()).toBe("403 passkey_needed");

    expect((await withPasskey(b, second)).status).toBe(200);
    expect((await b.call("GET", "/api/admin")).status).toBe(200);
    w.clock.now += CONFIRM_MS;
    expect(await admin()).toBe("403 passkey_needed");
    await withPasskey(b, second);
    expect(tool("revoke", second.id.slice(0, 8)).ok).toBe(true);
    expect(await admin()).toBe("403 passkey_not_approved");
  });

  test("the server's live numbers go on for a night after the passkey, and nothing else does", async () => {
    const w = world(undefined, [1]);
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const watch = async () => error(await b.call("GET", "/api/admin/load/now"));
    const WORKS = "404 not_found"; // past the guard: this app keeps no numbers
    expect(await watch()).toBe("403 passkey_needed"); // Telegram isn't enough here either
    const key = await addPasskey(b);
    await withPasskey(b, key);
    expect(await watch()).toBe("403 passkey_not_approved");
    w.services.passkeys.setAdmin(key.id, true);
    expect(await watch()).toBe(WORKS);

    w.clock.now += WATCH_MS - 1;
    expect(await watch()).toBe(WORKS);
    for (const path of ["/api/admin", "/api/admin/trends", "/api/admin/growth", "/api/admin/load"]) expect(await error(await b.call("GET", path))).toBe("403 passkey_needed");
    w.services.passkeys.setAdmin(key.id, false); // taken back: at once
    expect(await watch()).toBe("403 passkey_not_approved");
    w.services.passkeys.setAdmin(key.id, true);
    w.clock.now += 1;
    expect(await watch()).toBe("403 passkey_needed"); // asking all along didn't lengthen it
  });

  test("the approval tool names only admins' passkeys, and /admin stays hidden from others", async () => {
    const w = world(undefined, [2]);
    const b = w.browser();
    b.jar.set("__Host-kili", w.services.webSessions.createSession(w.alice.id, w.services.identities.key(tg(1))).sessionToken);
    const key = await addPasskey(b);
    await withPasskey(b, key);
    expect(adminPasskeys(w.services, { adminIds: [2] }, ["approve", key.id]).ok).toBe(false);
    w.services.passkeys.setAdmin(key.id, true);
    expect((await b.call("GET", "/api/admin")).status).toBe(404);
  });
});

describe("telling the owner of login changes", () => {
  test("every way of adding and removing tells it, with where the owner could be reached", () => {
    const { services } = setup();
    const { id } = services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" }).profile;
    const seen: string[] = [];
    services.identities.onLoginChange = (c) => seen.push(`${c.kind} ${c.platform} → ${c.contacts.map((x) => x.platform).join(",")}`);
    services.identities.link(id, { platform: "google", platformUserId: "g" });
    services.identities.link(id, { platform: "google", platformUserId: "g" }); // already there: nothing
    services.identities.redeemLinkCode(services.identities.createLinkCode(id).code, { platform: "discord", platformUserId: "7" });
    const key = (id: string) => ({ id, publicKey: new Uint8Array(1), counter: 0 });
    services.passkeys.add(id, key("k1"));
    services.passkeys.add(id, key("k2"));
    services.passkeys.remove(id, "k1");
    services.passkeys.remove(id, "k2");
    services.identities.unlink(id, "telegram"); // the owner's own, perhaps by someone else
    expect(seen).toEqual([
      "added google → telegram",
      "added discord → telegram,discord",
      "added passkey → telegram,discord",
      "added passkey → telegram,discord",
      "removed passkey → telegram,discord",
      "removed passkey → telegram,discord",
      "removed telegram → telegram,discord",
    ]);
  });

  test("the message goes to every chat and browser, in the account's language, and one failing doesn't stop the rest", async () => {
    const { services } = setup();
    const { id } = services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen", locale: "en" }).profile;
    const sent: string[] = [];
    let blocked = false;
    const api = { sendMessage: async (to: number, text: string) => (blocked ? Promise.reject(new Error("blocked")) : void sent.push(`tg ${to} ${text}`)) } as never;
    const discord = { dm: async (to: string) => (sent.push(`dc ${to}`), "ok") } as never;
    services.push.upsert(id, { endpoint: "https://push.example/1", p256dh: "p", auth: "a" });
    const push = { send: async (_: unknown, m: { body: string }) => (sent.push(`push ${m.body}`), "ok" as const) };
    const change = { accountId: id, kind: "added", platform: "passkey", contacts: [{ platform: "telegram", address: "1" }, { platform: "discord", address: "7" }] } as const;
    expect(await tellLoginChange({ api, services, push, discord }, { ...change, contacts: [...change.contacts] })).toBe(3);
    expect(sent[0]).toStartWith("tg 1 🔐 A sign-in method was added to your account: <b>Passkey</b>.");
    expect(sent).toContain("dc 7");
    expect(sent.at(-1)).toStartWith("push A sign-in method was added to your account: Passkey.");
    blocked = true;
    const original = console.error;
    console.error = () => {};
    try {
      expect(await tellLoginChange({ api, services, push, discord }, { ...change, contacts: [...change.contacts] })).toBe(2);
    } finally {
      console.error = original;
    }
  });
});

describe("FlowStore", () => {
  test("entries expire, are taken once, and the store has a cap", () => {
    let t = 0;
    const s = new FlowStore<number>(1000, () => t, 3);
    const a = s.put(1);
    expect(s.peek(a)).toBe(1);
    expect(s.take(a)).toBe(1);
    expect(s.take(a)).toBeNull();
    const b = s.put(2);
    t = 1000;
    expect(s.take(b)).toBeNull();
    const keys = [s.put(3), s.put(4), s.put(5), s.put(6)];
    expect(s.peek(keys[0])).toBeNull(); // the oldest went
    expect(s.peek(keys[3])).toBe(6);
    expect(s.peek(undefined)).toBeNull();
  });
});

test("every login platform has a name for the bot's Yhdistetyt palvelut", () => {
  for (const p of ["telegram", "discord", "google", "microsoft", "github", "passkey"] as const) expect(PLATFORM_NAMES[p]).toBeTruthy();
});
