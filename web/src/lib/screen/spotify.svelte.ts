// Spotify's player on the event screen, for the Spotify test (routes/screen/music, MusicBar.svelte).
// Spotify's Web Playback SDK makes this page a device the person's own Spotify app can play on.
// Its script is loaded only once they have signed in to Spotify, and only that page's policy
// allows it (SPOTIFY_POLICY in src/server/static.ts). The tokens stay in this tab
// (sessionStorage) and go to nobody but Spotify.

import { MUSIC_META } from "#shared/music.ts";
import { authorizeUrl, jamUrl, newPending, parseKept, readReturn, renewed, SignInAgain, stillGood, tokensForCode, withoutReturn, type Pending, type Tokens } from "./spotify-core.ts";

/** The name in the Spotify app's list of devices. */
export const DEVICE = "Bläkkiskili";
const SDK = "https://sdk.scdn.co/spotify-player.js";
const TOKENS_KEY = "kili-spotify";
const PENDING_KEY = "kili-spotify-pending";
const JAM_KEY = "kili-spotify-jam";

/** The parts of Spotify's SDK used here. */
interface SdkState {
  paused: boolean;
  track_window: { current_track: { uri: string; name: string; artists: { name: string }[] } | null };
}
interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement(): Promise<void>;
  resume(): Promise<void>;
  pause(): Promise<void>;
  addListener(event: "ready" | "not_ready", f: (e: { device_id: string }) => void): void;
  addListener(event: "player_state_changed", f: (s: SdkState | null) => void): void;
  addListener(event: "autoplay_failed", f: () => void): void;
  addListener(event: "initialization_error" | "authentication_error" | "account_error" | "playback_error", f: (e: { message: string }) => void): void;
}
interface Sdk {
  Player: new (options: { name: string; getOAuthToken: (give: (token: string) => void) => void; volume?: number }) => SdkPlayer;
}
type SdkWindow = Window & { Spotify?: Sdk; onSpotifyWebPlaybackSDKReady?: () => void };

export type Problem = "denied" | "failed" | "load" | "browser" | "auth" | "premium" | "playback" | "offline";

/** The Spotify app's client id the server put in this page for a tester; null on every other page and for everyone else. */
export const spotifyClientId = (): string | null =>
  typeof document === "undefined" ? null : (document.querySelector<HTMLMetaElement>(`meta[name="${MUSIC_META}"]`)?.content ?? null);

const kept = <T,>(key: string, fields: readonly (keyof T & string)[]): T | null => {
  try {
    return parseKept<T>(sessionStorage.getItem(key), fields);
  } catch {
    return null;
  }
};
const keep = (key: string, value: unknown) => {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {
    // storage off: signing in can't come back here, and says it failed
  }
};

let sdk: Promise<Sdk> | null = null;
function loadSdk(): Promise<Sdk> {
  sdk ??= new Promise<Sdk>((resolve, reject) => {
    const w = window as SdkWindow;
    if (w.Spotify) return resolve(w.Spotify);
    w.onSpotifyWebPlaybackSDKReady = () => (w.Spotify ? resolve(w.Spotify) : reject(new Error("spotify: no sdk")));
    const script = document.createElement("script");
    script.src = SDK;
    script.onerror = () => {
      script.remove();
      sdk = null; // the next try loads it again
      reject(new Error("spotify: sdk not loaded"));
    };
    document.head.append(script);
  });
  return sdk;
}

export class Music {
  /**
   * off: not signed in to Spotify. loading: the player is on its way. ready: it waits for a tap,
   * as browsers let a page play only after one. on: in the Spotify app's list of devices.
   */
  phase = $state<"off" | "loading" | "ready" | "on">("off");
  problem = $state<Problem | null>(null);
  /** What plays here; null until the Spotify app picks this device. */
  track = $state<{ name: string; artists: string; uri: string } | null>(null);
  paused = $state(true);
  /** The invite link of the host's Jam, pasted by them: shown as a QR code until taken off, as nothing tells when a Jam ends. */
  jam = $state<string | null>(jamUrl(kept<{ url: string }>(JAM_KEY, ["url"])?.url ?? ""));

  #clientId: string;
  #player: SdkPlayer | null = null;
  #tokens: Tokens | null = null;
  #renewing: Promise<string | null> | null = null;
  #closed = false;

  constructor(clientId: string) {
    this.#clientId = clientId;
  }

  get #redirectUri() {
    return location.origin + location.pathname;
  }

  /** On opening the page: back from Spotify, or reloaded while signed in. */
  async open() {
    const pending = kept<Pending>(PENDING_KEY, ["state", "verifier"]);
    const back = readReturn(location.search, pending);
    if (back) {
      keep(PENDING_KEY, null);
      history.replaceState(history.state, "", location.pathname + withoutReturn(location.search) + location.hash);
      if ("problem" in back) {
        this.problem = back.problem;
        return;
      }
      this.phase = "loading";
      try {
        this.#keepTokens(await tokensForCode(this.#clientId, this.#redirectUri, back.code, pending!.verifier, Date.now));
      } catch {
        this.phase = "off";
        this.problem = "failed"; // the code is good for one try
        return;
      }
    } else this.#tokens = kept<Tokens>(TOKENS_KEY, ["access", "refresh"]);
    if (this.#tokens && !this.#closed) await this.#prepare();
  }

  /** Leaves for Spotify's sign-in page, which comes back to this one. */
  async signIn() {
    this.problem = null;
    const pending = newPending();
    keep(PENDING_KEY, pending);
    location.assign(await authorizeUrl(this.#clientId, this.#redirectUri, pending));
  }

  async #prepare() {
    this.phase = "loading";
    this.problem = null;
    let Player: Sdk["Player"];
    try {
      ({ Player } = await loadSdk());
    } catch {
      this.phase = "off";
      this.problem = "load";
      return;
    }
    if (this.#closed) return;
    const player = new Player({ name: DEVICE, getOAuthToken: (give) => void this.#token().then((t) => t && give(t)), volume: 0.8 });
    player.addListener("ready", () => {
      this.phase = "on";
      this.problem = null;
    });
    player.addListener("not_ready", () => (this.problem = "offline"));
    player.addListener("player_state_changed", (s) => {
      const t = s?.track_window.current_track;
      this.track = t ? { name: t.name, artists: t.artists.map((a) => a.name).join(", "), uri: t.uri } : null;
      this.paused = s?.paused ?? true;
      if (this.problem === "playback") this.problem = null;
    });
    player.addListener("autoplay_failed", () => (this.paused = true)); // the play button is the tap it wants
    player.addListener("initialization_error", () => this.#end("browser"));
    player.addListener("authentication_error", () => this.#end("auth"));
    player.addListener("account_error", () => this.#end("premium"));
    player.addListener("playback_error", () => (this.problem = "playback"));
    this.#player = player;
    this.phase = "ready";
  }

  /** From a tap: starts the player, and the Spotify app then lists it. */
  start() {
    const player = this.#player;
    if (!player) return;
    this.phase = "loading";
    this.problem = null;
    void player.activateElement(); // first, and not awaited: the tap must still count
    void player.connect().then((ok) => {
      if (!ok && this.#player === player && this.phase === "loading") {
        this.phase = "ready";
        this.problem = "failed";
      }
    });
  }

  toggle() {
    const player = this.#player;
    if (!player) return;
    void player.activateElement();
    void (this.paused ? player.resume() : player.pause()).catch(() => (this.problem = "playback"));
  }

  /** Shows the Jam whose invite was pasted; false if it isn't one. An empty text takes the code off. */
  setJam(pasted: string): boolean {
    const url = jamUrl(pasted);
    if (!url && pasted.trim()) return false;
    this.jam = url;
    keep(JAM_KEY, url && { url });
    return true;
  }

  /** Ends the player and forgets the tokens. */
  disconnect() {
    this.#end(null);
  }

  /** The page closes: the player goes, the tokens stay for a reload. */
  close() {
    this.#closed = true;
    this.#player?.disconnect();
    this.#player = null;
  }

  #end(problem: Problem | null) {
    this.#player?.disconnect();
    this.#player = null;
    this.#keepTokens(null);
    this.track = null;
    this.paused = true;
    this.phase = "off";
    this.problem = problem;
  }

  #keepTokens(tokens: Tokens | null) {
    this.#tokens = tokens;
    keep(TOKENS_KEY, tokens);
  }

  /** A token that works now, asked for again until there is one; null once signed out. One renewal at a time: each may end the last one's. */
  #token(): Promise<string | null> {
    this.#renewing ??= this.#renew().finally(() => (this.#renewing = null));
    return this.#renewing;
  }

  async #renew(): Promise<string | null> {
    for (let delay = 2000; !this.#closed; delay = Math.min(delay * 2, 30_000)) {
      const tokens = this.#tokens;
      if (!tokens) return null;
      if (stillGood(tokens, Date.now())) return tokens.access;
      try {
        const next = await renewed(this.#clientId, tokens, Date.now);
        if (this.#tokens !== tokens) return null; // disconnected meanwhile
        this.#keepTokens(next);
        return next.access;
      } catch (e) {
        if (e instanceof SignInAgain) {
          this.#end("failed");
          return null;
        }
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    return null;
  }
}
