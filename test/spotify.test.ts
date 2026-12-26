// The Spotify test (SPOTIFY_CLIENT_ID, SPOTIFY_TESTERS): there for its testers, and no sign of it for anyone else.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MUSIC_PATH } from "../shared/music.ts";
import { docsByLocale } from "../src/bot/context.ts";
import { loadConfig } from "../src/config.ts";
import { createWebApp } from "../src/server/app.ts";
import { serveWebApp } from "../src/server/server.ts";
import { StaticSite } from "../src/server/static.ts";
import { ApiError, authorizeUrl, callApi, coverUrl, devicesIn, foundSongs, jamUrl, nearEnd, newPending, NEXT_MS, parseKept, playbackIn, playedMs, playlistsIn, playTime, queueIn, readReturn, renewed, SCOPES, SignInAgain, stillGood, tokensForCode, trackUrl, withoutReturn, type Tokens } from "../web/src/lib/screen/spotify-core.ts";
import { setup, testConfig, tg } from "./helpers.ts";

const CLIENT = "0123456789abcdef0123456789abcdef";
const BODY = { name: "x", fullName: "X", weight: 75, height: 178, gender: "mies" } as const;

const dir = mkdtempSync(join(tmpdir(), "kili-spotify-"));
writeFileSync(join(dir, "index.html"), "<!doctype html><head><script>boot()</script></head>");

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

/** A server with a tester (Telegram 1) and someone else (Telegram 2). `on: false`: the test isn't configured. */
function world(on = true) {
  const { services } = setup();
  const config = testConfig();
  config.web = { ...config.web, enabled: true };
  const app = createWebApp({
    services,
    botToken: "1:x",
    botUsername: "bot",
    origin: "http://localhost",
    docs: docsByLocale(config),
    spotify: on ? { clientId: CLIENT, testers: { telegram: [1], discord: ["77"] } } : undefined,
  });
  const server = serveWebApp(app, { port: 0, site: new StaticSite(dir) });
  open.push(() => (app.close(), void server.stop(true)));
  const person = (id: number) => {
    const { profile } = services.accounts.register(tg(id), BODY);
    const { sessionToken } = services.webSessions.createSession(profile.id, services.identities.key(tg(id)));
    return { profile, cookie: `kili=${sessionToken}` };
  };
  const get = (path: string, cookie?: string) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers: cookie ? { cookie } : {} });
  return { services, tester: person(1), other: person(2), get };
}

describe("who has it", () => {
  test("a tester's page allows Spotify's player, names the client and is cached nowhere", async () => {
    const w = world();
    const res = await w.get(MUSIC_PATH, w.tester.cookie);
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toMatch(/script-src 'self' 'sha256-[^;]* https:\/\/sdk\.scdn\.co;/);
    expect(csp).toContain("frame-src https://sdk.scdn.co;");
    expect(csp).toContain("img-src 'self' data: https://i.scdn.co https://mosaic.scdn.co https://image-cdn-ak.spotifycdn.com https://image-cdn-fa.spotifycdn.com;");
    expect(csp).toContain("connect-src 'self' https://accounts.spotify.com https://api.spotify.com;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.text()).toContain(`<meta name="kili-music" content="${CLIENT}" />`);
  });

  test("for anyone else it is the same answer as an address that doesn't exist", async () => {
    const w = world();
    const off = world(false);
    const same = async (get: typeof w.get, cookie?: string) => {
      const [music, unknown] = await Promise.all([get(MUSIC_PATH, cookie), get("/screen/nothing", cookie)]);
      expect(music.status).toBe(unknown.status);
      for (const h of ["content-security-policy", "cache-control"]) expect(music.headers.get(h)).toBe(unknown.headers.get(h));
      expect(await music.text()).toBe(await unknown.text());
    };
    await same(w.get, w.other.cookie);
    await same(w.get, "kili=nonsense");
    await same(w.get);
    await same(off.get, off.tester.cookie);
  });

  test("no other page of a tester's allows Spotify", async () => {
    const w = world();
    for (const path of ["/", "/screen", "/screen/music/x", "/cast"]) {
      const res = await w.get(path, w.tester.cookie);
      expect(res.headers.get("content-security-policy")).not.toContain("scdn");
      expect(await res.text()).not.toContain("kili-music");
    }
  });

  test("only a tester's /api/me and privacy text mention it", async () => {
    const w = world();
    const me = async (cookie: string) => (await (await w.get("/api/me", cookie)).json()) as object;
    expect(await me(w.tester.cookie)).toMatchObject({ music: true });
    expect(await me(w.other.cookie)).not.toHaveProperty("music");
    const privacy = async (lang: string, cookie?: string) => (await w.get(`/api/docs/privacy?lang=${lang}`, cookie)).text();
    for (const lang of ["fi", "en", "sv"]) {
      expect(await privacy(lang, w.tester.cookie)).toContain("Spotify");
      expect(await privacy(lang, w.other.cookie)).not.toContain("Spotify");
      expect(await privacy(lang)).not.toContain("Spotify");
    }
    expect(await (await w.get("/api/docs/terms", w.tester.cookie)).text()).not.toContain("Spotify");
  });

  test("a suspended tester doesn't", async () => {
    const w = world();
    w.services.restrictions.set(w.tester.profile.id, "all", null);
    expect(await (await w.get(MUSIC_PATH, w.tester.cookie)).text()).not.toContain("kili-music");
  });
});

describe("SPOTIFY_CLIENT_ID and SPOTIFY_TESTERS", () => {
  const load = (id: string, testers: string) => {
    const saved = { ...process.env };
    Object.assign(process.env, { BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), SPOTIFY_CLIENT_ID: id, SPOTIFY_TESTERS: testers });
    try {
      return loadConfig().web.spotify;
    } finally {
      process.env = saved;
    }
  };
  test("both or neither, and a typo stops the start", () => {
    expect(load("", "")).toBeUndefined();
    expect(load(` ${CLIENT} `, "1, discord:77")).toEqual({ clientId: CLIENT, testers: { telegram: [1], discord: ["77"] } });
    expect(() => load(CLIENT, "")).toThrow("together");
    expect(() => load("", "1")).toThrow("together");
    expect(() => load("abc", "1")).toThrow("SPOTIFY_CLIENT_ID");
    expect(() => load(CLIENT, "1, @someone")).toThrow("SPOTIFY_TESTERS");
  });
});

describe("signing in to Spotify", () => {
  test("the address has the PKCE challenge of the kept verifier, never the verifier", async () => {
    const pending = newPending();
    expect(pending.verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    const url = new URL(await authorizeUrl(CLIENT, "https://kili.test/screen/music", pending));
    expect(url.origin + url.pathname).toBe("https://accounts.spotify.com/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT,
      response_type: "code",
      redirect_uri: "https://kili.test/screen/music",
      scope: SCOPES,
      state: pending.state,
      code_challenge_method: "S256",
      code_challenge: new Bun.CryptoHasher("sha256").update(pending.verifier).digest("base64url"),
    });
    expect(url.href).not.toContain(pending.verifier);
  });

  test("a return counts only with this tab's state", () => {
    const pending = { state: "s1", verifier: "v" };
    expect(readReturn("?code=c&state=s1", pending)).toEqual({ code: "c" });
    expect(readReturn("?code=c&state=other", pending)).toEqual({ problem: "failed" });
    expect(readReturn("?code=c&state=s1", null)).toEqual({ problem: "failed" });
    expect(readReturn("?error=access_denied&state=s1", pending)).toEqual({ problem: "denied" });
    expect(readReturn("?error=server_error&state=s1", pending)).toEqual({ problem: "failed" });
    for (const plain of ["", "?theme=dark", "?code=c"]) expect(readReturn(plain, pending)).toBeNull();
    expect(withoutReturn("?theme=dark&code=c&state=s1")).toBe("?theme=dark");
    expect(withoutReturn("?code=c&state=s1")).toBe("");
  });

  const answering = (status: number, body: unknown) => {
    const sent: { url: string; body: Record<string, string> }[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push({ url, body: Object.fromEntries(init.body as URLSearchParams) });
      return Response.json(body, { status });
    }) as unknown as typeof fetch;
    return { sent, fetcher };
  };

  test("the code is changed for tokens with the verifier", async () => {
    const s = answering(200, { access_token: "a", refresh_token: "r", expires_in: 3600 });
    expect(await tokensForCode(CLIENT, "https://kili.test/screen/music", "c", "v", () => 1000, s.fetcher)).toEqual({ access: "a", refresh: "r", expiresAt: 3_601_000 });
    expect(s.sent).toEqual([
      { url: "https://accounts.spotify.com/api/token", body: { grant_type: "authorization_code", client_id: CLIENT, redirect_uri: "https://kili.test/screen/music", code: "c", code_verifier: "v" } },
    ]);
  });

  test("a renewal keeps the old refresh token unless a new one comes", async () => {
    const old: Tokens = { access: "a", refresh: "r1", expiresAt: 0 };
    expect((await renewed(CLIENT, old, () => 0, answering(200, { access_token: "b", expires_in: 1 }).fetcher)).refresh).toBe("r1");
    expect((await renewed(CLIENT, old, () => 0, answering(200, { access_token: "b", refresh_token: "r2", expires_in: 1 }).fetcher)).refresh).toBe("r2");
  });

  test("a refusal asks to sign in again; a busy or broken server only waits", async () => {
    const old: Tokens = { access: "a", refresh: "r", expiresAt: 0 };
    const failure = (status: number) => renewed(CLIENT, old, () => 0, answering(status, {}).fetcher).catch((e: unknown) => e);
    expect(await failure(400)).toBeInstanceOf(SignInAgain);
    for (const status of [429, 500, 503]) {
      const e = await failure(status);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(SignInAgain);
    }
  });

  test("a token is renewed a minute before it ends, and broken storage is nothing", () => {
    expect(stillGood({ access: "a", refresh: "r", expiresAt: 100_000 }, 30_000)).toBe(true);
    expect(stillGood({ access: "a", refresh: "r", expiresAt: 100_000 }, 40_000)).toBe(false);
    for (const raw of [null, "", "{", "null", "7", '{"access":1,"refresh":"r"}']) expect(parseKept<Tokens>(raw, ["access", "refresh"])).toBeNull();
  });
});

describe("links", () => {
  test("a track's page on Spotify", () => {
    expect(trackUrl("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M")).toBe("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M");
    expect(trackUrl("spotify:track:4uLU6hMCjMI75M1A2tKUQC")).toBe("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC");
    for (const uri of ["spotify:local:a:b:c:10", "javascript:alert(1)", "spotify:track:../x"]) expect(trackUrl(uri)).toBeNull();
  });

  test("a Jam's invite is found in the pasted text, and only Spotify's addresses count", () => {
    expect(jamUrl(" Join my Jam! https://spotify.link/AbC123 ")).toBe("https://spotify.link/AbC123");
    expect(jamUrl("https://open.spotify.com/socialsession/abc?si=1")).toBe("https://open.spotify.com/socialsession/abc?si=1");
    for (const bad of ["", "spotify.link/x", "http://spotify.link/x", "https://spotify.link", "https://evil.test/spotify.link/x", "https://spotify.link.evil.test/x", "https://spotify.link@evil.test/x", "https://u@spotify.link/x"])
      expect(jamUrl(bad), bad).toBeNull();
  });
});

describe("what is playing", () => {
  test("the time runs from where Spotify last said, stops when paused and at the end", () => {
    const place = { position: 60_000, duration: 200_000, paused: false, at: 1000 };
    expect(playedMs(place, 1000)).toBe(60_000);
    expect(playedMs(place, 6000)).toBe(65_000);
    expect(playedMs(place, 999_999)).toBe(200_000);
    expect(playedMs({ ...place, paused: true }, 6000)).toBe(60_000);
  });

  test("times", () => {
    expect([0, 999, 9_000, 83_000, 600_000, 3_723_000].map(playTime)).toEqual(["0:00", "0:00", "0:09", "1:23", "10:00", "1:02:03"]);
  });

  test("the next song is told near the end only, and not before a length is known", () => {
    expect(nearEnd(200_000 - NEXT_MS - 1, 200_000)).toBe(false);
    expect(nearEnd(200_000 - NEXT_MS, 200_000)).toBe(true);
    expect(nearEnd(0, 0)).toBe(false);
  });

  test("the cover: small but sharp, from Spotify's picture server only", () => {
    const at = (width: number | null) => ({ url: `https://i.scdn.co/image/${width}`, width });
    expect(coverUrl([at(300), at(64), at(640)])).toBe(at(300).url);
    expect(coverUrl([at(64)])).toBe(at(64).url);
    expect(coverUrl([at(null)])).toBe(at(null).url);
    for (const none of [undefined, [], [{ url: "https://evil.test/image/300", width: 300 }]]) expect(coverUrl(none)).toBeNull();
  });
});

describe("finding songs", () => {
  test("the playable tracks of an answer, each once, and nothing from a broken one", () => {
    const uri = "spotify:track:4uLU6hMCjMI75M1A2tKUQC";
    const track = { uri, name: "Song", duration_ms: 61_000, artists: [{ name: "A" }, { name: "B" }], album: { images: [{ url: "https://i.scdn.co/image/300", width: 300 }, { url: "https://i.scdn.co/image/64", width: 64 }] } };
    const other = { ...track, uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQD" };
    expect(foundSongs({ tracks: { items: [track, null, track, { ...other, is_playable: false }, { ...other, uri: "spotify:local:a:b:c:1" }, {}] } })).toEqual([
      { uri, name: "Song", artists: "A, B", cover: "https://i.scdn.co/image/300", duration: 61_000 },
    ]);
    for (const broken of [null, {}, { tracks: null }, { tracks: { items: "x" } }]) expect(foundSongs(broken)).toEqual([]);
  });

  test("the queue in its order, the same song twice too, an episode with its show, a file without a link", () => {
    const track = { uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC", name: "Song", duration_ms: 1000, artists: [{ name: "A" }], album: { images: [{ url: "https://i.scdn.co/image/1", width: 300 }] } };
    const episode = { uri: "spotify:episode:4uLU6hMCjMI75M1A2tKUQC", name: "Osa 1", duration_ms: 2000, show: { name: "Podcast" }, images: [{ url: "https://i.scdn.co/image/2", width: 300 }] };
    const file = { uri: "spotify:local:a:b:c:1", name: "Oma", duration_ms: 3000, artists: [] };
    const song = { uri: track.uri, name: "Song", artists: "A", cover: "https://i.scdn.co/image/1", duration: 1000 };
    expect(queueIn({ currently_playing: track, queue: [track, episode, null, track, file] })).toEqual([
      song,
      { uri: episode.uri, name: "Osa 1", artists: "Podcast", cover: "https://i.scdn.co/image/2", duration: 2000 },
      song,
      { uri: file.uri, name: "Oma", artists: "", cover: null, duration: 3000 },
    ]);
    for (const broken of [null, {}, { queue: null }]) expect(queueIn(broken)).toEqual([]);
  });

  test("the account's playlists, with covers from Spotify's servers only", () => {
    const uri = "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M";
    const at = (url: string) => [{ url, width: null, height: null }];
    const answer = { next: "https://api.spotify.com/v1/me/playlists?offset=50", items: [{ uri, name: "Sauna", images: at("https://mosaic.scdn.co/300/x"), items: { total: 12 } }, null, { uri: "javascript:x", name: "X" }, { uri, name: "", images: at("https://evil.test/x") }, { uri, name: "Tyhjä", images: null }] };
    expect(playlistsIn(answer)).toEqual({
      list: [{ uri, name: "Sauna", cover: "https://mosaic.scdn.co/300/x", songs: 12 }, { uri, name: "–", cover: null, songs: 0 }, { uri, name: "Tyhjä", cover: null, songs: 0 }],
      more: true,
    });
    expect(playlistsIn({ items: [], next: null })).toEqual({ list: [], more: false });
    for (const broken of [null, {}, { items: "x" }]) expect(playlistsIn(broken)).toEqual({ list: [], more: false });
  });

  test("a request goes once to Spotify's API with the token in its header only, and a refusal tells its status", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    const answer = (status: number) => (async (url: string, init: RequestInit) => (sent.push({ url, init }), new Response(null, { status }))) as unknown as typeof fetch;
    await callApi("secret", "PUT", "me/player/play", { device_id: "d" }, { uris: ["u"] }, answer(204));
    expect(sent[0]!.url).toBe("https://api.spotify.com/v1/me/player/play?device_id=d");
    expect(sent[0]!.init).toMatchObject({ method: "PUT", body: '{"uris":["u"]}', credentials: "omit", headers: { authorization: "Bearer secret", "content-type": "application/json" } });
    const refused = await callApi("secret", "POST", "me/player/queue", { uri: "u" }, undefined, answer(429)).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect((refused as ApiError).status).toBe(429);
    expect(sent).toHaveLength(2);
  });
});

describe("other devices", () => {
  const phone = { id: "p", name: "Puhelin", type: "Smartphone", is_active: true, is_restricted: false, is_private_session: false, volume_percent: 40, supports_volume: true };
  const uri = "spotify:track:4uLU6hMCjMI75M1A2tKUQC";
  const state = { device: phone, is_playing: true, progress_ms: 5000, repeat_state: "off", item: { uri, name: "Song", duration_ms: 60_000, artists: [{ name: "A" }] }, actions: { disallows: {} } };

  test("the list: without an id it can't be played on, and some volumes can't be set", () => {
    expect(devicesIn({ devices: [phone, null, { ...phone, id: null }, { ...phone, id: "s", supports_volume: false, is_restricted: true }] })).toEqual([
      { id: "p", name: "Puhelin", type: "Smartphone", volume: 0.4, restricted: false },
      { id: "s", name: "Puhelin", type: "Smartphone", volume: null, restricted: true },
    ]);
    for (const broken of [null, {}, { devices: 1 }]) expect(devicesIn(broken)).toEqual([]);
  });

  test("what plays elsewhere", () => {
    expect(playbackIn(state)).toEqual({
      device: { id: "p", name: "Puhelin", type: "Smartphone", volume: 0.4, restricted: false },
      song: { uri, name: "Song", artists: "A", cover: null, duration: 60_000 },
      playing: true,
      position: 5000,
      canSkip: true,
      repeatsSong: false,
    });
    expect(playbackIn({ ...state, actions: { disallows: { skipping_next: true } } })!.canSkip).toBe(false);
    expect(playbackIn({ ...state, device: { ...phone, is_restricted: true } })!.canSkip).toBe(false);
  });

  test("a private session, an advertisement and nothing aren't shown", () => {
    for (const none of [null, {}, { ...state, item: null }, { ...state, device: null }, { ...state, device: { ...phone, is_private_session: true } }]) expect(playbackIn(none)).toBeNull();
  });
});
