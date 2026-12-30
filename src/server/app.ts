// The website's JSON API, as routes for Bun.serve (see server.ts).
//
// The routes are in api/, one module per area, each a table of path → method → handler. A handler
// is wrapped in the guards it needs (api/guards.ts, which also describes the security model):
//
//   "/api/drinks/undo": { POST: user((c) => …) }
//
// One anyone may call says so with `open`; a route with neither doesn't pass the type check.

import type { BunRequest, Server } from "bun";
import { RateLimiter } from "../bot/ratelimit.ts";
import { MAX_WEB_GROUP_MEMBERS } from "../services/groups.ts";
import type { WebSession } from "../services/websessions.ts";
import { accountRoutes } from "./api/account.ts";
import { downloadRoutes } from "./api/downloads.ts";
import { Downloads } from "./downloads.ts";
import { adminRoutes } from "./api/admin.ts";
import { appRoutes } from "./api/app.ts";
import { apiTokenRoutes } from "./api/apitokens.ts";
import { v1Routes } from "./api/v1.ts";
import { announcementRoutes } from "./api/announcements.ts";
import { authRoutes, siteConfig } from "./api/auth.ts";
import { barcodeRoutes } from "./api/barcodes.ts";
import { calibrationRoutes } from "./api/calibration.ts";
import { clientIp, Ctx, type Api, type Route, type Routes, type WebAppOptions } from "./api/context.ts";
import { discordRoutes } from "./api/discord.ts";
import { docsRoutes } from "./api/docs.ts";
import { drinkRoutes } from "./api/drinks.ts";
import { favoriteRoutes } from "./api/favorites.ts";
import { feedbackRoutes } from "./api/feedback.ts";
import { mixRoutes } from "./api/mixes.ts";
import { hangoverRoutes } from "./api/hangovers.ts";
import { yearRoutes } from "./api/year.ts";
import { groupRoutes } from "./api/groups.ts";
import { sameOrigin } from "./api/guards.ts";
import { createLive } from "./api/live.ts";
import { createOg } from "./api/og.ts";
import { confirmRoutes } from "./api/confirm.ts";
import { loginRoutes } from "./api/logins.ts";
import { passkeyRoutes } from "./api/passkeys.ts";
import { FlowStore } from "./authflows.ts";
import { UsedLogins } from "./usedlogins.ts";
import { OidcClient, type OidcPlatform } from "./oidc.ts";
import { DiscordClient } from "./discord.ts";
import { GitHubClient } from "./github.ts";
import type { OAuthPlatform } from "./api/context.ts";
import type { LoginProvider } from "../../shared/api.ts";
import { HOUR_MS, MINUTE_MS } from "../lib/units.ts";
import { describeError } from "../lib/redact.ts";
import { RenderBusyError } from "../lib/render.ts";
import { errorRoutes } from "./api/errors.ts";
import { meRoutes } from "./api/me.ts";
import { productRoutes } from "./api/products.ts";
import { pushRoutes } from "./api/push.ts";
import { screenRoutes } from "./api/screens.ts";
import { createViews } from "./api/views.ts";
import { cookieJar, fail } from "./http.ts";
import { GroupAdmins } from "./groupadmins.ts";
import { GroupJoin } from "./groupjoin.ts";
import { GroupPhotos, GroupPictures, ProductPhotos } from "./photos.ts";
import { withSecurityHeaders } from "./static.ts";

export type { WebAppOptions } from "./api/context.ts";

/** On every answer of the API, for whoever looks at the headers. */
const goat = (res: Response): Response => {
  res.headers.set("x-goat", "baa");
  return res;
};
/** Left out of the numbers it shows, unless it fails. */
const WATCHING = "GET /api/admin/load/now";
/** The API for people's own scripts, whose use is counted (Stats.recordApiRequest). */
const V1 = "/api/v1/";

const MODULES = [authRoutes, confirmRoutes, loginRoutes, passkeyRoutes, meRoutes, accountRoutes, apiTokenRoutes, v1Routes, announcementRoutes, docsRoutes, favoriteRoutes, feedbackRoutes, mixRoutes, hangoverRoutes, drinkRoutes, yearRoutes, productRoutes, barcodeRoutes, groupRoutes, screenRoutes, pushRoutes, appRoutes, calibrationRoutes, adminRoutes, discordRoutes, errorRoutes, downloadRoutes];

type BunHandler = (req: BunRequest, server: Server<unknown>) => Promise<Response>;

export function createWebApp(opts: WebAppOptions) {
  const { services } = opts;
  const now = () => services.deps.now();
  const groupAdmins = opts.groupAdmins ?? new GroupAdmins(services, { botToken: opts.botToken });
  const groupJoin = opts.groupJoin ?? new GroupJoin(services, { botToken: opts.botToken, discordMember: opts.discordMember });
  const pictures = new GroupPictures(services, opts.groupPhotos ?? new GroupPhotos({ botToken: opts.botToken }), opts.guildIcons);
  const views = createViews(services, now, (groupId) => pictures.has(groupId), (groupId, accountId) => groupAdmins.wasAdmin(groupId, accountId), opts.load);
  const auth = opts.auth ?? { passkeys: false, local: false };
  const oauth: Partial<Record<OAuthPlatform, OidcClient | DiscordClient | GitHubClient>> = {};
  if (auth.discord) oauth.discord = new DiscordClient(auth.discord, `${opts.origin}/api/auth/discord/callback`, opts.discordFetch);
  for (const platform of ["google", "microsoft"] as const) {
    const client = auth[platform];
    if (client) oauth[platform] = new OidcClient(platform, client, `${opts.origin}/api/auth/${platform}/callback`, now, opts.oidcFetch);
  }
  if (auth.github) oauth.github = new GitHubClient(auth.github, `${opts.origin}/api/auth/github/callback`, opts.githubFetch);
  const providers: LoginProvider[] = ["telegram", ...(Object.keys(oauth) as OAuthPlatform[]), ...(auth.passkeys ? (["passkey"] as const) : [])];
  const adminIdentities = new Set([
    ...(opts.adminIds ?? []).map((id) => services.identities.key({ platform: "telegram", platformUserId: id })),
    ...(opts.adminDiscordIds ?? []).map((id) => services.identities.key({ platform: "discord", platformUserId: id })),
  ]);
  const spotifyTesters = new Set([
    ...(opts.spotify?.testers.telegram ?? []).map((id) => services.identities.key({ platform: "telegram", platformUserId: id })),
    ...(opts.spotify?.testers.discord ?? []).map((id) => services.identities.key({ platform: "discord", platformUserId: id })),
  ]);
  const api: Api = {
    services,
    opts,
    now,
    cookies: cookieJar(opts.origin.startsWith("https:"), now),
    views,
    live: createLive(services, views, opts.live),
    photos: opts.photos ?? new ProductPhotos(),
    pictures,
    groupAdmins,
    groupJoin,
    downloads: new Downloads(now),
    auth: {
      providers,
      oauth,
      local: auth.local,
      rpId: new URL(opts.origin).hostname,
      flows: {
        oauth: new FlowStore(10 * MINUTE_MS, now),
        telegram: new FlowStore(10 * MINUTE_MS, now),
        passkey: new FlowStore(5 * MINUTE_MS, now),
        signup: new FlowStore(30 * MINUTE_MS, now),
      },
      used: new UsedLogins(now),
    },
    isAdmin: (s: WebSession) =>
      s.identityId !== null &&
      services.identities.accountOf(s.identityId) === s.accountId &&
      services.identities.list(s.accountId).some((identity) => adminIdentities.has(identity.id)),
    isAdminAccount: (accountId: string) => services.identities.list(accountId).some((identity) => adminIdentities.has(identity.id)),
    spotifyFor: (accountId: string) =>
      opts.spotify && services.identities.list(accountId).some((identity) => spotifyTesters.has(identity.id)) && !services.restrictions.blocking(accountId, "all")
        ? opts.spotify.clientId
        : null,
    limits: {
      signIn: new RateLimiter(60, 60_000, now),
      signUp: new RateLimiter(60, 60 * 60_000, now),
      signUpInvited: new RateLimiter(MAX_WEB_GROUP_MEMBERS, 60 * 60_000, now),
      api: new RateLimiter(120, 60_000, now),
      photo: new RateLimiter(600, 60_000, now),
      barcode: new RateLimiter(30, 60_000, now),
      join: new RateLimiter(20, 60_000, now),
      clientError: new RateLimiter(10, 60_000, now),
      chartImage: new RateLimiter(20, 60_000, now),
      loginChange: new RateLimiter(20, HOUR_MS, now),
      dataImport: new RateLimiter(30, HOUR_MS, now),
      tokenProducts: new RateLimiter(20, 24 * HOUR_MS, now),
      adminFind: new RateLimiter(30, HOUR_MS, now),
    },
  };

  // Every request: same-origin check for writes, then the route's own guards; security headers on
  // the way out. A handler that throws is reported by its route's pattern ("POST /api/groups/:group"),
  // never by the address, which holds ids.
  const toBun = (h: Route, method: string, path: string): BunHandler => {
    const where = `${method} ${path}`;
    return async (req, server) => {
      const c = new Ctx(api, req, server);
      const began = performance.now();
      const answer = (res: Response) => {
        const ms = performance.now() - began;
        // An open Palvelin tab asks every few seconds: counted, it would drown a quiet night's numbers.
        if (where !== WATCHING || !res.ok) {
          opts.traffic?.answered(where, res.status, ms);
          opts.load?.took("request", ms);
        }
        // Only what a token opened: a wrong or expired one, or one asking too often, isn't use.
        if (c.user && path.startsWith(V1)) services.stats.recordApiRequest(`${method} ${path.slice(V1.length - 1)}`, res.ok);
        return withSecurityHeaders(path.startsWith("/api/") ? goat(res) : res);
      };
      try {
        const res = answer(await sameOrigin(h)(c));
        // The API's answers are never search results (crawlers may still fetch them to draw a page);
        // the link preview cards may show up in image search.
        if (/^\w+ \/api\/(?!og\/)/.test(where)) res.headers.set("x-robots-tag", "noindex");
        return res;
      } catch (e) {
        // Deleted while its own request was still arriving: there is nothing left to write to, and no fault to report.
        if (c.user && !services.accounts.get(c.user.id)) return answer(fail(401, "unauthorized"));
        if (e instanceof RenderBusyError) return answer(fail(429, "rate_limited"));
        if (opts.errors) opts.errors.report("web", e, where);
        else console.error(`Web request failed (${where}):`, describeError(e));
        return answer(fail(500, "server_error"));
      }
    };
  };

  const routes: Record<string, BunHandler | Partial<Record<string, BunHandler>>> = {};
  for (const module of MODULES) {
    for (const [path, methods] of Object.entries(module(api) satisfies Routes)) {
      if (path in routes) throw new Error(`Route ${path} is defined twice`);
      routes[path] = Object.fromEntries(Object.entries(methods).map(([method, h]) => [method, toBun(h, method, path)]));
    }
  }
  const og = createOg(api);
  for (const [path, methods] of Object.entries(og.routes)) {
    routes[path] = Object.fromEntries(Object.entries(methods).map(([method, h]) => [method, toBun(h, method, path)]));
  }
  // Unknown paths and methods (Bun falls through to here when a route lacks the method).
  routes["/api/*"] = async () => withSecurityHeaders(goat(fail(404, "not_found")));

  /** A page request (outside /api, so without the guards): the Spotify client id if a tester's session sent it. */
  const spotify = (req: Request): string | null => {
    if (!opts.spotify) return null;
    const token = new Bun.CookieMap(req.headers.get("cookie") ?? "").get(api.cookies.session);
    const session = token ? services.webSessions.authenticate(token) : null;
    return session ? api.spotifyFor(session.accountId) : null;
  };

  /**
   * Whether a page request gets its own link preview: an invite's reads the database, and pages have no
   * other limit. Past it the page opens all the same, with the site's preview.
   */
  const previews = (req: Request, server: Server<unknown>, pathname: string): boolean => !pathname.startsWith("/liity/") || api.limits.photo.hit(`page:${clientIp(req, server)}`) === "ok";

  return { routes, spotify, previews, meta: og.meta, config: () => siteConfig(api), close: () => api.live.close(), viewers: () => api.live.viewers(), takeStalled: () => api.live.takeStalled(), stalledTotal: () => api.live.stalledTotal() };
}

export type WebApp = ReturnType<typeof createWebApp>;
