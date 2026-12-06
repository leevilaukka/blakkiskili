export interface Config {
  botToken: string;
  appSecret: string;
  dbPath: string;
  adminIds: number[];
  mode: "polling" | "webhook";
  webhookUrl?: string;
  webhookSecret?: string;
  port: number;
  maintainer?: string; // name shown in /about and help, e.g. "leevilaukka"
  maintainerTelegram?: string; // Telegram username without "@", shown next to the name
  sourceUrl?: string; // link to this bot's source code, shown in /about
  inactivity: { deleteAfterDays: number; warnDaysBefore: number }; // deleteAfterDays 0 = keep forever
  backup: { dir?: string; everyMinutes: number }; // no dir = snapshots disabled
  productsUrl?: string; // Alkometriikka data.minimal.json; undefined = product search disabled
  accountLinking: boolean; // show "Yhdistetyt palvelut" and /yhdista (useful once another platform has a bot)
  barcodesUrl?: string; // Alkometriikka API Worker for barcode lookups; undefined = only barcodes in the catalogue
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
  };
  /**
   * Website sign-in methods besides Telegram, each on only when configured (see .env.example).
   * Turning one off later leaves its logins on their accounts; they just can't be used until it's back.
   */
  auth: {
    discord?: OAuthClient; // DISCORD_CLIENT_ID + DISCORD_CLIENT_SECRET
    google?: OAuthClient; // GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET
    microsoft?: OAuthClient; // MICROSOFT_CLIENT_ID + MICROSOFT_CLIENT_SECRET
    passkeys: boolean; // PASSKEYS
    /**
     * LOCAL_ACCOUNTS: the website can be used without an account, data kept only in the browser
     * (web/src/lib/local/). Opens catalogue search to signed-out visitors (rate limited per address).
     */
    local: boolean;
  };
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

function intEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

export function loadConfig(): Config {
  const mode = (process.env.BOT_MODE ?? "polling") as Config["mode"];
  if (mode !== "polling" && mode !== "webhook") throw new Error("BOT_MODE must be polling or webhook");
  const config: Config = {
    botToken: required("BOT_TOKEN"),
    appSecret: required("APP_SECRET"),
    dbPath: process.env.DB_PATH ?? "./data/kili.sqlite",
    adminIds: (process.env.ADMIN_IDS ?? "")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isSafeInteger(n) && n > 0),
    mode,
    webhookUrl: process.env.WEBHOOK_URL || undefined,
    webhookSecret: process.env.WEBHOOK_SECRET || undefined,
    port: Number(process.env.PORT ?? 8080),
    maintainer: process.env.MAINTAINER || undefined,
    maintainerTelegram: telegramHandle(process.env.MAINTAINER_TELEGRAM),
    sourceUrl: process.env.SOURCE_URL || undefined,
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
    barcodesUrl: process.env.ALKOMETRIIKKA_API_URL || undefined,
    backup: {
      dir: process.env.BACKUP_DIR || undefined,
      everyMinutes: Math.max(1, intEnv("BACKUP_EVERY_MINUTES", 60)),
    },
    web: {
      enabled: isOn("WEB_ENABLED"),
      origin: (process.env.WEB_ORIGIN ?? "").trim().replace(/\/+$/, ""),
      port: intEnv("WEB_PORT", 8081),
      distDir: process.env.WEB_DIST || "./web/build",
      push: vapidKeys(),
    },
    auth: {
      discord: oauthClient("DISCORD"),
      google: oauthClient("GOOGLE"),
      microsoft: oauthClient("MICROSOFT"),
      passkeys: isOn("PASSKEYS"),
      local: isOn("LOCAL_ACCOUNTS"),
    },
  };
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
