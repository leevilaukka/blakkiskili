// Spotify's player on the event screen, for the Spotify test (routes/screen/music, MusicBar.svelte).
// Spotify's Web Playback SDK makes this page a device the person's own Spotify app can play on.
// Its script is loaded only once they have signed in to Spotify, and only that page's policy
// allows it (SPOTIFY_POLICY in src/server/static.ts). The tokens stay in this tab
// (sessionStorage) and go to nobody but Spotify.

import { MUSIC_META } from "#shared/music.ts";
import { ApiError, authorizeUrl, callApi, coverUrl, devicesIn, foundSongs, jamUrl, nearEnd, newPending, parseKept, playbackIn, playedMs, PLAYLISTS_PAGE, playlistsIn, queueIn, readReturn, renewed, SignInAgain, stillGood, tokensForCode, withoutReturn, type Device, type Found, type Pending, type Playback, type Place, type Playlist, type Tokens } from "./spotify-core.ts";

/** The name in the Spotify app's list of devices. */
export const DEVICE = "Bläkkiskili";
const SDK = "https://sdk.scdn.co/spotify-player.js";
/** Its number goes up with SCOPES: tokens from before lack the new permission. */
const TOKENS_KEY = "kili-spotify-4";
const OLD_TOKENS_KEY = "kili-spotify-3";
const PENDING_KEY = "kili-spotify-pending";
const JAM_KEY = "kili-spotify-jam";
const VOLUME_KEY = "kili-spotify-volume";

/** The parts of Spotify's SDK used here. */
interface SdkTrack {
  uri: string;
  name: string;
  artists: { name: string }[];
  album?: { images?: { url: string; width?: number | null }[] };
}
interface SdkState {
  paused: boolean;
  position: number;
  duration: number;
  /** 2: the same song over and over. */
  repeat_mode: number;
  /** What Spotify doesn't allow now. */
  disallows?: { skipping_next?: boolean };
  track_window: { current_track: SdkTrack | null; next_tracks?: SdkTrack[] };
}
interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement(): Promise<void>;
  getCurrentState(): Promise<SdkState | null>;
  resume(): Promise<void>;
  pause(): Promise<void>;
  nextTrack(): Promise<void>;
  getVolume(): Promise<number | null>;
  setVolume(volume: number): Promise<void>;
  addListener(event: "ready" | "not_ready", f: (e: { device_id: string }) => void): void;
  addListener(event: "player_state_changed", f: (s: SdkState | null) => void): void;
  addListener(event: "autoplay_failed", f: () => void): void;
  addListener(event: "initialization_error" | "authentication_error" | "account_error" | "playback_error", f: (e: { message: string }) => void): void;
}
interface Sdk {
  Player: new (options: { name: string; getOAuthToken: (give: (token: string) => void) => void; volume?: number }) => SdkPlayer;
}
/** A song as it is shown. */
interface Song {
  name: string;
  artists: string;
}
const song = (t: SdkTrack): Song => ({ name: t.name, artists: t.artists.map((a) => a.name).join(", ") });
/** The shown time moves on by itself; this often it is set right by the player (a song that stopped to load). */
const TICK_MS = 500;
const CHECK_TICKS = 10;
/** How long a song put in the queue may take to show as the next one. */
const QUEUED_MS = 3000;
/**
 * How often to ask what plays on another device: Spotify tells this page only of its own playing,
 * and counts the requests of all testers together. Asked at once after a button and at a song's end.
 */
const WATCH_PLAYING_MS = 15_000;
const WATCH_IDLE_MS = 60_000;
/** After "too many requests", twice as long each time up to this. */
const WATCH_BUSY_MAX_MS = 900_000;
/** Spotify's servers know of a command a moment after it. */
const COMMAND_MS = 700;
/** The playlists are asked for again after this: the addresses of their covers end within a day. */
const PLAYLISTS_MS = 3_600_000;

type SdkWindow = Window & { Spotify?: Sdk; onSpotifyWebPlaybackSDKReady?: () => void };

export type Problem = "denied" | "failed" | "load" | "browser" | "auth" | "premium" | "playback" | "nothing" | "offline";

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
  /** What plays, here or on the device in `remote`; null when nothing does. */
  track = $state<(Song & { uri: string; cover: string | null }) | null>(null);
  /** The other device that plays it; null when it plays here. */
  remote = $state.raw<Device | null>(null);
  /** The song after it; null at the end of the queue and when one song repeats. */
  next = $state<Song | null>(null);
  paused = $state(true);
  /** Spotify lets the song be skipped now. */
  canSkip = $state(false);
  /** This page's own, 0 to 1, the same as this device's in the Spotify app. */
  #volume = $state(kept<{ volume: number }>(VOLUME_KEY, [])?.volume ?? 0.8);
  /** How far the song is, and its length (ms). */
  played = $state(0);
  duration = $state(0);
  /** What comes after this song, once asked for (loadQueue). */
  queue = $state.raw<Found[] | null>(null);
  /** Changes when the queue probably has: another song playing or coming next, or one added here. */
  queueKey = $state("");
  #added = 0;
  #queueAsked = 0;
  /** The account's playlists, once asked for; `more`: there are others after these. */
  playlists = $state.raw<{ list: Playlist[]; more: boolean; asked: number; at: number } | null>(null);
  /** The invite link of the host's Jam, pasted by them: shown as a QR code until taken off, as nothing tells when a Jam ends. */
  jam = $state<string | null>(jamUrl(kept<{ url: string }>(JAM_KEY, ["url"])?.url ?? ""));

  #clientId: string;
  #player: SdkPlayer | null = null;
  /** This page's id among the account's devices. */
  #device = "";
  #tokens: Tokens | null = null;
  #renewing: Promise<string | null> | null = null;
  #closed = false;
  #place: Place | null = null;
  #ticker: ReturnType<typeof setInterval> | undefined;

  /** The device followed even while paused: the one that played last or was chosen here. */
  #follow: string | null = null;
  #watcher: ReturnType<typeof setTimeout> | undefined;
  #looks = 0;
  #lookAgain = false;
  #busy = 0;
  #nextFor = "";
  #volumeTimer: ReturnType<typeof setTimeout> | undefined;
  #volumeSet = -Infinity;

  constructor(clientId: string) {
    this.#clientId = clientId;
  }

  /** The volume of the device that plays; null if it can't be set. */
  get volume(): number | null {
    return this.remote ? (this.remote.restricted ? null : this.remote.volume) : this.#volume;
  }
  /** It can be paused and played from here. */
  get canControl() {
    return !this.remote?.restricted;
  }
  /** Where songs chosen here play. */
  get #target() {
    return this.remote?.id || this.#device;
  }
  isHere = (id: string) => id === this.#device;
  isPlayingOn = (id: string) => this.track !== null && id === this.#target;

  get #redirectUri() {
    return location.origin + location.pathname;
  }

  /** On opening the page: back from Spotify, or reloaded while signed in. */
  async open() {
    keep(OLD_TOKENS_KEY, null);
    document.addEventListener("visibilitychange", this.#seen);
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
    const player = new Player({ name: DEVICE, getOAuthToken: (give) => void this.#token().then((t) => t && give(t)), volume: this.#volume });
    player.addListener("ready", ({ device_id }) => {
      this.#device = device_id;
      this.phase = "on";
      this.problem = null;
      this.#watch(0);
    });
    player.addListener("not_ready", () => (this.problem = "offline"));
    player.addListener("player_state_changed", (s) => {
      this.#show(s);
      if (this.problem === "playback" || (s && this.problem === "nothing")) this.problem = null;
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

  /** What this page's own player tells. */
  #show(s: SdkState | null) {
    const t = s?.track_window.current_track;
    if (!s || !t) {
      if (this.remote) return; // known already
      this.#clear();
      this.#lookSoon(); // it may have moved to another device
      return;
    }
    this.remote = null;
    this.#follow = null;
    clearTimeout(this.#watcher);
    this.#readVolume();
    this.#noteQueue([t, ...(s.track_window.next_tracks ?? [])].map((x) => x?.uri).join());
    const next = s.track_window.next_tracks?.[0];
    this.next = next && s.repeat_mode !== 2 ? song(next) : null;
    this.canSkip = !s.disallows?.skipping_next;
    this.#put({ ...song(t), uri: t.uri, cover: coverUrl(t.album?.images) }, s.position, s.duration, s.paused);
  }

  /** What Spotify's servers told of another device. */
  #showRemote(now: Playback) {
    // the slider was just moved: the servers may still tell the old volume
    const moved = this.remote?.id === now.device.id && performance.now() - this.#volumeSet < 3000;
    this.remote = moved ? { ...now.device, volume: this.remote!.volume } : now.device;
    this.#follow = now.device.id;
    if (this.problem === "nothing") this.problem = null;
    if (this.track?.uri !== now.song.uri) {
      this.next = null;
      this.#nextFor = "";
    }
    if (now.repeatsSong) this.next = null;
    this.#repeats = now.repeatsSong;
    this.canSkip = now.canSkip;
    this.#noteQueue(now.song.uri);
    this.#put(now.song, now.position, now.song.duration, !now.playing);
  }
  #repeats = false;

  #clear() {
    clearInterval(this.#ticker);
    this.track = this.next = this.queue = this.#place = this.remote = null;
    this.paused = true;
    this.canSkip = false;
    this.#nextFor = "";
    this.#noteQueue("");
  }

  #put(t: Song & { uri: string; cover: string | null }, position: number, duration: number, paused: boolean) {
    clearInterval(this.#ticker);
    // the same song keeps its object, so its cover isn't drawn anew at every update
    if (this.track?.uri !== t.uri) this.track = { uri: t.uri, name: t.name, artists: t.artists, cover: t.cover };
    this.paused = paused;
    this.duration = duration;
    this.#place = { position, duration, paused, at: performance.now() };
    this.played = position;
    if (paused) return;
    let ticks = 0;
    this.#ticker = setInterval(() => {
      if (this.#place) this.played = playedMs(this.#place, performance.now());
      if (this.remote) return this.#askNext(t.uri);
      const player = this.#player;
      if (++ticks % CHECK_TICKS || !player) return;
      // nothing to say (null) isn't news: the event tells when playing moves elsewhere
      void player.getCurrentState().then((now) => now && this.#player === player && !this.remote && this.#show(now)).catch(() => {});
    }, TICK_MS);
  }

  /** Another device's next song is only in the queue: asked for once, as the song ends. */
  #askNext(uri: string) {
    if (this.#repeats || this.#nextFor === uri || !nearEnd(this.played, this.duration)) return;
    this.#nextFor = uri;
    void this.loadQueue().then(() => this.remote && this.track?.uri === uri && (this.next = this.queue?.[0] ?? null)).catch(() => {});
  }

  #seen = () => {
    if (!document.hidden) this.#watch(0);
  };

  #watch(ms: number) {
    clearTimeout(this.#watcher);
    this.#watcher = setTimeout(() => void this.#look(), ms);
  }
  /** After a command: once it should have reached the servers, and once more in case it hadn't. */
  #lookSoon() {
    this.#lookAgain = true;
    this.#watch(COMMAND_MS);
  }

  /** Asks what plays elsewhere, unless something plays here. */
  async #look() {
    const here = () => this.track !== null && !this.remote;
    if (this.#closed || this.phase !== "on" || here() || document.hidden) return; // #show and #seen start it again
    const asked = ++this.#looks;
    let wait = WATCH_IDLE_MS;
    try {
      const res = await this.#api("GET", "me/player", { additional_types: "track,episode" });
      const now = res.status === 204 ? null : playbackIn(await res.json());
      if (this.#closed || this.phase !== "on" || asked !== this.#looks || here()) return;
      this.#busy = 0;
      // paused, it is shown only if it was playing: a phone paused yesterday doesn't take the place of starting here
      if (now && now.device.id !== this.#device && (now.playing || now.device.id === this.#follow)) {
        this.#showRemote(now);
        if (now.playing) wait = Math.min(WATCH_PLAYING_MS, Math.max(0, now.song.duration - now.position) + 1000);
      } else if (this.remote) this.#clear();
      if (this.#lookAgain) wait = Math.min(wait, 2000);
      this.#lookAgain = false;
    } catch (e) {
      if (asked !== this.#looks) return;
      if (e instanceof ApiError && e.status === 429) wait = Math.min(WATCH_IDLE_MS * 2 ** this.#busy++, WATCH_BUSY_MAX_MS);
    }
    this.#watch(wait);
  }

  /** The account's devices, this page first. */
  async devices(): Promise<Device[]> {
    const all = devicesIn(await (await this.#api("GET", "me/player/devices", {})).json());
    const here = all.find((d) => d.id === this.#device) ?? { id: this.#device, name: DEVICE, type: "Computer", volume: this.#volume, restricted: false };
    return [here, ...all.filter((d) => d !== here)];
  }

  /** Moves the playing to a device, going on if it was. */
  async playOn(id: string) {
    if (id === this.#device) void this.#player?.activateElement(); // first, and not awaited: the tap must still count
    this.problem = null;
    await this.#api("PUT", "me/player", {}, { device_ids: [id], ...(this.track && !this.paused ? { play: true } : {}) });
    this.#follow = id;
    this.#lookSoon();
  }

  /** A command to the other device; what came of it is then asked. */
  #command(request: Promise<unknown>) {
    this.problem = null;
    void request.catch(() => (this.problem = "playback")).then(() => this.#lookSoon());
  }

  #upcoming = "";
  #noteQueue(upcoming: string) {
    this.#upcoming = upcoming;
    this.queueKey = `${this.#added} ${upcoming}`;
  }

  async loadQueue() {
    const asked = ++this.#queueAsked;
    const queue = queueIn(await (await this.#api("GET", "me/player/queue", {})).json());
    if (asked === this.#queueAsked && this.track) this.queue = queue; // a later request or a stop beat this one
  }

  toggle() {
    if (this.remote) {
      const { id } = this.remote;
      const pause = !this.paused;
      if (this.track) this.#put(this.track, this.played, this.duration, pause); // at once; the servers' word follows
      return this.#command(this.#api("PUT", pause ? "me/player/pause" : "me/player/play", { device_id: id }));
    }
    const player = this.#player;
    if (!player) return;
    void player.activateElement();
    void (this.paused ? player.resume() : player.pause()).catch(() => (this.problem = "playback"));
  }

  /** To the next song; the player then tells what plays. */
  skip() {
    if (this.remote) return this.#command(this.#api("POST", "me/player/next", { device_id: this.remote.id }));
    const player = this.#player;
    if (!player) return;
    void player.activateElement();
    void player.nextTrack().catch(() => (this.problem = "playback"));
  }

  async #api(...request: Parameters<typeof callApi> extends [string, ...infer R] ? R : never): Promise<Response> {
    const token = await this.#token();
    if (!token) throw new Error("spotify: signed out");
    return callApi(token, ...request);
  }

  async search(text: string): Promise<Found[]> {
    return foundSongs(await (await this.#api("GET", "search", { q: text, type: "track", limit: "10" })).json());
  }

  /** The playlists for the popup: kept for a while, as Spotify counts every request. `more` adds the next ones. */
  async loadPlaylists(more = false) {
    const had = this.playlists && performance.now() - this.playlists.at < PLAYLISTS_MS ? this.playlists : null;
    if (had && !more) return;
    const tokens = this.#tokens;
    const offset = had?.asked ?? 0;
    const got = playlistsIn(await (await this.#api("GET", "me/playlists", { limit: String(PLAYLISTS_PAGE), offset: String(offset) })).json());
    if (!tokens || !this.#tokens) return; // disconnected meanwhile
    const known = new Set(had?.list.map((p) => p.uri));
    this.playlists = { list: [...(had?.list ?? []), ...got.list.filter((p) => !known.has(p.uri))], more: got.more, asked: offset + PLAYLISTS_PAGE, at: had?.at ?? performance.now() };
  }

  /** From its start, or as the account's shuffle has it. */
  async playPlaylist(uri: string) {
    if (!this.remote) void this.#player?.activateElement(); // first, and not awaited: the tap must still count
    await this.#api("PUT", "me/player/play", { device_id: this.#target }, { context_uri: uri });
    this.#lookSoon();
  }

  async enqueue(uri: string) {
    await this.#api("POST", "me/player/queue", { uri, device_id: this.#target });
    this.#added++;
    this.queueKey = `${this.#added} ${this.#upcoming}`;
  }

  /**
   * Plays the song now. Starting it outright ends the playlist that plays, so while something does,
   * it goes to the queue and the player skips to it. Songs queued before it would come first: then,
   * and with nothing playing, it is started outright.
   */
  async playNow(wanted: Found) {
    const player = this.#player;
    const remote = this.remote;
    if (!player) return;
    if (!remote) void player.activateElement(); // first, and not awaited: the tap must still count
    const device_id = this.#target;
    if (this.track) {
      const comes = async (): Promise<(Song & { uri: string }) | undefined> => {
        if (remote) return queueIn(await (await this.#api("GET", "me/player/queue", {})).json())[0];
        const t = (await player.getCurrentState())?.track_window.next_tracks?.[0];
        return t && { ...song(t), uri: t.uri };
      };
      const isNext = async () => {
        const t = await comes();
        // Spotify may play the same song by another uri
        return !!t && (t.uri === wanted.uri || (t.name === wanted.name && t.artists === wanted.artists));
      };
      if (!(await isNext())) await this.enqueue(wanted.uri);
      // another device's queue is asked from the servers, so fewer times
      const wait = remote ? COMMAND_MS : 200;
      for (const end = performance.now() + QUEUED_MS; performance.now() < end; await new Promise((r) => setTimeout(r, wait))) {
        if (!(await isNext())) continue;
        if (!remote) return player.nextTrack();
        await this.#api("POST", "me/player/next", { device_id });
        return this.#lookSoon();
      }
    }
    await this.#api("PUT", "me/player/play", { device_id }, { uris: [wanted.uri] });
    this.#lookSoon();
  }

  /** Goes on here with what the account played last, on whichever device. */
  continueHere() {
    void this.#player?.activateElement();
    this.problem = null;
    void this.#api("PUT", "me/player", {}, { device_ids: [this.#device], play: true }).catch(() => (this.problem = "nothing"));
  }

  setVolume(volume: number) {
    if (this.remote) {
      this.remote = { ...this.remote, volume };
      this.#volumeSet = performance.now();
      const { id } = this.remote;
      // one request once the slider rests, not one for every step
      clearTimeout(this.#volumeTimer);
      this.#volumeTimer = setTimeout(() => void this.#api("PUT", "me/player/volume", { volume_percent: String(Math.round(volume * 100)), device_id: id }).catch(() => (this.problem = "playback")), 300);
      return;
    }
    this.#volume = volume;
    keep(VOLUME_KEY, { volume });
    void this.#player?.setVolume(volume).catch(() => {});
  }

  /** It is changed in the Spotify app too, which no event tells. */
  #readVolume() {
    const player = this.#player;
    const shown = this.#volume;
    void player
      ?.getVolume()
      .then((v) => {
        // an answer from before the slider moved is old
        if (typeof v !== "number" || this.#player !== player || this.#volume !== shown || v === shown) return;
        this.#volume = v;
        keep(VOLUME_KEY, { volume: v });
      })
      .catch(() => {});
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
    document.removeEventListener("visibilitychange", this.#seen);
    clearInterval(this.#ticker);
    clearTimeout(this.#watcher);
    this.#player?.disconnect();
    this.#player = null;
  }

  #end(problem: Problem | null) {
    this.#player?.disconnect();
    this.#player = null;
    this.#keepTokens(null);
    this.playlists = null; // the next to connect may be someone else
    clearTimeout(this.#watcher);
    this.#follow = null;
    this.#clear();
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
