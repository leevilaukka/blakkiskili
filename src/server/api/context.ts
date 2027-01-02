// What every API handler gets: the request context (one per request) and the shared dependencies
// (one per app).

import type { GuildMember } from "../../discord/api.ts";
import type { ErrorReporter } from "../../ops/errors.ts";
import type { Load } from "../../ops/load.ts";
import type { LoadHistory } from "../../ops/loadhistory.ts";
import type { Traffic } from "../../ops/traffic.ts";
import type { SourceMaps } from "../sourcemaps.ts";
import type { BunRequest, Server } from "bun";
import type { Config } from "../../config.ts";
import type { Locale } from "../../i18n.ts";
import type { IdentityRef } from "../../services/identities.ts";
import type { LoginProvider, SignupSource, SiteContact } from "../../../shared/api.ts";
import type { FlowStore } from "../authflows.ts";
import type { OidcClient, OidcPlatform } from "../oidc.ts";
import type { DiscordClient } from "../discord.ts";
import type { GitHubClient } from "../github.ts";
import type { RateLimiter } from "../../bot/ratelimit.ts";
import { addressKey } from "../../lib/addresskey.ts";
import type { UsedLogins } from "../usedlogins.ts";
import type { InlineQueryResult } from "grammy/types";
import type { Profile } from "../../services/accounts.ts";
import type { Services } from "../../services/index.ts";
import type { ApiTokenRights } from "../../services/apitokens.ts";
import type { WebSession } from "../../services/websessions.ts";
import type { z } from "zod";
import { readJsonBody, type Cookies } from "../http.ts";
import type { GroupAdmins } from "../groupadmins.ts";
import type { GroupJoin } from "../groupjoin.ts";
import type { GroupPhotos, GroupPictures, GuildIcons, ProductPhotos } from "../photos.ts";
import type { Live } from "./live.ts";
import type { Downloads } from "../downloads.ts";
import type { Views } from "./views.ts";
import type { ActivityInstance } from "../../discord/api.ts";

export interface WebAppOptions {
  services: Services;
  botToken: string;
  /** A function when the username isn't known yet at startup (the bot asks Telegram after the site is up). */
  botUsername: string | (() => string);
  /** The bot has a Main Mini App (getMe's has_main_web_app, RUNBOOK §12): t.me startapp links work. */
  botMiniApp?: () => boolean;
  /**
   * The bot's savePreparedInlineMessage for one Telegram user: the id the Mini App hands to
   * Telegram's share dialog, or null when Telegram refused. Absent without the bot (tests pass a fake).
   */
  prepareMessage?: (telegramUserId: number, result: InlineQueryResult) => Promise<string | null>;
  /**
   * Uploads a picture to Telegram through the bot for one Telegram user (sent silently to their
   * private chat with the bot and deleted at once) and gives its file id, for a prepared message;
   * null when Telegram refused (they never started the bot, or blocked it). Absent without the bot.
   */
  uploadPhoto?: (telegramUserId: number, png: Uint8Array) => Promise<string | null>;
  /**
   * A language chosen on the site, for the "/" menu of the person's private chat with the bot
   * (src/bot/personalmenus.ts). Absent without the bot.
   */
  telegramMenu?: (telegramUserId: number, locale: Locale) => Promise<void>;
  /** Public origin, e.g. "https://kili.example.com" (no trailing slash). */
  origin: string;
  /** Alko's product photos, fetched by the server (see photos.ts); tests pass a fake fetch. */
  photos?: ProductPhotos;
  /** Telegram group photos for group pages and event screens; tests pass a fake fetch. */
  groupPhotos?: GroupPhotos;
  /** Discord server icons for the same places, with the Discord bot. */
  guildIcons?: GuildIcons;
  /** Telegram group admins (they may stop any of the group's screen links); tests pass a fake fetch. */
  groupAdmins?: GroupAdmins;
  /** Joining a Telegram or Discord group from the website after Telegram or Discord confirms the person is in it; tests pass a fake fetch. */
  groupJoin?: GroupJoin;
  /** Whether a Discord user is in a server (DiscordApi.guildMember); Discord groups can't be joined from the website without it. */
  discordMember?: (guildId: string, userId: string) => Promise<GuildMember>;
  /** Telegram user ids of the admins (ADMIN_IDS); they get /api/admin. */
  adminIds?: readonly number[];
  /** Sends a Telegram HTML message to the admins (new "Ilmoita virheestä" reports). Never throws. */
  notifyAdmins?: (html: string) => Promise<void>;
  /** Errors in handlers and what browsers report (/api/client-errors) go to the admins (src/ops/errors.ts). */
  errors?: ErrorReporter;
  /** Counts answers by route and status for the log (src/ops/traffic.ts). */
  traffic?: Traffic;
  /** Takes the times of requests, boards and personal pages for the same line (src/ops/load.ts). */
  load?: Load;
  /** What both have been in the last days, for the admin page (src/ops/loadhistory.ts). */
  loadHistory?: Pick<LoadHistory, "view" | "live">;
  /** The build's source maps, which turn browsers' error reports back into source lines. */
  sourceMaps?: SourceMaps;
  /** Sends a Telegram HTML message to an account, in private (an adder was verified). False if it couldn't. Never throws. */
  messageAccount?: (accountId: string, html: string) => Promise<boolean>;
  /** The help, terms, privacy and changelog texts as Telegram HTML in each language (bot/context.ts docsByLocale), shown at /help, /terms, /privacy and /changelog. */
  docs?: Record<Locale, Record<string, string>>;
  /** How to reach the maintainer (MAINTAINER_EMAIL, MAINTAINER_TELEGRAM), for the feedback popup. */
  contact?: SiteContact;
  /** Sign-in methods besides Telegram (Config.auth); none when left out. */
  auth?: Config["auth"];
  /** Google and Microsoft OIDC endpoints; tests pass a fake. */
  oidcFetch?: typeof fetch;
  /** Discord OAuth and API endpoints; tests pass a fake. */
  discordFetch?: typeof fetch;
  /** GitHub OAuth and API endpoints; tests pass a fake. */
  githubFetch?: typeof fetch;
  /** The background of link preview cards (og-background.jpg, api/og.ts); plain red without it. */
  ogBackground?: Uint8Array;
  /** Search engines may index the public pages (api/og.ts): production only, not a labelled server (WEB_APP_LABEL). */
  indexable?: boolean;
  /** Web Push's VAPID public key (Config.web.push); undefined when Web Push is off. */
  pushPublicKey?: string;
  /** The Google Cast receiver's application id (Config.web.castAppId); undefined when casting is off. */
  castAppId?: string;
  /** The Spotify test (Config.web.spotify): who has it and its client id; undefined when off. */
  spotify?: Config["web"]["spotify"];
  /** The build's commit and its day (Config.version), shown on the site; undefined when the build didn't say. */
  version?: { commit: string; date?: string; url?: string };
  /**
   * The Discord bot (src/discord/bot.ts), when configured: Discord sends its interactions to
   * POST /api/discord/interactions. Also turns on the Discord Activity's endpoint.
   */
  discordBot?: { handle(req: Request): Promise<Response>; handleEvent(req: Request): Promise<Response> };
  /** DISCORD_USER_INSTALL: the site links to adding the app to one's own Discord account. */
  discordUserInstall?: boolean;
  /**
   * The Discord Activity (web/src/routes/discord), with DISCORD_ACTIVITY: the application's
   * id (its page is served from https://<id>.discordsays.com through Discord's proxy) and a way to
   * ask Discord, with the bot's token, who is in an Activity instance and on which server.
   */
  discordActivity?: { applicationId: string; instance(instanceId: string): Promise<ActivityInstance | null> };
  /** Discord user ids in ADMIN_IDS (discord:<id>); their sessions get /api/admin too. */
  adminDiscordIds?: readonly string[];
  /** Live-update timing; tests shorten it. */
  live?: { tickMs?: number; minGapMs?: number; stallMs?: number; maxTotal?: number; maxPerOwner?: number };
}

export type OAuthPlatform = OidcPlatform | "discord" | "github";

/** The signed-in account a flow is for, and the session (its hash) that started it. */
export interface FlowOwner {
  accountId: string;
  sessionHash: string;
}

/** What a visit to a login's page is for: signing in, adding the login to `owner`'s account, or confirming with it (api/confirm.ts). */
export type FlowPurpose = "login" | "link" | "confirm";

/** An OAuth sign-in on its way (see api/logins.ts). `owner`: null when signing in. */
export interface OAuthFlow {
  platform: OAuthPlatform;
  state: string;
  nonce: string;
  verifier: string;
  purpose: FlowPurpose;
  owner: FlowOwner | null;
  /** Where the person came from (SIGNUP_SOURCES), given back to the page after the redirects. */
  source: SignupSource | null;
}

/** A visit to Telegram's login page on its way (see api/telegramlogin.ts). As in OAuthFlow. */
export interface TelegramFlow {
  state: string;
  purpose: FlowPurpose;
  owner: FlowOwner | null;
}

/** A passkey challenge waiting for the browser's answer (see api/passkeys.ts). */
export type PasskeyFlow =
  | { kind: "login"; challenge: string }
  | { kind: "signup"; challenge: string; handle: string }
  | { kind: "add"; challenge: string; owner: FlowOwner }
  | { kind: "confirm"; challenge: string; owner: FlowOwner };

/** May create an account for this login: it signed in fine but has no account yet. */
export interface SignupTicket {
  ref: IdentityRef;
  /** The names the login's platform gave (Telegram, on the site and in the Mini App): the account takes these, as the bot does, rather than a typed one. */
  names?: { name: string; fullName: string };
}

/** Shared by all handlers. */
export interface Api {
  services: Services;
  opts: WebAppOptions;
  now: () => number;
  cookies: Cookies;
  views: Views;
  live: Live;
  photos: ProductPhotos;
  /** A group's Telegram photo or Discord server icon. */
  pictures: GroupPictures;
  groupAdmins: GroupAdmins;
  groupJoin: GroupJoin;
  /** Files held for Telegram's downloader (the Mini App's downloads, api/downloads.ts). */
  downloads: Downloads;
  auth: {
    /** Configured sign-in methods, Telegram first (Config.loginProviders). */
    providers: LoginProvider[];
    oauth: Partial<Record<OAuthPlatform, OidcClient | DiscordClient | GitHubClient>>;
    /** LOCAL_ACCOUNTS: signed-out visitors may search the catalogue (local accounts). */
    local: boolean;
    /** Passkeys' relying party id: the site's host name. */
    rpId: string;
    flows: { oauth: FlowStore<OAuthFlow>; telegram: FlowStore<TelegramFlow>; passkey: FlowStore<PasskeyFlow>; signup: FlowStore<SignupTicket> };
    /** Telegram's signed sign-ins already used. */
    used: UsedLogins;
  };
  /** Signed in to an account that still has a linked Telegram login in ADMIN_IDS. */
  isAdmin: (s: WebSession) => boolean;
  /** The account has a login in ADMIN_IDS (admins can't be restricted). */
  isAdminAccount: (accountId: string) => boolean;
  /** The Spotify app's client id for an account in the Spotify test, null for everyone else. */
  spotifyFor: (accountId: string) => string | null;
  limits: {
    /** Per client address. */
    signIn: RateLimiter;
    /** New accounts, per client address. */
    signUp: RateLimiter;
    /** More of them, per client address, for those joining a group with a pikakutsu: as many as the group takes (guards.ts limitSignUp). */
    signUpInvited: RateLimiter;
    /** Per account (or per address for event screens). */
    api: RateLimiter;
    /** A search shows up to 8 thumbnails, so photos get their own, larger budget. */
    photo: RateLimiter;
    /** Barcode lookups may go on to the API Worker, whose per-IP limit every user of ours shares. */
    barcode: RateLimiter;
    /** Joining a group from the website asks Telegram or Discord, so it has a small budget of its own. */
    join: RateLimiter;
    /** Browsers' error reports, per client address. */
    clientError: RateLimiter;
    /** Charts drawn as pictures to share (resvg takes a moment of CPU each), per account. */
    chartImage: RateLimiter;
    /** Adding and removing logins, per account: the owner gets a message of each. */
    loginChange: RateLimiter;
    /** Imported files (up to 10 MiB each to read through), per account. */
    dataImport: RateLimiter;
    /** Products added with API tokens, per account: a script must not fill what everyone sees. */
    tokenProducts: RateLimiter;
    /** Looking accounts and groups up on /admin, per admin. */
    adminFind: RateLimiter;
  };
}

/** What answers a request. `C`: what it needs its guards to have found out (SessionCtx, UserCtx, TokenCtx). */
export type Handler<C extends Ctx = Ctx> = (c: C) => Response | Promise<Response>;

declare const ACCESS: unique symbol;
/**
 * A handler that says who may call it: wrapped in a guard that checks it (`user`, `admin`, `screen`…)
 * or, for anyone, in `open` (guards.ts). A route must be one, so leaving the guard out is a type error.
 */
export type Route = Handler & { readonly [ACCESS]: true };
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
/** A module's routes, in Bun.serve's shape: path → method → handler. */
export type Routes = Record<string, Partial<Record<Method, Route>>>;

/** The client's address, as the limits count it (addressKey). The port is reached only through the Cloudflare Tunnel (see server.ts), so its header is trusted. */
export const clientIp = (req: Request, server: Server<unknown>): string => addressKey(req.headers.get("cf-connecting-ip") ?? server.requestIP(req)?.address ?? "unknown");

/**
 * One request. What only some guards find out is optional here; their handlers get it for certain,
 * as one of the types below the class.
 */
export class Ctx {
  readonly url: URL;
  /** The client's address, as the limits count it. */
  readonly ip: string;
  /** Set by signedIn. */
  session?: WebSession;
  /** The raw session cookie, for signing out. Set by signedIn. */
  sessionToken?: string;
  /** The signed-in account, or the API token's. Set by user and the apiToken guards (after userOrVisitor: undefined for a visitor). */
  user?: Profile;
  /** Set by user. */
  admin = false;
  /** What the token may do. Set by the apiToken guards. */
  tokenRights?: ApiTokenRights;
  #body?: Promise<Record<string, unknown> | null>;

  constructor(
    readonly api: Api,
    readonly req: BunRequest,
    readonly server: Server<unknown>,
  ) {
    this.url = new URL(req.url);
    this.ip = clientIp(req, server);
  }

  /** A path parameter, or null if it doesn't look like `pattern` (Bun's params match anything). */
  param(name: string, pattern: RegExp): string | null {
    const value = (this.req.params as Record<string, string | undefined>)[name];
    return value !== undefined && pattern.test(value) ? value : null;
  }

  /** The JSON object body, or null (see readJsonBody). `max`: a larger limit than 4 KiB (passkeys). */
  body(max?: number): Promise<Record<string, unknown> | null> {
    return (this.#body ??= readJsonBody(this.req, max));
  }

  /** The body as `schema` (src/server/schemas.ts) reads it, or null: answer that with 400 bad_request. */
  async parse<S extends z.ZodType>(schema: S, max?: number): Promise<z.output<S> | null> {
    const data = await this.body(max);
    const r = data && schema.safeParse(data);
    return r?.success ? r.data : null;
  }
}

/** Inside `signedIn`: a session. */
export type SessionCtx = Ctx & { session: WebSession; sessionToken: string };
/** With an account, whether from a session or an API token: for what both share. */
export type AccountCtx = Ctx & { user: Profile };
/** Inside `user` (and `admin`): a session and its account. */
export type UserCtx = SessionCtx & AccountCtx;
/** Inside the apiToken guards: an account and what the token may do, but no session. */
export type TokenCtx = AccountCtx & { tokenRights: ApiTokenRights };
