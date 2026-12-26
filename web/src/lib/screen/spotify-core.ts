// Signing in to Spotify from the browser (Authorization Code with PKCE: no secret, no server of
// ours in between), for the Spotify test's screen (routes/screen/music). Kept apart from the
// browser's own APIs so test/spotify.test.ts can check it; the player is spotify.svelte.ts.

import { COVER_HOSTS } from "#shared/music.ts";

const AUTHORIZE = "https://accounts.spotify.com/authorize";
const TOKEN = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1/";
/** What Spotify's player asks for, the queue's (user-read-playback-state, user-modify-playback-state) and the playlists'. The page reads neither the email address nor the subscription. */
export const SCOPES = "streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state playlist-read-private playlist-read-collaborative";
/** Tokens are renewed this long before they end. */
const RENEW_MS = 60_000;

export interface Tokens {
  access: string;
  refresh: string;
  expiresAt: number;
}

/** A sign-in on its way: made before leaving for Spotify, needed on the way back. */
export interface Pending {
  state: string;
  verifier: string;
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

export const newPending = (): Pending => ({ state: random(24), verifier: random(48) }); // 64 characters: PKCE wants 43-128

export async function authorizeUrl(clientId: string, redirectUri: string, pending: Pending): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier));
  return `${AUTHORIZE}?${new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPES,
    state: pending.state,
    code_challenge_method: "S256",
    code_challenge: base64url(new Uint8Array(digest)),
  })}`;
}

/**
 * What Spotify sent the browser back with; null when the address isn't a return from it. A code
 * counts only with the state this tab left with, or a link made by someone else could sign the
 * screen in to their Spotify.
 */
export function readReturn(search: string, pending: Pending | null): { code: string } | { problem: "denied" | "failed" } | null {
  const q = new URLSearchParams(search);
  const code = q.get("code");
  const error = q.get("error");
  if (!q.has("state") || (!code && !error)) return null;
  if (!pending || q.get("state") !== pending.state) return { problem: "failed" };
  if (error || !code) return { problem: error === "access_denied" ? "denied" : "failed" };
  return { code };
}

/** The address without what Spotify added to it. */
export function withoutReturn(search: string): string {
  const q = new URLSearchParams(search);
  for (const name of ["code", "state", "error"]) q.delete(name);
  const rest = q.toString();
  return rest ? `?${rest}` : "";
}

/** Spotify refused for good (a used code, a permission taken back): sign in again. Anything else is worth another try. */
export class SignInAgain extends Error {}

async function ask(body: Record<string, string>, oldRefresh: string, now: () => number, fetcher: typeof fetch): Promise<Tokens> {
  const res = await fetcher(TOKEN, { method: "POST", body: new URLSearchParams(body), credentials: "omit" });
  if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new SignInAgain(`spotify: ${res.status}`);
  if (!res.ok) throw new Error(`spotify: ${res.status}`);
  const data = (await res.json()) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
  if (typeof data.access_token !== "string" || typeof data.expires_in !== "number") throw new Error("spotify: no token");
  return {
    access: data.access_token,
    // a new one replaces the old, which then stops working; without a new one the old goes on
    refresh: typeof data.refresh_token === "string" ? data.refresh_token : oldRefresh,
    expiresAt: now() + data.expires_in * 1000,
  };
}

export const tokensForCode = (clientId: string, redirectUri: string, code: string, verifier: string, now: () => number, fetcher: typeof fetch = fetch) =>
  ask({ grant_type: "authorization_code", client_id: clientId, redirect_uri: redirectUri, code, code_verifier: verifier }, "", now, fetcher);

export const renewed = (clientId: string, tokens: Tokens, now: () => number, fetcher: typeof fetch = fetch) =>
  ask({ grant_type: "refresh_token", client_id: clientId, refresh_token: tokens.refresh }, tokens.refresh, now, fetcher);

export const stillGood = (tokens: Tokens, now: number) => tokens.expiresAt - now > RENEW_MS;

/** Something kept in sessionStorage as JSON, if it has the text fields it should. */
export function parseKept<T>(raw: string | null, fields: readonly (keyof T & string)[]): T | null {
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    return v && fields.every((f) => typeof v[f] === "string") ? (v as T) : null;
  } catch {
    return null;
  }
}

/** A track's or a playlist's page on Spotify; null for what has none (a file of the listener's own). */
export function trackUrl(uri: string): string | null {
  const m = /^spotify:(track|episode|playlist):([A-Za-z0-9]{10,40})$/.exec(uri);
  return m ? `https://open.spotify.com/${m[1]}/${m[2]}` : null;
}

const JAM_HOSTS = /^(?:open\.spotify\.com|spotify\.link|spotify\.app\.link)$/;

/**
 * The invite link in what the host pasted (Spotify's share text may have words around it), or null.
 * Spotify tells no app about a Jam, so this is the only way to its code. Spotify's own addresses
 * only: the guests scan what the screen shows.
 */
export function jamUrl(pasted: string): string | null {
  const found = /https:\/\/[^\s<>"]{4,400}/.exec(pasted)?.[0];
  try {
    const url = new URL(found ?? "");
    return JAM_HOSTS.test(url.host) && !url.username && url.pathname.length > 1 ? url.href : null;
  } catch {
    return null;
  }
}

// ---------- What is playing ----------

/** How long before a song ends the next one is told. */
export const NEXT_MS = 20_000;

/** Where a song was when Spotify last told, on the page's own clock (`at`). */
export interface Place {
  position: number;
  duration: number;
  paused: boolean;
  at: number;
}

/** How far the song is now: Spotify tells only when something changes, so the time since is added. */
export const playedMs = (p: Place, now: number) => Math.max(0, Math.min(p.duration, p.position + (p.paused ? 0 : now - p.at)));

/** The song is about to end, so the next one is shown. */
export const nearEnd = (played: number, duration: number) => duration > 0 && duration - played <= NEXT_MS;

/** 83000 → "1:23", an hour and more → "1:02:03". */
export function playTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** The cover to show small, sharp on a TV too: the smallest of at least `atLeast` px, else the largest. Only from where the page's policy lets pictures come. */
export function coverUrl(images: readonly { url: string; width?: number | null }[] | undefined, atLeast = 200): string | null {
  const own = (images ?? []).filter((i) => COVER_HOSTS.some((host) => i.url.startsWith(`${host}/`))).sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (own.find((i) => (i.width ?? 0) >= atLeast) ?? own.at(-1))?.url ?? null;
}

// ---------- Finding songs, the queue ----------

/** Spotify's Web API said no; 429: too many requests, of all testers together. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`spotify api: ${status}`);
  }
}

/** One request, never repeated by itself: a repeated one could queue a song twice, and 429 may last long. */
export async function callApi(token: string, method: "GET" | "POST" | "PUT", path: string, query: Record<string, string>, body?: unknown, fetcher: typeof fetch = fetch): Promise<Response> {
  const res = await fetcher(`${API}${path}${Object.keys(query).length ? `?${new URLSearchParams(query)}` : ""}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    credentials: "omit",
  });
  if (!res.ok) throw new ApiError(res.status);
  return res;
}

/** A song as Spotify's Web API gives it, or a podcast's episode (in the queue). */
interface ApiSong {
  uri?: string;
  name?: string;
  duration_ms?: number;
  is_playable?: boolean;
  artists?: { name: string }[];
  album?: { images?: { url: string; width?: number | null }[] };
  show?: { name?: string };
  images?: { url: string; width?: number | null }[];
}

/** A song a search found, or one in the queue. */
export interface Found {
  uri: string;
  name: string;
  artists: string;
  cover: string | null;
  duration: number;
}

/** The songs in a search's answer; what isn't a playable track is left out. */
export function foundSongs(answer: unknown): Found[] {
  const items = (answer as { tracks?: { items?: unknown } } | null)?.tracks?.items;
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  return (items as (ApiSong | null)[]).flatMap((t) => {
    if (!t?.uri || !t.name || t.is_playable === false || !trackUrl(t.uri) || seen.has(t.uri)) return [];
    seen.add(t.uri);
    return [found(t, t.uri, t.name)];
  });
}

const found = (t: ApiSong, uri: string, name: string): Found => ({
  uri,
  name,
  artists: t.artists?.map((a) => a.name).join(", ") ?? t.show?.name ?? "",
  cover: coverUrl(t.album?.images ?? t.images, 88),
  duration: t.duration_ms ?? 0,
});

/** What comes after the song that plays, in order: queued songs, then the playlist's. The same song may be there twice. */
export function queueIn(answer: unknown): Found[] {
  const queue = (answer as { queue?: unknown } | null)?.queue;
  if (!Array.isArray(queue)) return [];
  return (queue as (ApiSong | null)[]).flatMap((t) => (t?.uri && t.name ? [found(t, t.uri, t.name)] : []));
}

/** One of the account's own or followed playlists. */
export interface Playlist {
  uri: string;
  name: string;
  cover: string | null;
  songs: number;
}
/** How many are asked for at a time: the most Spotify gives. */
export const PLAYLISTS_PAGE = 50;

/** The playlists in an answer, and whether there are more after them. */
export function playlistsIn(answer: unknown): { list: Playlist[]; more: boolean } {
  const { items, next } = (answer ?? {}) as { items?: unknown; next?: unknown };
  if (!Array.isArray(items)) return { list: [], more: false };
  const list = (items as (null | { uri?: string; name?: string; images?: { url: string; width?: number | null }[] | null; items?: { total?: number } })[]).flatMap((p) =>
    p?.uri && trackUrl(p.uri) ? [{ uri: p.uri, name: p.name || "–", cover: coverUrl(p.images ?? undefined, 88), songs: p.items?.total ?? 0 }] : [],
  );
  return { list, more: typeof next === "string" };
}

// ---------- Other devices ----------

/** One of the account's devices. */
export interface Device {
  id: string;
  name: string;
  /** Spotify's word: "Computer", "Smartphone", "Speaker"… */
  type: string;
  /** 0 to 1; null if it can't be set. */
  volume: number | null;
  /** It takes no commands from apps like this. */
  restricted: boolean;
}
interface ApiDevice {
  id?: string | null;
  name?: string;
  type?: string;
  is_restricted?: boolean;
  is_private_session?: boolean;
  volume_percent?: number | null;
  supports_volume?: boolean;
}
const deviceOf = (d: ApiDevice): Device => ({
  id: d.id ?? "",
  name: d.name || "–",
  type: d.type ?? "",
  volume: typeof d.volume_percent === "number" && d.supports_volume !== false ? d.volume_percent / 100 : null,
  restricted: d.is_restricted === true || !d.id,
});

/** The devices one can play on; one without an id can't be named in a request. */
export function devicesIn(answer: unknown): Device[] {
  const devices = (answer as { devices?: unknown } | null)?.devices;
  return Array.isArray(devices) ? (devices as (ApiDevice | null)[]).flatMap((d) => (d?.id ? [deviceOf(d)] : [])) : [];
}

/** What the account plays, on whichever device. */
export interface Playback {
  device: Device;
  song: Found;
  playing: boolean;
  position: number;
  canSkip: boolean;
  /** The same song over and over. */
  repeatsSong: boolean;
}

/** Null when there is no song to tell of: nothing, an advertisement, or a private session, which isn't for a screen others see. */
export function playbackIn(answer: unknown): Playback | null {
  const a = answer as { device?: ApiDevice | null; item?: ApiSong | null; is_playing?: boolean; progress_ms?: number | null; repeat_state?: string; actions?: { disallows?: { skipping_next?: boolean } } } | null;
  if (!a?.device || a.device.is_private_session || !a.item?.uri || !a.item.name) return null;
  const device = deviceOf(a.device);
  return {
    device,
    song: found(a.item, a.item.uri, a.item.name),
    playing: a.is_playing === true,
    position: a.progress_ms ?? 0,
    canSkip: !device.restricted && !a.actions?.disallows?.skipping_next,
    repeatsSong: a.repeat_state === "track",
  };
}
