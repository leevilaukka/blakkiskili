// Starts the website's HTTP server: the API's routes (app.ts), and the built app for the rest.
//
// The port is not published by docker-compose; only the Cloudflare Tunnel container reaches it
// over the internal network. That is why CF-Connecting-IP is trusted for rate limiting: nothing
// else can talk to this port. Never publish it.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { docsByLocale } from "../bot/context.ts";
import { describeError } from "../lib/redact.ts";
import { sharePost } from "./sharepost.ts";
import { SourceMaps } from "./sourcemaps.ts";
import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import { createWebApp, type WebApp, type WebAppOptions } from "./app.ts";
import { MUSIC_PATH } from "../../shared/music.ts";
import { StaticSite, withSecurityHeaders } from "./static.ts";

export interface WebServerOptions {
  config: Config;
  services: Services;
  botUsername: WebAppOptions["botUsername"];
  botMiniApp?: WebAppOptions["botMiniApp"];
  prepareMessage?: WebAppOptions["prepareMessage"];
  uploadPhoto?: WebAppOptions["uploadPhoto"];
  telegramMenu?: WebAppOptions["telegramMenu"];
  /** Telegram messages to the admins (see WebAppOptions.notifyAdmins). */
  notifyAdmins?: (html: string) => Promise<void>;
  /** See WebAppOptions.errors. */
  errors?: WebAppOptions["errors"];
  /** See WebAppOptions.traffic. */
  traffic?: WebAppOptions["traffic"];
  /** See WebAppOptions.load. */
  load?: WebAppOptions["load"];
  /** See WebAppOptions.loadHistory. */
  loadHistory?: WebAppOptions["loadHistory"];
  /** Telegram messages to one account (see WebAppOptions.messageAccount). */
  messageAccount?: WebAppOptions["messageAccount"];
  /** Discord server icons (see WebAppOptions.guildIcons). */
  guildIcons?: WebAppOptions["guildIcons"];
  /** Discord server membership (see WebAppOptions.discordMember). */
  discordMember?: WebAppOptions["discordMember"];
  /** Web Push's VAPID public key (Config.web.push); undefined when Web Push is off. */
  pushPublicKey?: string;
  /** The Discord bot, when configured (see WebAppOptions.discordBot). */
  discordBot?: WebAppOptions["discordBot"];
  /** Its Activity (see WebAppOptions.discordActivity). */
  discordActivity?: WebAppOptions["discordActivity"];
  /** Tests shorten these; production uses the defaults. */
  idleTimeout?: number;
  live?: WebAppOptions["live"];
}

/** Serves `app`, and `site` for everything outside /api. Tests use it directly with port 0. */
export function serveWebApp(app: WebApp, { port, idleTimeout, site }: { port: number; idleTimeout?: number; site?: StaticSite }) {
  return Bun.serve({
    port,
    ...(idleTimeout === undefined ? {} : { idleTimeout }),
    // Bodies are tiny JSON, which readJsonBody holds to 4 KiB; only a data import (the old bot's
    // CSV files, as large as Telegram's import limit) is bigger, and it has its own limit. Both
    // stop reading at their limit (src/lib/readbody.ts).
    maxRequestBodySize: 10 * 1024 * 1024,
    routes: {
      "/healthz": new Response("ok"),
      ...app.routes,
    },
    fetch(req, server) {
      // the share target, when no service worker took it (src/server/sharepost.ts)
      if (req.method === "POST" && new URL(req.url).pathname === "/share") return sharePost(req);
      if (req.method !== "GET" && req.method !== "HEAD") return withSecurityHeaders(new Response("Method not allowed", { status: 405 }));
      if (!site) return withSecurityHeaders(new Response("Not found", { status: 404 }));
      const url = new URL(req.url);
      return site.serve(url.pathname, url.search, url.pathname === MUSIC_PATH ? app.spotify(req) : null, app.previews(req, server, url.pathname));
    },
    error(e) {
      // Handlers' errors are caught and reported in app.ts; this is the rest (static files).
      console.error("Web request failed:", describeError(e));
      return withSecurityHeaders(new Response(JSON.stringify({ error: "server_error" }), { status: 500, headers: { "content-type": "application/json" } }));
    },
  });
}

/** The background of link preview cards, from the built site (web/static/og-background.jpg). */
function readOgBackground(distDir: string): Uint8Array | undefined {
  try {
    return new Uint8Array(readFileSync(join(distDir, "og-background.jpg")));
  } catch {
    return undefined;
  }
}

export function startWebServer({ config, services, botUsername, botMiniApp, prepareMessage, uploadPhoto, telegramMenu, notifyAdmins, errors, traffic, load, loadHistory, messageAccount, pushPublicKey, discordBot, discordActivity, guildIcons, discordMember, idleTimeout, live }: WebServerOptions) {
  const app = createWebApp({
    services,
    botToken: config.botToken,
    botUsername,
    botMiniApp,
    prepareMessage,
    uploadPhoto,
    telegramMenu,
    origin: config.web.origin,
    adminIds: config.adminIds,
    adminDiscordIds: config.adminDiscordIds,
    discordBot,
    discordUserInstall: config.discord?.userInstall,
    discordActivity,
    guildIcons,
    discordMember,
    notifyAdmins,
    errors,
    traffic,
    load,
    loadHistory,
    sourceMaps: new SourceMaps(config.web.distDir),
    messageAccount,
    docs: docsByLocale(config),
    contact: { email: config.maintainerEmail ?? null, telegram: config.maintainerTelegram ?? null },
    auth: config.auth,
    ogBackground: readOgBackground(config.web.distDir),
    indexable: !config.web.appLabel,
    pushPublicKey,
    castAppId: config.web.castAppId,
    spotify: config.web.spotify,
    version: config.version,
    live,
  });
  const site = new StaticSite(config.web.distDir, app.meta, config.discord?.activity ? { applicationId: config.discord.applicationId } : undefined, !!config.web.castAppId, config.web.appLabel, app.config);
  if (!site.available) console.warn(`Web: no build in ${config.web.distDir}; only the API works (bun run web:build).`);
  const server = serveWebApp(app, { port: config.web.port, idleTimeout, site });
  console.log(`Web: listening on :${server.port} (${config.web.origin})`);
  return Object.assign(server, {
    /** Live streams now, and those given up on since last asked: for the log. */
    streams: () => ({ open: app.viewers(), stalled: app.takeStalled() }),
    /** The same since the start, changing nothing: for ops/metrics.ts. */
    streamTotals: () => ({ open: app.viewers(), stalledTotal: app.stalledTotal() }),
    async shutdown() {
      app.close();
      await server.stop(true); // true: also closes the open event streams
    },
  });
}
