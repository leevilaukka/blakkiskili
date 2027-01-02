export interface Config {
  botToken: string;
  appSecret: string;
  dbPath: string;
  adminIds: number[];
  /** Discord user ids in ADMIN_IDS, written there as discord:<id> (snowflakes don't fit a number). */
  adminDiscordIds?: string[];
  /**
   * The Discord bot (src/discord/): on when DISCORD_BOT_TOKEN and DISCORD_PUBLIC_KEY are set. Uses
   * the same Discord application as the website's Discord sign-in (auth.discord), and the website's
   * server for its interactions endpoint, so it needs both.
   */
  discord?: DiscordBotConfig;
  mode: "polling" | "webhook";
  webhookUrl?: string;
  webhookSecret?: string;
  port: number;
  maintainer?: string; // name shown in /about and help, and as the controller in the privacy text; required in production
  maintainerTelegram?: string; // Telegram username without "@", shown next to the name
  maintainerEmail?: string; // contact for privacy matters, named in the privacy text
  sourceUrl?: string; // link to this bot's source code, shown in /about
  /** The commit this build is of (GIT_COMMIT, set by the image build), shown in /about, help and the site. */
  version?: BuildVersion;
  inactivity: { deleteAfterDays: number; warnDaysBefore: number }; // deleteAfterDays 0 = keep forever
  backup: { dir?: string; everyMinutes: number }; // no dir = snapshots disabled
  productsUrl?: string; // Alkometriikka data.minimal.json; undefined = product search disabled
  accountLinking: boolean; // show "Yhdistetyt palvelut" and /yhdista (useful once another platform has a bot)
  /** GROUP_EVENTS: web groups can have an event (its countdown, calendar file and recap). Off, those set earlier stay stored but show nowhere. */
  groupEvents?: boolean;
  barcodesUrl?: string; // Alkometriikka API Worker for barcode lookups; undefined = only barcodes in the catalogue
  barcodesToken?: string; // the Worker's LOOKUP_TOKEN, without which it refuses servers
  /** METRICS_PORT: serves the bot's own numbers to Prometheus (ops/metrics.ts); undefined = off. */
  metricsPort?: number;
  web: {
    enabled: boolean; // serve the website (WEB_ENABLED)
    origin: string; // public origin, e.g. "https://kili.example.com": CSRF check and login link base
    port: number;
    distDir: string; // the built SvelteKit app (web/build)
    /**
     * Web Push (VAPID), so inactive accounts with only website logins can be warned before
     * deletion. Both keys are required to turn it on; see scripts/vapid.ts.
     */
    push?: { publicKey: string; privateKey: string };
    /** CAST_APP_ID: the Google Cast receiver registered as <origin>/cast; casting is off without. */
    castAppId?: string;
    /**
     * SPOTIFY_CLIENT_ID and SPOTIFY_TESTERS: a private test of a Spotify player on the event screen
     * (/screen/music), there only for the accounts with one of these logins.
     */
    spotify?: SpotifyTest;
    /**
     * WEB_APP_LABEL: added to the installed app's name ("Kili DEV"), so a development server's app
     * can be told from production's on the home screen and in app lists. "DEV" unless
     * NODE_ENV=production; set it empty to leave the name alone.
     */
    appLabel?: string;
  };
  /**
   * Website sign-in methods besides Telegram, each on only when configured (see .env.example).
   * Turning one off later leaves its logins on their accounts; they just can't be used until it's back.
   */
  auth: {
    discord?: OAuthClient; // DISCORD_CLIENT_ID + DISCORD_CLIENT_SECRET
    google?: OAuthClient; // GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET
    microsoft?: OAuthClient; // MICROSOFT_CLIENT_ID + MICROSOFT_CLIENT_SECRET
    github?: OAuthClient; // GITHUB_CLIENT_ID + GITHUB_CLIENT_SECRET
    passkeys: boolean; // PASSKEYS
    /**
     * LOCAL_ACCOUNTS: the website can be used without an account, data kept only in the browser
     * (web/src/lib/local/). Opens catalogue search to signed-out visitors (rate limited per address).
     */
    local: boolean;
  };
}

export interface DiscordBotConfig {
  /** The application's id (DISCORD_CLIENT_ID). */
  applicationId: string;
  /** The application's OAuth secret (DISCORD_CLIENT_SECRET), for the Activity's sign-in. */
  clientSecret: string;
  botToken: string;
  /** Hex Ed25519 key that signs interactions (developer portal → General Information). */
  publicKey: string;
  /**
   * DISCORD_ACTIVITY: the Activity (the linked group's screen in a voice channel) is on. Turn on
   * only after enabling Activities in the developer portal: the bot then registers the Activity's
   * Entry Point command with the others, which Discord refuses for an application without them,
   * and once they are on Discord refuses a command list without it.
   */
  activity: boolean;
  /**
   * DISCORD_USER_INSTALL: the commands that don't need the server's group can also be installed to
   * a person's own Discord account and used on any server and in group DMs (answers there only for
   * them). Turn on only after enabling User Install in the developer portal (Installation):
   * Discord refuses commands for an install type the application doesn't have.
   */
  userInstall: boolean;
}

export interface SpotifyTest {
  /** The Spotify app's client id. Public by nature (PKCE): there is no secret. */
  clientId: string;
  testers: { telegram: number[]; discord: string[] };
}

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

const isOn = (name: string) => ["1", "true", "yes"].includes((process.env[name] ?? "").trim().toLowerCase());

/**
 * An OAuth client from its two variables: both set, or neither. One without the other is a typo
 * or a half-finished setup, so the bot refuses to start instead of quietly hiding the button.
 */
function oauthClient(prefix: string): OAuthClient | undefined {
  const clientId = (process.env[`${prefix}_CLIENT_ID`] ?? "").trim();
  const clientSecret = (process.env[`${prefix}_CLIENT_SECRET`] ?? "").trim();
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret) {
    throw new Error(`${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET must be set together (or neither)`);
  }
  return { clientId, clientSecret };
}

/** The VAPID key pair (see scripts/vapid.ts): both set, or neither. */
function vapidKeys(): Config["web"]["push"] {
  const publicKey = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  if (!publicKey && !privateKey) return undefined;
  if (!publicKey || !privateKey) throw new Error("VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together (or neither)");
  return { publicKey, privateKey };
}

function castAppId(): string | undefined {
  const id = (process.env.CAST_APP_ID ?? "").trim().toUpperCase();
  if (!id) return undefined;
  if (!/^[0-9A-F]{8}$/.test(id)) throw new Error("CAST_APP_ID must be the Cast console's application id (8 characters, 0-9 and A-F)");
  return id;
}

/** The Spotify test: both of its variables, or neither. */
function spotifyTest(): SpotifyTest | undefined {
  const clientId = (process.env.SPOTIFY_CLIENT_ID ?? "").trim().toLowerCase();
  const raw = (process.env.SPOTIFY_TESTERS ?? "").trim();
  if (!clientId && !raw) return undefined;
  if (!clientId || !raw) throw new Error("SPOTIFY_CLIENT_ID and SPOTIFY_TESTERS must be set together (or neither)");
  if (!/^[0-9a-f]{32}$/.test(clientId)) throw new Error("SPOTIFY_CLIENT_ID must be the Spotify app's client id (32 characters, 0-9 and a-f)");
  const testers = parseAdminIds(raw);
  // an entry that isn't an id is a typo: say so rather than leave someone out
  if (testers.telegram.length + testers.discord.length !== raw.split(",").filter((s) => s.trim()).length) {
    throw new Error("SPOTIFY_TESTERS must be Telegram user ids and discord:<id> entries, separated by commas");
  }
  return { clientId, testers };
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name} (see .env.example)`);
  return v;
}

/** "@handle" or "handle" → "handle"; validated against Telegram's username rules. */
function telegramHandle(raw: string | undefined): string | undefined {
  const handle = raw?.trim().replace(/^@/, "");
  if (!handle) return undefined;
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(handle)) {
    throw new Error("MAINTAINER_TELEGRAM must be a Telegram username (5–32 letters, digits or _)");
  }
  return handle;
}

/** A plain address (no name, no "mailto:"): it is shown as text in the privacy text. */
function email(raw: string | undefined): string | undefined {
  const address = raw?.trim();
  if (!address) return undefined;
  if (address.length > 254 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(address)) {
    throw new Error("MAINTAINER_EMAIL must be a plain email address, e.g. tietosuoja@example.com");
  }
  return address;
}

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

/** The Discord bot's settings: both of its variables, or neither. */
function discordBot(auth: Config["auth"], webEnabled: boolean): DiscordBotConfig | undefined {
  const botToken = (process.env.DISCORD_BOT_TOKEN ?? "").trim();
  const publicKey = (process.env.DISCORD_PUBLIC_KEY ?? "").trim().toLowerCase();
  if (!botToken && !publicKey) {
    if (isOn("DISCORD_ACTIVITY")) throw new Error("DISCORD_ACTIVITY needs the Discord bot (DISCORD_BOT_TOKEN and DISCORD_PUBLIC_KEY)");
    if (isOn("DISCORD_USER_INSTALL")) throw new Error("DISCORD_USER_INSTALL needs the Discord bot (DISCORD_BOT_TOKEN and DISCORD_PUBLIC_KEY)");
    return undefined;
  }
  if (!botToken || !publicKey) throw new Error("DISCORD_BOT_TOKEN and DISCORD_PUBLIC_KEY must be set together (or neither)");
  if (!/^[0-9a-f]{64}$/.test(publicKey)) throw new Error("DISCORD_PUBLIC_KEY must be the application's public key (64 hex characters)");
  if (!auth.discord) throw new Error("The Discord bot needs DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET (the same application)");
  if (!/^\d{1,20}$/.test(auth.discord.clientId)) throw new Error("DISCORD_CLIENT_ID must be the application's id");
  if (!webEnabled) throw new Error("The Discord bot needs the website (WEB_ENABLED): Discord sends interactions to WEB_ORIGIN/api/discord/interactions");
  return { applicationId: auth.discord.clientId, clientSecret: auth.discord.clientSecret, botToken, publicKey, activity: isOn("DISCORD_ACTIVITY"), userInstall: isOn("DISCORD_USER_INSTALL") };
}

/** "1, discord:2" → Telegram ids and Discord ids. */
export function parseAdminIds(raw: string): { telegram: number[]; discord: string[] } {
  const telegram: number[] = [];
  const discord: string[] = [];
  for (const entry of raw.split(",").map((s) => s.trim()).filter(Boolean)) {
    const d = /^discord:(\d{1,20})$/i.exec(entry);
    if (d) discord.push(d[1]!);
    else if (Number.isSafeInteger(Number(entry)) && Number(entry) > 0) telegram.push(Number(entry));
  }
  return { telegram, discord };
}

/**
 * MAINTAINER names the controller in the privacy text, which the law requires: in production
 * (NODE_ENV=production, set by the Docker image) the bot won't start without it.
 */
export interface BuildVersion {
  commit: string; // full hash
  date?: string; // the commit's day in Finland, YYYY-MM-DD
  url?: string; // the commit's page, when the repository is known
}

/**
 * The build's commit (GIT_COMMIT), its day (GIT_COMMIT_DATE) and, with GIT_REPO_URL (or a GitHub
 * SOURCE_URL), a link to it. All are baked into the image by its build (Dockerfile, .github/workflows/image.yml).
 */
export function buildVersion(env: Record<string, string | undefined>): BuildVersion | undefined {
  const commit = env.GIT_COMMIT?.trim().toLowerCase();
  if (!commit || !/^[0-9a-f]{7,40}$/.test(commit)) return undefined;
  const github = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/;
  const repo = [env.GIT_REPO_URL, env.SOURCE_URL]
    .map((u) => u?.trim().replace(/\/+$/, "").replace(/\.git$/, ""))
    .find((u) => u && github.test(u));
  const date = env.GIT_COMMIT_DATE?.trim();
  const dated = date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date));
  return { commit, ...(dated ? { date } : {}), ...(repo ? { url: `${repo}/commit/${commit}` } : {}) };
}

function maintainer(): string | undefined {
  const name = (process.env.MAINTAINER ?? "").trim();
  if (!name && process.env.NODE_ENV === "production") {
    throw new Error("MAINTAINER must be set in production: the privacy text names the controller (the person running Bläkkiskili)");
  }
  return name || undefined;
}

/** Every secret in the configuration, for masking them in the log and in admin messages (redact.ts). A new one goes here too. */
export function configSecrets(config: Config): string[] {
  const { auth } = config;
  return [
    config.botToken,
    config.appSecret,
    config.webhookSecret,
    config.discord?.botToken,
    auth.discord?.clientSecret,
    auth.google?.clientSecret,
    auth.microsoft?.clientSecret,
    auth.github?.clientSecret,
    config.web.push?.privateKey,
    config.barcodesToken,
  ].filter((s): s is string => !!s);
}

export function loadConfig(): Config {
  const mode = (process.env.BOT_MODE ?? "polling") as Config["mode"];
  if (mode !== "polling" && mode !== "webhook") throw new Error("BOT_MODE must be polling or webhook");
  const config: Config = {
    botToken: required("BOT_TOKEN"),
    appSecret: required("APP_SECRET"),
    dbPath: process.env.DB_PATH ?? "./data/kili.sqlite",
    adminIds: parseAdminIds(process.env.ADMIN_IDS ?? "").telegram,
    adminDiscordIds: parseAdminIds(process.env.ADMIN_IDS ?? "").discord,
    mode,
    webhookUrl: process.env.WEBHOOK_URL || undefined,
    webhookSecret: process.env.WEBHOOK_SECRET || undefined,
    port: Number(process.env.PORT ?? 8080),
    maintainer: maintainer(),
    maintainerTelegram: telegramHandle(process.env.MAINTAINER_TELEGRAM),
    maintainerEmail: email(process.env.MAINTAINER_EMAIL),
    sourceUrl: process.env.SOURCE_URL || undefined,
    version: buildVersion(process.env),
    inactivity: {
      deleteAfterDays: intEnv("INACTIVE_DELETE_DAYS", 730),
      warnDaysBefore: intEnv("INACTIVE_WARN_DAYS", 30),
    },
    // Unset → the public Alkometriikka catalogue; set to an empty value to disable search.
    productsUrl:
      process.env.ALKOMETRIIKKA_URL === undefined
        ? "https://alkometriikka.fi/data.minimal.json"
        : process.env.ALKOMETRIIKKA_URL || undefined,
    accountLinking: isOn("ACCOUNT_LINKING"),
    groupEvents: isOn("GROUP_EVENTS"),
    barcodesUrl: process.env.ALKOMETRIIKKA_API_URL || undefined,
    barcodesToken: (process.env.ALKOMETRIIKKA_API_TOKEN ?? "").trim() || undefined,
    backup: {
      dir: process.env.BACKUP_DIR || undefined,
      everyMinutes: Math.max(1, intEnv("BACKUP_EVERY_MINUTES", 60)),
    },
    metricsPort: intEnv("METRICS_PORT", 0) || undefined,
    web: {
      enabled: isOn("WEB_ENABLED"),
      origin: (process.env.WEB_ORIGIN ?? "").trim().replace(/\/+$/, ""),
      port: intEnv("WEB_PORT", 8081),
      distDir: process.env.WEB_DIST || "./web/build",
      push: vapidKeys(),
      castAppId: castAppId(),
      spotify: spotifyTest(),
      appLabel: (process.env.WEB_APP_LABEL ?? (process.env.NODE_ENV === "production" ? "" : "DEV")).trim() || undefined,
    },
    auth: {
      discord: oauthClient("DISCORD"),
      google: oauthClient("GOOGLE"),
      microsoft: oauthClient("MICROSOFT"),
      github: oauthClient("GITHUB"),
      passkeys: isOn("PASSKEYS"),
      local: isOn("LOCAL_ACCOUNTS"),
    },
  };
  config.discord = discordBot(config.auth, config.web.enabled);
  // On the website's port they would be public.
  if (config.metricsPort && ((config.web.enabled && config.metricsPort === config.web.port) || (config.mode === "webhook" && config.metricsPort === config.port))) {
    throw new Error("METRICS_PORT must be a port of its own, not WEB_PORT or PORT");
  }
  if (config.web.enabled) {
    let url: URL;
    try {
      url = new URL(config.web.origin);
    } catch {
      throw new Error("WEB_ORIGIN must be the site's origin, e.g. https://kili.example.com");
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.origin !== config.web.origin || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
      throw new Error("WEB_ORIGIN must be an https origin without a path (http only for localhost)");
    }
  }
  const { deleteAfterDays, warnDaysBefore } = config.inactivity;
  if (deleteAfterDays > 0 && (warnDaysBefore < 1 || warnDaysBefore >= deleteAfterDays)) {
    throw new Error("INACTIVE_WARN_DAYS must be at least 1 and less than INACTIVE_DELETE_DAYS");
  }
  if (mode === "webhook" && (!config.webhookUrl || !config.webhookSecret)) {
    throw new Error("Webhook mode needs WEBHOOK_URL and WEBHOOK_SECRET");
  }
  return config;
}
