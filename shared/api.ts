// Shapes the website's API returns. Imported by the server (src/server) and the SvelteKit app
// (web/), so the two can't drift apart. Types only: no runtime code, no dependencies.

import type { OldDrinksCounts, OldDrinksMonths } from "./olddrinks.ts";
import type { AdminPageSpeed } from "./pagespeed.ts";

/** One person's line as data, for the website's chart (which draws it itself). */
export interface ChartLine {
  id: string;
  name: string;
  /** Colour slot: shared/colors.ts gives its colour in each mode (the bot's /kuvaaja uses the same). */
  slot: number;
  current: number; // ‰ now
  peak: number;
  points: [t: number, permille: number][]; // every 15 minutes, plus "now"
}

export interface ChartData {
  now: number;
  from: number;
  to: number;
  lines: ChartLine[]; // highest peak first; people who never reach the threshold are left out
  /** A finished stretch of time (a logbook session): no "now" marker or forecast, `now` is `to`. */
  history?: boolean;
}

export type ChartName = "full" | "username";
export type Gender = "mies" | "nainen";

export interface Me {
  name: string; // @username, or the full name if there is none; or typed on the website
  /** The chat login the name is kept in step with; null when the person typed it. */
  nameFollows: "telegram" | "discord" | null;
  /** The names of the account's chat logins, which its name may follow; only from /api/me, none for a local account. */
  loginNames?: { platform: "telegram" | "discord"; name: string; fullName: string | null }[];
  chartName: ChartName;
  chartLabel: string; // what charts show for this person
  weight: number;
  height: number;
  gender: Gender;
  /** Signed in with a Telegram account listed in ADMIN_IDS: may open /admin. */
  admin: boolean;
  /**
   * The account has a Telegram login. Without one, data export and import aren't available.
   */
  telegram: boolean;
  /**
   * An admin's restrictions on the account in force now. With scope "all" the account is
   * suspended: only /api/me, signing out, the data exports and deleting the account answer, the
   * rest is 403 suspended. "products" makes saving barcode products 403 products_restricted,
   * "reports" reporting them and sending feedback 403 reports_restricted. Local accounts have none.
   */
  restrictions: MeRestriction[];
  /**
   * Names this account to its own browser, and to nothing else (a hash of the account's id): the
   * website's offline outbox sends a queued drink only while the same account is signed in. None for
   * a local account, which queues nothing.
   */
  outboxTag?: string;
  /**
   * The account's language, for the bots and the site alike (PATCH /api/me sets it). None for a
   * local account, whose language is this browser's choice.
   */
  locale?: Locale;
  /**
   * Big announcements are sent to the account as messages (Telegram, Discord DM, Web Push); off:
   * they wait for the site's banner and the bots' next answer. PATCH /api/me sets it. None for a
   * local account, which gets no messages.
   */
  announcementMessages?: boolean;
  /**
   * The age in months after which the account's old drinks are deleted automatically, or null
   * (PUT /api/account/old-drinks sets it). None for a local account.
   */
  deleteOldMonths?: OldDrinksMonths | null;
  /** The account is in the Spotify test (SPOTIFY_TESTERS). Left out for everyone else. */
  music?: true;
}

/** The languages of the bots and the site. */
export type Locale = "fi" | "en" | "sv";

export interface MeRestriction {
  scope: RestrictionScope;
  /** Epoch ms; null until an admin lifts it. */
  until: number | null;
}

export type RestrictionScope = "all" | "products" | "reports";

/** GET /api/announcements: notices not yet served to this account on any channel. */
export interface AnnouncementsView {
  announcements: AnnouncementView[];
}

export interface AnnouncementView {
  /** publishedAt in epoch ms; unique, and a stable key. */
  id: number;
  publishedAt: number;
  /** The Telegram HTML text split into styled runs; the site renders these, never HTML. */
  runs: AnnouncementRun[];
  /** The announcement's link buttons; `href` is a path of the site or an https address. */
  links: { text: string; href: string }[];
}

export interface AnnouncementRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  /** An http(s) link, or a path on this site. */
  href?: string;
}

/** Ways to sign in to the website; the server lists the ones it has configured (Config.loginProviders). */
export type LoginProvider = "telegram" | "discord" | "google" | "microsoft" | "github" | "passkey";
/** Every kind of login an account can have: the sign-in methods, plus chat platforms without one. */
export type LoginPlatform = LoginProvider;

/** How many days a personal API token can last. */
export const API_TOKEN_DAYS = [30, 90, 365] as const;
export type ApiTokenDays = (typeof API_TOKEN_DAYS)[number];
/** The owner is told this many days before a token in use expires, and Settings offers a new one. */
export const API_TOKEN_WARN_DAYS = 7;
/** Settings lists an expired token for this many days, for a new one to be made in its place. */
export const API_TOKEN_KEEP_DAYS = 30;

/** A personal API token as Settings lists it: the token itself is shown only when it is made. */
export interface ApiTokenItem {
  /** What it is deleted by; not enough to use it. */
  ref: string;
  name: string;
  /** It shows the drinks, favourites and mixes too, not the estimate alone. */
  canReadDrinks: boolean;
  /** It may log drinks, and take back what it logged. */
  canLog: boolean;
  /** It may add and remove favourites. */
  canEditFavorites: boolean;
  /** It may add products for barcodes nobody knows, which everyone sees. */
  canAddProducts: boolean;
  createdAt: number;
  expiresAt: number;
  /** To within a few minutes; null: never used. */
  lastUsedAt: number | null;
}

/** POST /api/account/tokens */
export interface CreateApiTokenRequest {
  name: string;
  days: ApiTokenDays;
  canLog: boolean;
  /** Not sent by pages from before there was such a permission: no. */
  canEditFavorites?: boolean;
  /** Not sent by older pages either: yes, as every token could then. Without it, no `canEditFavorites`. */
  canReadDrinks?: boolean;
  /** Nor this: no. */
  canAddProducts?: boolean;
}

/** GET /api/auth/logins: the account's logins, for Settings. */
export interface LoginsView {
  logins: {
    platform: LoginPlatform;
    createdAt: number;
    /** This browser signed in with it. */
    current: boolean;
    /** It can be used to sign in to the website now (its provider is configured). */
    usable: boolean;
  }[];
  passkeys: {
    id: string;
    createdAt: number;
    lastUsedAt: number | null;
    /** This browser signed in with it. */
    current: boolean;
  }[];
}

/** GET /api/auth/confirm: the account's logins that can confirm who is using the session (src/server/api/confirm.ts). */
export interface ConfirmInfo {
  methods: LoginPlatform[];
}

/** POST /api/push/subscribe: a browser's Web Push subscription (PushSubscription.toJSON()). */
export interface PushSubscriptionRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * POST /api/push/renew: the subscription this browser has now, sent without anyone asking (the app
 * opened, or the browser changed it). `replaces` is the endpoint it had before, if known.
 */
export interface PushRenewRequest extends PushSubscriptionRequest {
  replaces?: string;
}

/** GET /api/push/key: the application server key to subscribe with, or null when Web Push is off. */
export interface PushKey {
  key: string | null;
}

/** One drink of a local account (kept in the browser), as uploaded when the account moves online. */
export interface LocalDrink {
  alcoholMg: number;
  description: string;
  createdAt: number;
  productId: string | null;
  kcal: number | null;
}

/** POST /api/account/local-import: a batch of a local account's data, added to the signed-in account. */
export interface LocalImportRequest {
  drinks: LocalDrink[];
  favorites?: Omit<LocalDrink, "createdAt">[];
  /** Sent with the first batch, as favourites are. */
  mixes?: MixRequest[];
  /** Nothing of this local account has gone to an account before: the move is counted once, not per batch. */
  first?: boolean;
}

export interface LocalImportResult {
  inserted: number;
  duplicates: number;
  invalid: number;
  favorites: number;
  mixes: number;
  /**
   * What the account didn't take, as places in the request's lists: a drink or favourite that isn't
   * acceptable, a favourite or mixed drink there was no room for. All the rest is in the account now
   * (also what it had already), so only that may leave the device.
   */
  refused: { drinks: number[]; favorites: number[]; mixes: number[] };
}

/** GET /api/products/:id/servings/:key: what logging this serving stores (local accounts log it themselves). */
export interface ServingDrink {
  description: string;
  alcoholMg: number;
  kcal: number | null;
  productId: string | null;
}

/** POST /api/auth/signup: a new account for the login that was just used (or the passkey made for it). */
export interface SignupRequest {
  name: string;
  weight: number;
  height: number;
  gender: Gender;
  acceptTerms: true;
  /** The site's language, which becomes the account's; Finnish when left out. */
  locale?: Locale;
  /** The code of the pikakutsu they are on their way to: a whole event may sign up behind one address (guards.ts). */
  invite?: string;
  /** Signing up with a passkey: the browser's answer to /api/auth/passkey/signup/options. */
  passkey?: unknown;
  /** Where the person came from, when a known link brought them (SIGNUP_SOURCES): only counted. */
  source?: SignupSource;
}

/**
 * Where new people come from: links to the site with ?from=<source>, e.g. a banner on another site
 * (web/src/lib/auth/signupsource.ts). Only these are counted, per day and without who (services/stats.ts);
 * nothing is stored in the account or the browser. The login page's link to the bot carries it as
 * ?start=tunnus_<source>. Lower case letters only.
 */
export const SIGNUP_SOURCES = ["alkometriikka"] as const;
export type SignupSource = (typeof SIGNUP_SOURCES)[number];
export const isSignupSource = (v: unknown): v is SignupSource => (SIGNUP_SOURCES as readonly unknown[]).includes(v);

/** What the browser brings back from Telegram's login page: the visit's state and Telegram's signed fields. */
export interface TelegramReturn {
  state: string | null;
  user: unknown;
}

/** POST /api/signup-source: someone signed out opened the site through the link, or began a local account after it. */
export interface SignupSourceRequest {
  source: SignupSource;
  event: "visit" | "local";
}

/** POST /api/local-account/event: a local account begun, or used today. A daily count, never who; moves are counted by the import. */
export interface LocalAccountEventRequest {
  event: "started" | "used";
}

/** Local accounts in the admin page: browsers, not people. A day's `used` can't be added to another's (the same browsers). */
export interface AdminLocalAccounts {
  started: { last30: number; total: number };
  moved: { last30: number; total: number };
  /** The last 30 days, oldest first, today last. */
  daily: { day: string; started: number; used: number; moved: number }[];
}

/** How an account was made: the site's sign-in method, or `bot` (registered in the Telegram bot). */
export type SignupMethod = LoginPlatform | "bot";

/** A source's numbers in the admin page: visits by signed-out people, accounts made after one, and local accounts begun. */
export interface AdminSignupSource {
  source: string;
  visits: { last30: number; total: number };
  accounts: { last30: number; total: number };
  local: { last30: number; total: number };
  /** The accounts by how they were made, most first. */
  methods: { method: string; last30: number; total: number }[];
}

/** GET /api/auth/sessions: how many browsers are signed in to the account. */
export interface SessionsInfo {
  count: number;
}

export interface DrinkItem {
  id: number;
  description: string;
  alcoholMg: number;
  standardDrinks: number;
  kcal: number | null;
  createdAt: number;
  /** The Alko product it was picked from (its photo is at /api/products/<id>/photo), else null. */
  productId: string | null;
}

/** A drinking session (no pause of 6 h) in the logbook, over all its drinks. */
export interface DrinkNight {
  /** Its first and last drink. */
  start: number;
  end: number;
  count: number;
  standardDrinks: number;
  /** Of the drinks whose energy is known. */
  kcal: number;
  /** The highest estimate, ‰, as the night's curve shows it; null for a session too long to draw. */
  peak: number | null;
}

/** PATCH /api/drinks/:id: the drink was drunk at another time. */
export interface MoveDrinkRequest {
  at: number;
}

/**
 * GET /api/drinks?from=&to=&q=&before=&limit=: the logbook. `from` (inclusive) and `to`
 * (exclusive) are epoch ms, chosen by the browser so days follow its time zone; `q` is matched
 * against descriptions. Newest first; pass `next` back as `before` for the following page.
 */
export interface DrinkLog {
  drinks: DrinkItem[];
  /** The nights these drinks belong to, newest first, each one whole: drinks the filter or the page leaves out count too. */
  nights: DrinkNight[];
  /** Over everything the filters match, not only this page. */
  totals: {
    count: number;
    standardDrinks: number;
    kcal: number;
    unknownKcal: number;
    /** Drinking sessions (separated by a pause of 6 h), as "this evening" on the front page. */
    sessions: number;
  };
  next: string | null;
}

/** What a drink is, for the year review's pie (yearreview.ts `kindOf`). */
export type DrinkKind = "beer" | "cider" | "longdrink" | "wine" | "sparkling" | "spirits" | "other";

/**
 * GET /api/year/:year: the account's year in drinks (the year review's slides, routes/year).
 * Computed when asked from the drinks themselves (src/lib/yearreview.ts), nothing stored. Dates
 * are Helsinki calendar dates ("YYYY-MM-DD"); a night runs noon to noon, like /yhteenveto's.
 */
export interface YearReview {
  year: number;
  /** Years with at least one drink, newest first (the year picker). */
  years: number[];
  drinks: number;
  standardDrinks: number;
  /** Litres of pure alcohol. */
  alcoholLitres: number;
  kcal: number;
  /** Drinks without energy data (custom and imported ones). */
  kcalUnknown: number;
  /** Nights with drinks (a pause of 6 h or more ends one). */
  nights: number;
  /** Calendar days with at least one drink, and the year's days so far (all of them once it is over). */
  drinkingDays: number;
  days: number;
  /** The longest run of days without a drink between two days with one. */
  longestBreak: { days: number; from: string; to: string } | null;
  /** Standard drinks in each month, January first. */
  months: number[];
  /** Standard drinks on each day of the year, 1 January first (every day of it, also those still ahead). */
  perDay: number[];
  /** Nights by the weekday they began on (a night after midnight belongs to the evening before), Monday first. */
  weekdays: number[];
  /** The hour (0-23) nights most often began at. */
  usualStart: number | null;
  /** The night with the most alcohol. */
  biggestNight: { date: string; drinks: number; standardDrinks: number } | null;
  /** The latest drink of any night by the clock (after midnight counts as later; 08-12 is morning, not counted). */
  latest: { date: string; time: string; name: string } | null;
  /** The year's first drink. */
  first: { date: string; time: string; name: string } | null;
  /** Drinks by kind, most first, only kinds that were had. */
  kinds: { kind: DrinkKind; count: number }[];
  /** Most logged first, at most five; a product's sizes count together. */
  top: { name: string; count: number; productId: string | null }[];
  /** How many different drinks (by the same name rule). */
  distinct: number;
  /**
   * The year before, for a comparison; null without drinks then. While `year` is still going, only
   * the same days of it (to the same date), so a partial year isn't compared with a whole one.
   */
  previous: { standardDrinks: number; nights: number; toDate: boolean } | null;
}

/**
 * A group's year (src/lib/groupyear.ts): its present members' drinks together, without names.
 * Nights are noon to noon, and a drink belongs to its night's date.
 */
export interface GroupYear {
  year: number;
  /** Members who logged drinks. */
  people: number;
  drinks: number;
  standardDrinks: number;
  /** Litres of pure alcohol. */
  alcoholLitres: number;
  /** Nights on which anyone drank. */
  nights: number;
  /** The year's nights so far (all of them once it is over). */
  days: number;
  /** How many members drank on each night of the year, 1 January first (also those still ahead). */
  perNight: number[];
  /** Standard drinks in each month, January first. */
  months: number[];
  /** Nights by weekday, Monday first, each member's counted. */
  weekdays: number[];
  /** The night the most members drank on; null when no two ever did on the same one. */
  sharedNight: { date: string; people: number; drinks: number } | null;
  /** The night with the most alcohol, of those at least two members drank on. */
  biggestNight: { date: string; drinks: number; standardDrinks: number } | null;
  /** The latest drink of any night by the clock; what it was isn't told, as it could give away whose. */
  latest: { date: string; time: string } | null;
  /** Drinks by kind, most first, only kinds that were had. */
  kinds: { kind: DrinkKind; count: number }[];
  /** The drinks most members had, at most five, only those at least two did. */
  top: { name: string; people: number; productId: string | null }[];
  /** How many different drinks. */
  distinct: number;
  /** The same members the year before (to the same date while `year` is going); null when too few of them drank then. */
  previous: { standardDrinks: number; people: number; toDate: boolean } | null;
}

/** GET /api/groups/:group/year/:year, for the group's members. */
export interface GroupYearAnswer {
  name: string | null;
  year: number;
  /** Years with enough members who drank for a review, newest first. */
  years: number[];
  /** Null when fewer than `minPeople` members logged drinks that year. */
  review: GroupYear | null;
  minPeople: number;
}

export interface Dashboard {
  now: number;
  me: Omit<Me, "admin" | "telegram" | "restrictions">;
  permille: number;
  /** When the estimate reaches zero; null when sober now. */
  soberAt: number | null;
  /** Drinks of the current session (no pause of 6 h), oldest first. */
  session: { drinks: DrinkItem[]; standardDrinks: number; kcal: number; unknownKcal: number };
  chart: ChartData;
  /** Present only while the account's own model is in force (the estimate uses it; the chart from `since` on). */
  calibration?: PersonalParamsView & { since: number };
}

/** GET /api/offline: what the website keeps in the browser to open, log and estimate without a connection. */
export interface OfflineCopy {
  /** When the server gave it. */
  at: number;
  me: Me;
  /** The person's line in the dashboard's chart (ChartLine.id), which decides its colour. */
  chartId: string;
  /** The personal model's segments (src/lib/bac.ts), ascending; empty: the default model. */
  model: { from: number; params: PersonalParamsView | null }[];
  /** The drinks the estimate counts (three days), oldest first. */
  drinks: DrinkItem[];
  /** The latest drink of any time. */
  last: DrinkItem | null;
  favorites: Favorites;
  mixes: Mixes;
}

export interface ServingItem {
  key: string;
  label: string;
  standardDrinks: number;
  kcal: number | null;
  priceEur: number | null;
}

export interface ProductItem {
  id: string;
  name: string;
  maker: string | null;
  abv: number;
  type: string;
  emoji: string;
  /** Energy per 100 ml, when known (a part of a mixed drink is worked out from it). */
  kcal100: number | null;
  /** Alko has a photo at /api/products/<id>/photo (user-added products have none). */
  photo: boolean;
  servings: ServingItem[];
}

export interface PresetItem {
  id: string;
  name: string;
  /** The English name of a preset named in words ("Cider 33cl 4.7%"). */
  nameEn?: string;
  /** The Swedish name, where it differs from the Finnish one. */
  nameSv?: string;
  standardDrinks: number;
  kcal: number;
  category: "miedot" | "viinit" | "shotit";
}

export interface Config {
  botUsername: string;
  botId: number; // for Telegram's login page (oauth.telegram.org/auth?bot_id=…)
  catalogue: boolean; // product search is available
  barcodes: boolean; // barcode lookups are available (the catalogue or the API Worker)
  /** Sign-in methods this site has configured, in the order to show them. Telegram is always first. */
  loginProviders: LoginProvider[];
  /** The site can be used without an account, data only in this browser (LOCAL_ACCOUNTS). */
  localAccounts: boolean;
  /** Web Push is configured: the settings page can turn notifications on (VAPID keys set). */
  push: boolean;
  /** The Google Cast receiver's application id (CAST_APP_ID), or null when casting is off. */
  castAppId: string | null;
  /** The commit the running build is of, its day (YYYY-MM-DD, in Finland) and its page when known; null when the build didn't say. */
  version: { commit: string; date: string | null; url: string | null } | null;
  /** The Discord application's id when its Activity is on (DISCORD_ACTIVITY), for /discord. */
  discordActivity: string | null;
  /** Discord's page for adding the bot to a server; null when the Discord bot is off. */
  discordInvite: string | null;
  /** Discord's page for adding the app to one's own account (DISCORD_USER_INSTALL); null when off. */
  discordUserInstall: string | null;
  presets: PresetItem[];
}

/** POST /api/drinks. */
export type LogDrinkRequest = (
  | { kind: "preset"; id: string }
  | { kind: "product"; productId: string; serving: string }
  | { kind: "custom"; cl: number; percent: number }
  | { kind: "repeat" }
  | { kind: "favorite"; id: number }
  /** The same drink as one in the logbook (the logbook row's menu): its amount, name and product. */
  | { kind: "again"; drinkId: number }
  /** A saved mixed drink (GET /api/mixes). */
  | { kind: "mix"; id: number }
) & {
  /** When the drink was had (epoch ms), for forgotten drinks: at most a week ago, never in the future. Default: now. */
  at?: number;
  /**
   * A random key (16–64 of A–Z, a–z, 0–9, _ and -) from the website's offline outbox: the same key
   * again answers 200 with the drink logged the first time instead of logging another.
   */
  key?: string;
  /**
   * The Me.outboxTag of the account the drink is for: 409 other_account if the session is another's
   * (another tab signed in to it), instead of logging it there.
   */
  owner?: string;
};

/** A pinned drink (GET /api/favorites): logging it adds the same amount again. */
export interface FavoriteItem {
  id: number;
  description: string;
  standardDrinks: number;
  kcal: number | null;
  /** As in DrinkItem: the Alko product, for its photo. */
  productId: string | null;
}

/** GET /api/favorites; also the answer to POST (pinning a logged drink), with what happened. */
export interface Favorites {
  favorites: FavoriteItem[];
  max: number;
  result?: "added" | "exists" | "full";
}

/** One part of a mixed drink: an amount of something, its strength and energy as chosen or typed. */
export interface MixPartItem {
  name: string;
  cl: number;
  /** Alcohol by volume; 0 for a mixer. */
  percent: number;
  /** Energy per 100 ml; null when unknown, which leaves the whole drink's unknown. */
  kcal100: number | null;
  /** The Alko product it was picked from. */
  productId: string | null;
}

/** POST /api/mixes, PUT /api/mixes/:id: a mixed drink to save (at most 8 parts, 250 cl). */
export interface MixRequest {
  name: string;
  parts: MixPartItem[];
}

/** A saved mixed drink: logging it (LogDrinkRequest kind "mix") adds one drink of its totals. */
export interface MixItem extends MixRequest {
  id: number;
  cl: number;
  standardDrinks: number;
  kcal: number | null;
}

/** GET /api/mixes; also the answer to saving and deleting one. */
export interface Mixes {
  mixes: MixItem[];
  max: number;
  /** The mix just saved. */
  saved?: number;
}

/** 0 fine, 1 a little, 2 noticeable, 3 bad, 4 awful. */
export type HangoverRating = 0 | 1 | 2 | 3 | 4;

/** A night (noon to noon, Helsinki) and how it went, for the morning after. */
export interface HangoverNight {
  /** The date the night begins on, YYYY-MM-DD (Helsinki). */
  night: string;
  from: number;
  to: number;
  drinks: number;
  standardDrinks: number;
  /** The highest estimate during the night, ‰. */
  peak: number;
  rating: HangoverRating | null;
}

/** Bad mornings (rated 2 or worse) have mostly followed nights above `value`. */
export interface HangoverLimitItem {
  value: number;
  /** Nights the limit sorts right, of `total`. */
  right: number;
  total: number;
}

/** GET /api/hangovers: the nights to rate and rated, and what the ratings say. */
export interface HangoverView {
  nights: HangoverNight[];
  /** Rated nights with drinks so far, and how many the insight needs. */
  rated: number;
  needed: number;
  limits: { standardDrinks: HangoverLimitItem | null; peak: HangoverLimitItem | null };
  averages: { rating: HangoverRating; nights: number; standardDrinks: number; peak: number }[];
}

/** GET /api/hangovers/ratings: every rated night (YYYY-MM-DD) and its rating, for the logbook's nights. */
export interface HangoverRatings {
  ratings: Record<string, HangoverRating>;
}

/** GET /api/hangovers/prompt: the night the home page asks about, if any. */
export interface HangoverPrompt {
  prompt: HangoverNight | null;
}

/** A line of text on a docs page: plain, bold, code or a link. */
export interface Inline {
  text: string;
  bold?: boolean;
  code?: boolean;
  href?: string;
}

/** The bot's help, terms and privacy texts as blocks (GET /api/docs/:page, public). */
export interface DocBlock {
  type: "section" | "heading" | "paragraph" | "item";
  inline: Inline[];
}

export type DocPage = "help" | "terms" | "privacy" | "changelog";

/** POST /api/account/import: what happened to one CSV file. */
export interface ImportOutcome {
  ok: boolean;
  message: string;
}

/**
 * POST /api/account/import-zip: what happened to each CSV file in a zip (the site's CSV export),
 * by its path in the zip. A zip that can't be read or holds nothing to import has no files, only
 * the message.
 */
export interface ImportZipOutcome {
  ok: boolean;
  message?: string;
  files: (ImportOutcome & { name: string })[];
}


// ---------- barcodes ----------

export type CustomKind = "olut" | "viini" | "kuohu" | "vakeva" | "muu";

/** A product users added for a barcode Alko doesn't know. Shared by everyone. */
export interface CustomProductItem {
  ean: string;
  kind: CustomKind;
  name: string;
  sizeL: number;
  abv: number;
  kcal100: number | null;
  /** Added by this account, or the viewer is an admin. */
  canEdit: boolean;
}

/**
 * GET /api/barcodes/<ean>: what a barcode leads to. Errors: 422 invalid_barcode, 429
 * barcode_rate_limited (the Worker's limit, shared by everyone), 503 barcode_unavailable.
 */
export type BarcodeResult =
  | { status: "found"; ean: string; product: ProductItem; custom: CustomProductItem | null }
  /** Alko doesn't know it: a product can be added. */
  | { status: "unknown"; ean: string }
  /** Alko's product, no longer sold there: a product can be added. */
  | { status: "gone"; ean: string }
  /** Alko's product, but under 1 %: can't be logged. */
  | { status: "alcohol_free"; ean: string; name: string };

/** PUT /api/barcodes/<ean>/product: add the product, or change one the viewer may edit. */
export interface CustomProductRequest {
  kind: CustomKind;
  name: string;
  sizeL: number;
  abv: number;
  kcal100: number | null;
}

// ---------- groups and event screens ----------

/** discord: a Discord server, a group of its own like a Telegram chat. */
export type GroupKind = "telegram" | "web" | "discord";

/**
 * How a member appears on their group's screens (screen links, Cast, the Discord Activity): by name,
 * as "Nimetön n" (still with a line and a row), or not at all. Only the member is told their choice.
 */
export type ScreenPresence = "name" | "anonymous" | "absent";
export const SCREEN_PRESENCES: readonly ScreenPresence[] = ["name", "anonymous", "absent"];

/**
 * A member's role in a web group: the owner may do everything (and alone appoints admins and
 * deletes the group); an admin renames, removes members who aren't admins, makes members inviters
 * and back, ends any pikakutsu and stops any screen link; an inviter may make pikakutsus and screen
 * links. Members of Telegram and Discord groups are all "member".
 */
export type GroupRole = "owner" | "admin" | "inviter" | "member";
/** What PATCH /api/groups/<id>/members/<ref> can give. */
export type AssignableRole = Exclude<GroupRole, "owner">;

export interface GroupSummary {
  id: string;
  name: string;
  kind: GroupKind;
  memberCount: number;
  /** May do everything (web groups only); see GroupRole. */
  isOwner: boolean;
  /** The viewer's role. */
  role: GroupRole;
  /** How this member appears on the group's screens. */
  screen: ScreenPresence;
  /** A Telegram photo or Discord server icon can be asked for at /api/groups/<id>/photo (there may turn out to be none). */
  photo: boolean;
  /** In the list only: its place in the viewer's own order, null until they give it one. */
  position?: number | null;
}

export interface BoardRow {
  /** Opaque handle of the member inside this group (used to remove them). */
  ref: string;
  name: string;
  permille: number;
  /** Alcohol drunk in the last 12 hours, in standard drinks. */
  standardDrinks12h: number;
  isMe: boolean;
  /** In a web group; every member sees everyone's. */
  role: GroupRole;
}

/** What can be picked for an open event screen (/screen) from the group's page. */
export interface ScreenLook {
  locale: Locale;
  theme: "auto" | "dark" | "light";
  /** An id in #lib/ui/accents.ts; one the screen doesn't know is the site's red. */
  accent: string;
  /** The leaderboard beside the chart, and whether it scrolls by itself. */
  board: boolean;
  scroll: boolean;
  large: boolean;
  hideNames: boolean;
  sounds: boolean;
}

/**
 * What was picked and when, each choice by itself. A choice acts like a press of the screen's own
 * button: the screen follows one newer than the last it followed, so its buttons keep working.
 */
export type ScreenRemote = { [K in keyof ScreenLook]?: { value: ScreenLook[K]; at: number } };

export interface ScreenLinkItem {
  ref: string;
  createdAt: number;
  expiresAt: number;
  /** Created by the viewer (who can therefore revoke it even when not the owner). */
  mine: boolean;
  /** Made by casting to a TV (never shown to anyone): it ends with the cast. */
  cast: boolean;
  /** The creator's name as the group shows it; null when they are no longer in the group. */
  createdBy: string | null;
  /** The ref of the pikakutsu whose QR code it shows; null: the group's page (or the viewer may not invite). */
  invite: string | null;
  /** What was picked for the screen on the group's page. */
  remote: ScreenRemote;
}

export interface GroupView {
  now: number;
  group: GroupSummary;
  chart: ChartData;
  /** Everyone, highest first. */
  members: BoardRow[];
  /** When the live invite link expires; null when there is none. Only the owner sees this. */
  inviteExpiresAt: number | null;
  /** The group's jams (join links) that are going, the newest first; web groups only, and only to those who may invite. */
  jams: JamInfo[];
  /** How many members fit in a web group; null for the other kinds. */
  memberLimit: number | null;
  /** May start a jam: the owner, admins and inviters of a web group. */
  canInvite: boolean;
  /** May make screen links: in a web group as canInvite, in a Telegram or Discord group every member. */
  canMakeScreens: boolean;
  /** An admin of the Telegram group: may stop any of its screen links, as a web group's owner may. */
  isTelegramAdmin: boolean;
  screens: ScreenLinkItem[];
  /** What the owner or an admin pinned on the page; web groups only. */
  note: GroupNote | null;
  /** The group's event, coming, on or over; web groups only. */
  event: GroupEvent | null;
  /** The server has events on (GROUP_EVENTS) and the group can have one. */
  events: boolean;
}

/** PUT /api/groups/:group/note (an empty text takes it off). */
export interface GroupNote {
  text: string;
  /** Also on the group's screens, where anyone who sees one can read it. */
  onScreen: boolean;
}

/** PUT /api/groups/:group/event. Moments in ms. */
export interface GroupEvent {
  from: number;
  to: number;
  /** Also on the group's pikakutsut, on the page and in print, where anyone with the link can read it. */
  onInvites: boolean;
}

/**
 * An event of a web group once it is over (src/lib/eventrecap.ts): the present members' drinks
 * during it together, without names.
 */
export interface EventRecap {
  from: number;
  to: number;
  /** Members who logged drinks. */
  people: number;
  drinks: number;
  standardDrinks: number;
  /** Where the first bar begins (a full hour), how many hours each is, and the drinks in each. */
  start: number;
  barHours: number;
  bars: number[];
  /** The hour with the most drinks, of those at least two members drank in. */
  busiestHour: { start: number; drinks: number } | null;
  /** The drinks most members had, at most five, only those at least two did. */
  top: { name: string; people: number }[];
  distinct: number;
}

/** GET /api/groups/:group/event, for the group's members. */
export interface GroupEventAnswer {
  name: string;
  event: GroupEvent | null;
  /** Null until the event is over, and when fewer than `minPeople` members logged drinks. */
  recap: EventRecap | null;
  minPeople: number;
}

/** Last night in the group (src/lib/recap.ts, the numbers of /yhteenveto), noon to noon. */
export interface GroupNight {
  from: number;
  to: number;
  drinks: number;
  standardDrinks: number;
  people: number;
  busiestHour: { start: number; drinks: number } | null;
  /** The drinks at least two had, by how many had them; empty with fewer than three who drank. */
  top: { name: string; people: number }[];
  /** Those who drank that night. */
  chart: ChartData;
}

/** POST /api/groups/:group/jams. */
export interface StartJamRequest {
  /** Null: until someone ends it. */
  hours: number | null;
  /** Tells it from the group's other invites; only those who may invite see it. */
  name?: string;
}

/** PATCH /api/groups/:group/jams/:ref: what is left out stays, and so do the link and its QR code. */
export interface UpdateJamRequest {
  /** From now on; null: until someone ends it. */
  hours?: number | null;
  /** Empty: no name. */
  name?: string;
  /** The viewer (the owner or an admin) becomes the one who started it, so it doesn't end when that one leaves. */
  takeOver?: true;
}

/** A jam ("pikakutsu" on the site) as those who may invite see it: its link is /liity/<code>. */
export interface JamInfo {
  /** The handle to end or share it by. */
  ref: string;
  name: string | null;
  code: string;
  /** Null: until someone ends it. */
  expiresAt: number | null;
  startedBy: string;
  /** The starter's BoardRow.ref: when they leave or may no longer invite, it ends. */
  startedByRef: string | null;
  /** How many have joined with it. */
  joins: number;
  /** May end or change it: the one who started it, or the group's owner or an admin. */
  canEnd: boolean;
}

/** POST /api/jam/preview: what a jam link shows before joining. */
export interface JamPreview {
  groupName: string;
  /** Who started the jam ("Ryhmän jäsen" if they appear anonymously on screens). */
  startedBy: string;
  memberCount: number;
  /** Null: until someone ends it. */
  expiresAt: number | null;
  /** The group's event until it is over, when its times were chosen to be on invites. */
  event: { from: number; to: number } | null;
  /** The group has no room: said before anyone signs up to join it. */
  full: boolean;
  /** The signed-in visitor is in the group already. */
  member: boolean;
  /** The group, only for a member (to go to its page). */
  groupId: string | null;
}


/**
 * GET /api/groups/:group/join: what someone sees of a Telegram or Discord group they aren't in
 * yet, but only once Telegram or Discord has confirmed they are in the chat or server.
 */
export interface GroupJoinPreview {
  id: string;
  kind: "telegram" | "discord";
  name: string | null;
  /** As in GroupSummary: the picture can be asked for at /api/groups/<id>/photo. */
  photo: boolean;
}

/** What an event screen shows: no controls; members who chose so are anonymised or left out. */
/**
 * POST /api/discord/activity: the Discord Activity's screen token (sent as `Authorization: Bearer`
 * to /api/screen and /api/screen/events), and the Discord access token for the Embedded App SDK's
 * authenticate command. The screen token lasts an hour; the Activity asks for a new one before.
 */
export interface ActivitySession {
  token: string;
  expiresAt: number;
  accessToken: string;
}

/**
 * GET /api/discord/activity/drinks: what the Activity's "Lisää juoma" popup shows its holder, about
 * their own account only. No account: they haven't said /moro yet.
 */
export type ActivityDrinks =
  | { account: false }
  | {
      account: true;
      /** In this server's group, so their drinks show on the Activity's chart. */
      member: boolean;
      permille: number;
      favorites: Omit<FavoriteItem, "productId">[];
      /** What "repeat" would log. */
      last: ActivityDrinkItem | null;
    };

/** The Activity's answers leave out which product a drink was: only what the popup shows. */
export type ActivityDrinkItem = Omit<DrinkItem, "productId">;

/** POST /api/discord/activity/drinks: the same kinds as LogDrinkRequest, always dated now. */
export type ActivityDrinkRequest = Extract<LogDrinkRequest, { kind: "preset" | "custom" | "repeat" | "favorite" }>;

export interface ActivityLogged {
  drink: ActivityDrinkItem;
  state: ActivityDrinks;
}

export interface ScreenView {
  now: number;
  title: string;
  kind: "group" | "person";
  chart: ChartData;
  /** Empty for a person. */
  members: Pick<BoardRow, "name" | "permille" | "standardDrinks12h">[];
  expiresAt: number;
  /** A Telegram photo or Discord server icon can be asked for at /api/screen/photo (there may turn out to be none). */
  photo: boolean;
  /** The group's page on the website is /groups/<id> (members only); null for a person's screen. */
  groupId: string | null;
  /** The link's ScreenLinkItem.ref, for someone signed in who may change its QR code; null when there is nothing to change. */
  ref: string | null;
  /** The code of the pikakutsu to show as a QR code instead of the group's page, if the screen's maker chose one that still goes. */
  invite: string | null;
  /** What was picked for it on the group's page; empty for a person's and the Discord Activity's. */
  remote: ScreenRemote;
  /** The group's note, when it was pinned for the screens too. */
  note: string | null;
  /** When the group's event begins, on the last day before it. */
  startsAt: number | null;
  /** For a while after the group's event: its recap, shown in the chart's place. Without the members who stay off screens. */
  closing: EventRecap | null;
}

// ---------- calibration (breathalyzer measurements next to the estimate) ----------

/**
 * How a breathalyzer showed its reading: ‰ (the unit used everywhere else here), % (g/100 ml,
 * devices sold in the US) or mg/l of breath (converted with a breath-to-blood ratio, kept with
 * the reading).
 */
export type BacUnit = "permille" | "percent" | "mg_l";

/** A BAC algorithm, by its exact identifier and version. */
export interface AlgorithmRef {
  id: string;
  version: string;
  name: string;
}

export interface AlgorithmInfo extends AlgorithmRef {
  description: string;
}

/**
 * One algorithm's estimate at the moment of a measurement. `difference` is estimate − measurement
 * in ‰; `relative` is that divided by the measurement, only when the measurement is large enough
 * for it to mean something. `no_drinks`: no drinks in the algorithm's window before the moment,
 * so there is nothing to compare.
 */
export interface CalibrationComparison {
  algorithm: AlgorithmRef;
  status: "ok" | "no_drinks";
  estimate: number | null;
  difference: number | null;
  relative: number | null;
  /** The estimate was rising (alcohol still being absorbed) or falling at that moment; null when it is 0. */
  phase: "absorption" | "elimination" | null;
  /** How many drinks the estimate used. */
  drinks: number;
}

/** The drinking session a measurement belongs to: the drinks before it, with no pause of 6 h. */
export interface CalibrationSession {
  start: number;
  /** The last drink before the measurement. */
  end: number;
  drinks: number;
}

export interface ObservationItem {
  id: number;
  measuredAt: number;
  /** As the device showed it, in `unit`. */
  value: number;
  unit: BacUnit;
  /** The breath-to-blood ratio used to convert mg/l (null for other units). */
  breathRatio: number | null;
  /** The reading in ‰. */
  permille: number;
  deviceMaker: string | null;
  deviceModel: string | null;
  notes: string | null;
  /** Body data when the measurement was added; the estimates use these, not today's. */
  body: { weight: number; height: number; gender: Gender };
  session: CalibrationSession | null;
  /** One per algorithm, the default first. */
  comparisons: CalibrationComparison[];
  createdAt: number;
  updatedAt: number;
}

/** Errors (estimate − measurement, ‰) over `n` comparable measurements; null below CalibrationSummary.minSample. */
export interface ErrorStats {
  n: number;
  meanError: number | null;
  meanAbsoluteError: number | null;
  medianAbsoluteError: number | null;
}

export interface CalibrationSummary {
  algorithm: AlgorithmRef;
  observations: number;
  /** Measurements with something to compare against. */
  comparable: number;
  sessions: number;
  all: ErrorStats;
  absorption: ErrorStats;
  elimination: ErrorStats;
  /** Aggregates need at least this many measurements. */
  minSample: number;
}

/**
 * Research contribution: a separate, explicit opt-in. Nothing is collected or shared while
 * `collecting` is false; the consent is to the text of `version` only.
 */
export interface ResearchConsentView {
  version: string;
  /** The consent text of `version`, paragraph by paragraph. */
  text: string[];
  consented: boolean;
  /** The version consented to (it may be an older one, which doesn't cover the current text). */
  consentedVersion: string | null;
  consentedAt: number | null;
  collecting: boolean;
}

export type BacModelChoice = "default" | "calibrated";

/** The personal model's two numbers: the drinks' alcohol is multiplied by `doseFactor`, and burning is `eliminationRate` ‰ an hour. */
export interface PersonalParamsView {
  doseFactor: number;
  eliminationRate: number;
}

/**
 * The account's own model: the default calculation with two numbers fitted to its readings. In
 * use (`inUse`) only while chosen and `ready`, and only for estimates from `inUse.since` on.
 */
/** Which limit of the personal model a fit is at; see `PersonalModelView.bound`. */
export type PersonalBound = "low_dose" | "high_dose" | "burn";

export interface PersonalModelView {
  /** The model it corrects. */
  base: AlgorithmRef;
  /** The fitting method. */
  model: AlgorithmRef;
  choice: BacModelChoice;
  /** Chosen "anyway": in force as soon as there is a fit, before it is ready. */
  trial: boolean;
  /**
   * need_more: too few usable readings or evenings. no_better: fitted, but it didn't beat the
   * default on evenings left out of the fit. ready: validated. Before ready it can still be tried
   * (`canTry`).
   */
  status: "need_more" | "no_better" | "ready";
  /** There is a fit (at least `minTrialSamples` usable readings), so it can be used anyway. */
  canTry: boolean;
  /** What the readings give now; null with too few. */
  fitted: PersonalParamsView | null;
  /**
   * A parameter is at the edge of its range (the readings would have pushed it further), and which:
   * the dose factor at its lower limit (readings below the estimates), at its upper limit, or the
   * burn rate at either. Null: none. The dose factor comes first when several are.
   */
  bound: PersonalBound | null;
  /** In force now, and since when (epoch ms); null: the default model. */
  inUse: (PersonalParamsView & { since: number }) | null;
  defaults: PersonalParamsView;
  ranges: { doseFactor: [number, number]; eliminationRate: [number, number] };
  /** Usable readings (estimate falling, at least `minEstimate` ‰, `minMinutesAfterDrink` after a drink) and the evenings they are from. */
  samples: number;
  sessions: number;
  minSamples: number;
  minSessions: number;
  minEstimate: number;
  minMinutesAfterDrink: number;
  minTrialSamples: number;
  /** Evenings left out of the fit in turn: mean absolute error (‰) with the default and with the own model. */
  cv: { default: number; calibrated: number; sessions: number } | null;
  /** The share, and the amount (‰), by which the own model must beat the default on left-out evenings. */
  minImprovement: number;
  minImprovementAbs: number;
}

/** GET /api/calibration: the account's measurements newest first, with the summary. */
export interface CalibrationView {
  now: number;
  observations: ObservationItem[];
  summary: CalibrationSummary;
  algorithms: AlgorithmInfo[];
  /** The ratio mg/l readings are converted with. */
  breathRatio: number;
  /** Most measurements an account may keep. */
  max: number;
  research: ResearchConsentView;
  model: PersonalModelView;
}

/** POST /api/calibration, PUT /api/calibration/:id. */
export interface ObservationRequest {
  /** Epoch ms; not in the future. */
  measuredAt: number;
  value: number;
  unit: BacUnit;
  deviceMaker?: string | null;
  deviceModel?: string | null;
  notes?: string | null;
}

// ---------- admin ----------

/** One of the most logged drinks: aggregated over accounts, never whose. */
export interface AdminTopDrink {
  name: string;
  drinks: number;
  accounts: number;
}

export interface AdminProduct {
  ean: string;
  kind: CustomKind;
  name: string;
  sizeL: number;
  abv: number;
  kcal100: number | null;
  /** The account that added it no longer exists. */
  orphan: boolean;
  /** Who added it (null when orphaned): their handle, and their name, also when they aren't in AdminView.adders. */
  adderRef: string | null;
  adderName: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A user-added product with open "Ilmoita virheestä" reports, newest first. */
export interface AdminReportedProduct extends AdminProduct {
  reports: { message: string; createdAt: number }[];
}

/** POST /api/feedback: a problem or an idea for the admins, from the settings. */
export interface FeedbackRequest {
  kind: "problem" | "idea";
  /** At most 1,000 characters: 422 invalid_feedback otherwise. */
  message: string;
  /** The technical details as the form showed them, or null when the person left them out. */
  details: string | null;
}

/** GET /api/contact: how to reach the maintainer directly; null for what isn't configured. */
export interface SiteContact {
  email: string | null;
  /** A username, without the @. */
  telegram: string | null;
}

/** What someone sent with POST /api/feedback; never who. */
export interface AdminFeedback extends FeedbackRequest {
  id: number;
  createdAt: number;
}

/**
 * Someone who has added barcode products (or was verified). Verified adders have no limit on how
 * many they add; PUT /api/admin/adders/<ref> { trusted } changes it.
 */
export interface AdminAdder {
  /** Opaque handle, not the account id. */
  ref: string;
  /** Their Telegram name, and full name when known. */
  name: string;
  fullName: string | null;
  products: number;
  openReports: number;
  lastAddedAt: number | null;
  trusted: boolean;
}

/** An admin's restriction on an account (MeRestriction, with when it was set). */
export interface AdminRestriction {
  scope: RestrictionScope;
  /** Epoch ms; null until lifted. */
  until: number | null;
  createdAt: number;
}

/**
 * An account on the admin page, by an opaque handle (never the account id): from the
 * restrictions list, or found by a login with POST /api/admin/accounts/find.
 */
export interface AdminAccount {
  ref: string;
  name: string;
  fullName: string | null;
  /** The kinds of login it has. */
  logins: string[];
  /** Has a login in ADMIN_IDS: can't be restricted. */
  admin: boolean;
  restrictions: AdminRestriction[];
}

/** A web group on the admin page: found by a link, or one whose limit has been raised. Nothing of its members. */
export interface AdminGroup {
  id: string;
  name: string;
  memberCount: number;
  /** How many members it takes. */
  limit: number;
}

/**
 * POST /api/admin/groups/find: a link to the group's page or a pikakutsu. Errors: 422
 * invalid_group_link, 422 no_group_limit (a Telegram group or Discord server), 404 not_found.
 */
export interface AdminFindGroupRequest {
  link: string;
}

/** PUT /api/admin/groups/:group/limit: one of AdminView.bigGroups.limits, or null for the ordinary. */
export interface AdminGroupLimitRequest {
  limit: number | null;
}

/** POST /api/admin/accounts/find: a Telegram user id ("123456789"), or "discord:<user id>". Errors: 422 invalid_login, 404 not_found. */
export interface AdminFindAccountRequest {
  login: string;
}

/**
 * PUT /api/admin/accounts/<ref>/restrictions: sets (or replaces) the restriction for `scope`, for
 * `hours` (1–8760) or until lifted (null). The person is told by the bot. DELETE
 * /api/admin/accounts/<ref>/restrictions/<scope> lifts it. Errors: 404 not_found, 409 admin
 * (admins can't be restricted), 422 bad_request.
 */
export interface AdminRestrictRequest {
  scope: RestrictionScope;
  hours: number | null;
}

/**
 * Use of the Alkometriikka features, counted anonymously per day (no user, query or barcode).
 * `search` outcomes: found | none (a typed query in the Telegram menu or Discord text search) or chosen (a result picked from inline, autocomplete or the site). `barcode` outcomes: catalogue | custom | alko | unknown | gone |
 * alcohol_free | invalid | rate_limited | unavailable.
 */
export interface AdminFeatureUsage {
  rows: { feature: "search" | "barcode"; surface: "telegram" | "discord" | "web" | "inline"; outcome: string; total: number; last30: number; last7: number }[];
}

/**
 * The website installed as an app (PWA). What happened to the install prompt (#lib/app/install.svelte.ts):
 * `shown` (our popup appeared), `later` (closed with "Ei nyt"), `done` (closed with "Selvä" after
 * the steps of a browser that installs from its own menu: whether it was installed can't be seen),
 * `accepted` / `declined` (the browser's own install dialog after our button), `installed` (the
 * browser said the app was installed, however it was done; Chromium only).
 */
/**
 * POST /api/year/:year/event: the year review was opened, watched to its last card, or shared as a
 * picture. Counted per year and day without who; the browser sends each once per year (routes/year).
 * `group`: it was a group's review, counted apart and once per year whichever group it was.
 */
export const YEAR_REVIEW_EVENTS = ["opened", "finished", "shared"] as const;
export type YearReviewEvent = (typeof YEAR_REVIEW_EVENTS)[number];

export const APP_INSTALL_EVENTS = ["shown", "later", "done", "accepted", "declined", "installed"] as const;
export type AppInstallEvent = (typeof APP_INSTALL_EVENTS)[number];
/** Where the install was offered: the popup, Asetukset, or the browser's own menu or banner. */
export const APP_INSTALL_SOURCES = ["popup", "settings", "browser"] as const;
export type AppInstallSource = (typeof APP_INSTALL_SOURCES)[number];
/**
 * How this browser installs: `prompt` (its own dialog, Chromium), `ios` (Share → Lisää
 * Koti-valikkoon), `menu` (the browser's menu, Firefox on Android), `mac` (Safari: Arkisto → Lisää
 * Dockiin), `unknown`.
 */
export const APP_INSTALL_METHODS = ["prompt", "ios", "menu", "mac", "unknown"] as const;
export type AppInstallMethod = (typeof APP_INSTALL_METHODS)[number];

/** POST /api/app/install-event: counted per day, without who. */
export interface AppInstallEventRequest {
  event: AppInstallEvent;
  source: AppInstallSource;
  method: AppInstallMethod;
}

/** Use of /api/v1 by people's own scripts, counted per day without whose. */
export interface AdminApiUsage {
  /** Personal tokens that haven't expired. */
  tokens: number;
  /** Distinct accounts that have used a token they still have in the last 24 h, 7 and 30 days. */
  active1: number;
  active7: number;
  active30: number;
  /** `route`: its pattern without /api/v1. `refused30`: how many of the last 30 days' weren't done. */
  rows: { route: string; total: number; last30: number; last7: number; refused30: number }[];
}

/** The installed app in the admin page: accounts using it (sessions opened as the app) and the prompt's daily counts. */
export interface AdminAppUsage {
  /** Distinct accounts with a live session that has been opened as the installed app. */
  accounts: number;
  /** Distinct accounts that opened the installed app in the last 24 h, 7 and 30 days. */
  active1: number;
  active7: number;
  active30: number;
  rows: { event: AppInstallEvent; source: AppInstallSource; method: AppInstallMethod; total: number; last30: number; last7: number }[];
}

/**
 * One sign-in method: the accounts that have it, those that have no other, and those with a website
 * session signed in with it and used in the last 30 days (sessions signed out of are gone, so at least that many).
 */
export interface AdminLoginMethod {
  platform: string;
  count: number;
  only: number;
  web30: number;
}

/** Accounts per bot language; `none`: not chosen. */
export interface AdminLocaleCounts {
  fi: number;
  en: number;
  sv: number;
  none: number;
}

/** Where a group lives, in the order the admin page shows them. */
export const ADMIN_GROUP_KINDS = ["telegram", "discord", "web"] as const;
export type AdminGroupKind = (typeof ADMIN_GROUP_KINDS)[number];

/** What the trend charts count from rows with a time of their own, so by the hour at the finest. */
export const ADMIN_TIMED_TRENDS = ["drinks", "users", ...ADMIN_GROUP_KINDS] as const;
/** What is only counted per day, never when: by the day at the finest. */
export const ADMIN_DAILY_TRENDS = ["search", "barcode", "installShown", "installed", "api", "localUsed", "localStarted"] as const;
export type AdminTimedTrend = (typeof ADMIN_TIMED_TRENDS)[number];
export type AdminDailyTrend = (typeof ADMIN_DAILY_TRENDS)[number];
export type AdminTrendStep = "hour" | "day" | "week" | "month";

/** Counts of each step (Helsinki time): `at` is when the steps start, `end` when the last one ends. */
export interface AdminTrendCounts<K extends string> {
  step: AdminTrendStep;
  at: number[];
  end: number;
  counts: Record<K, number[]>;
}

/**
 * GET /api/admin/trends?from=&to= (ms): the admin page's trend charts over any range, in steps that fit
 * it (src/lib/trends.ts). Without `from`, everything since the first account. Totals without who.
 */
export interface AdminTrends {
  now: number;
  /** When the first account was made: there is nothing before it. */
  first: number;
  from: number;
  to: number;
  timed: AdminTrendCounts<AdminTimedTrend>;
  /** `localUsed` in steps longer than a day is the days' average: one browser counts again every day. */
  daily: AdminTrendCounts<AdminDailyTrend>;
}

/** After how many days from joining the growth tab asks whether people came back. */
export const GROWTH_DAYS = [7, 30, 60, 90] as const;
/** Shares of fewer than this aren't given: one person would swing them, and they could tell of someone. */
export const RATE_MIN = 5;

/**
 * How many of those it can be known of did something. `known`: their time to do it is over (0: not
 * yet known, never a zero). `active` is null when they are so few that a share would mislead, or tell of one person.
 */
export interface AdminRate {
  known: number;
  active: number | null;
}

/** Those who joined (or groups made) in the same week or month, and how many came back. */
export interface AdminCohort {
  /** When the week or month begins. */
  at: number;
  /** How many of them there still are. */
  n: number;
  /** Deleted since, as far as counted; 0 for weeks, of which it isn't known. */
  deleted: number;
  /** Active in the 30 days that begin so many days (GROWTH_DAYS) after joining. */
  days: AdminRate[];
  /** Active in each calendar month after it, up to the one under way (months only). Null: too few to tell. */
  months: (number | null)[];
}

/** The active ones of each calendar month: joined in it, active the month before too, or back after a pause. */
export interface AdminMonthSplit {
  at: number[];
  end: number;
  joined: number[];
  kept: number[];
  returned: number[];
}

/** What people and groups have in common on the growth tab. */
export interface AdminStaying {
  days: AdminRate[];
  /** Active in a later calendar month than the one they joined in; known once the first such month is over. */
  later: AdminRate;
  months: AdminCohort[];
  split: AdminMonthSplit;
  /** Active in the last 30 days; active before, quiet now; never active. */
  active: number;
  quiet: number;
  never: number;
  /** How many have been active in exactly 1, 2 and 3 calendar months, and in 4 or more. */
  activeMonths: [number, number, number, number];
  /** How many have come back after a pause of 30 days or more. */
  returned: number;
}

export interface AdminGrowthPeriod {
  accounts: number;
  active: number;
  drinks: number;
  /** People's evenings with a drink, added up. */
  evenings: number;
  groups: number;
}

/** How a kind of newcomers has stayed. */
export interface AdminOrigin {
  by: "login" | "import" | "group";
  /** The login's platform, or "yes" / "no". */
  key: string;
  n: number;
  /** How many have logged a drink. */
  logged: number;
  days: AdminRate[];
  later: AdminRate;
}

/** A group many joined Bläkkiskili for: no name, as admins don't see those. */
export interface AdminBringer {
  kind: AdminGroupKind;
  /** When the month it was created in began: with the platform and size, the day could tell which group it is. */
  created: number;
  members: number;
  brought: number;
  /** Of those it brought, active in the 30 days beginning a week after joining. */
  stayed: AdminRate;
  /** The day enough of them have had that time for a share; null when it has brought too few. */
  knownFrom: number | null;
}

/**
 * GET /api/admin/growth?from=&to= (ms): whether people and groups stay (src/lib/growth.ts has the
 * definitions). Active is having logged a drink since joining, never merely opening something. Totals without who.
 */
export interface AdminGrowth {
  now: number;
  /** When the numbers were read from the database: they are kept a while. */
  asOf: number;
  /** The day the first account joined. */
  first: number;
  accounts: number;
  drinks: number;
  /** Drinks from before their account joined (brought from the original bot): in no other number here. */
  drinksBefore: number;
  active: { day: number; week: number; month: number };
  /** New accounts in the last so many days, and in as many before them (null: from before the start). */
  rolling: { days: number; n: number; before: number | null }[];
  /** The range asked for up to today, and as many days before it (null: from before the start). */
  period: { days: number; now: AdminGrowthPeriod; before: AdminGrowthPeriod | null };
  /** In steps of a day at the finest. `day` is the days' average; `accounts`, `week`, `month` and `groups` are as each step ended. */
  series: AdminTrendCounts<"accounts" | "joined" | "drinks" | "day" | "week" | "month" | "groups">;
  people: AdminStaying & { weeks: AdminCohort[] };
  groups: AdminStaying & {
    total: number;
    active7: number;
    /** Members with a drink on an active group's active nights in the last 30 days, on average; null without any. */
    membersPerActive: number | null;
    /** Groups used themselves (group_use_nights), since the first such night there is; null before any. */
    used: { since: number; last7: number; last30: number; months2: number } | null;
  };
  origins: AdminOrigin[];
  bringers: AdminBringer[];
}

/** GET /api/admin: only for sessions signed in with a Telegram account in ADMIN_IDS. */
export interface AdminView {
  now: number;
  bot: {
    users: number;
    usersByLocale: AdminLocaleCounts;
    newUsers7: number;
    newUsers30: number;
    activeUsers7: number;
    activeUsers14: number;
    activeUsers30: number;
    groups: number;
    telegramGroups: number;
    discordGroups: number;
    activeGroups7: number;
    activeGroups14: number;
    activeGroups30: number;
    groupMembers: number;
    drinks: number;
    drinks7: number;
    drinks30: number;
    drinks24h: number;
    favorites: number;
    /** Calibrate's breathalyzer readings, and the accounts that have any: counts only, never the readings. */
    calibrationReadings: number;
    calibrationAccounts: number;
    alcoholGrams: number;
    /** The most common first. An account with several methods is in each one's `count`. */
    identityPlatforms: AdminLoginMethod[];
    dailyActivity: { day: string; drinks: number; newUsers: number; newGroups: Record<AdminGroupKind, number> }[];
    hourlyActivity: { hour: string; drinks: number; newUsers: number }[];
    commandUsage: { name: string; count: number }[];
    distributions: {
      drinksPerActiveUser30: { average: number; median: number; sampleSize: number };
      membersPerGroup: { average: number; median: number; sampleSize: number };
    };
    /** The ten largest all-time drink counts of one account, largest first, as in /admin_stats. No names: admins don't see who drinks how much. */
    top: number[];
    /**
     * The most logged drinks, in the last 30 days and all time: names (sizes merged, as in
     * /yhteenveto) with how often and by how many accounts. Only names at least `minAccounts`
     * accounts have logged, so nothing one person typed shows; never who.
     */
    topDrinks: { minAccounts: number; last30: AdminTopDrink[]; total: AdminTopDrink[] };
  };
  web: {
    /** Live sessions, and the distinct accounts behind them. */
    sessions: number;
    accounts: number;
    /** Accounts that used the site in the last 24 hours. */
    activeAccounts1: number;
    activeAccounts7: number;
    activeAccounts30: number;
    sessions7: number;
    sessions30: number;
    /** Open live-update streams right now (pages and event screens). */
    liveViewers: number;
    webGroups: number;
    webGroups30: number;
    screenLinks: number;
    screenLinks30: number;
    activeJams: number;
  };
  catalogue: { ready: boolean; drinks: number };
  alkometriikka: AdminFeatureUsage;
  app: AdminAppUsage;
  api: AdminApiUsage;
  /** Real visitors' loading times over the last 30 days; only what has been measured. */
  pageSpeed: AdminPageSpeed[];
  /** Where new people came from; only sources with any count. */
  signupSources: AdminSignupSource[];
  /** The website used without an account. */
  localAccounts: AdminLocalAccounts;
  /** The year review, per year reviewed (newest first): browsers that opened it, reached its last card and shared it. Totals without who. */
  yearReview: { year: number; opened: number; finished: number; shared: number }[];
  /** The same of the groups' year reviews, all groups together. */
  groupYearReview: AdminView["yearReview"];
  /**
   * Published announcements, newest first: the first line of each, the accounts registered before
   * it (`eligible`) and how many of them have been served it on any channel (`seen`).
   */
  announcements: { publishedAt: number; title: string; push: boolean; eligible: number; seen: number }[];
  customProducts: { total: number; items: AdminProduct[] };
  /** Products users have reported; cleared with DELETE /api/admin/products/<ean>/reports. */
  reported: AdminReportedProduct[];
  /** Problems and ideas people have sent, newest first; handled with DELETE /api/admin/feedback/<id>. */
  feedback: AdminFeedback[];
  /**
   * The people who add products, most products first: only those near the limit (at least
   * `shownFrom` products), and the verified. `limit` is what the unverified may add.
   */
  adders: { limit: number; shownFrom: number; items: AdminAdder[] };
  /** Accounts with restrictions in force, the most recently restricted first. */
  restricted: AdminAccount[];
  /** Web groups whose member limit has been raised, what it can be raised to, and the ordinary one. */
  bigGroups: { ordinary: number; limits: number[]; items: AdminGroup[] };
}

export interface ApiError {
  error: string;
}


/**
 * POST /api/client-errors: an error the website hit in the browser (web/src/lib/app/errorreport.ts),
 * for the admins. Nothing that identifies the person: no address, account or session.
 */
export interface ClientErrorReport {
  name: string;
  message: string;
  /** Places in our own scripts, "/_app/immutable/…js:line:col", innermost first. */
  frames: string[];
  /** SvelteKit's route id ("/groups/[id]"), not the address. */
  route: string | null;
}

/** GET /api/account/old-drinks: what each age would delete now. */
export interface OldDrinksView {
  months: OldDrinksMonths | null;
  due: (OldDrinksCounts & { months: OldDrinksMonths })[];
}

/** PUT /api/account/old-drinks: the age chosen, and what it deleted at once. */
export interface OldDrinksResult {
  months: OldDrinksMonths | null;
  deleted: OldDrinksCounts;
}

/** GET /api/admin/load: how the bots and the site have been doing (src/ops/loadhistory.ts). */
export interface AdminLoadView {
  now: number;
  /** The length of a period, and how long they are kept. */
  everyMs: number;
  keepMs: number;
  /** Oldest first. A gap in them is time the bot was down. */
  samples: AdminLoadSample[];
  /** The period under way, not among `samples`. */
  current: AdminLoadSample;
  /** Routes that failed, were refused or were slow in all that time, the worst first. */
  routes: AdminLoadRoute[];
  jobs: AdminJob[];
  /** When the latest backup snapshot was written; null when there is none. */
  snapshotAt: number | null;
}

/**
 * GET /api/admin/load/now: the numbers at this moment, asked every few seconds while the tab is open.
 * The processor's come as counters that only grow, and the page takes the use from two answers
 * (web/src/lib/loadnow.ts): the server neither waits to measure nor remembers who is looking.
 */
export interface AdminLoadNow {
  /** When the process started: the counters begin again there. */
  startedAt: number;
  /** A clock for the counters, which setting the time doesn't move, and the bot's processor time. */
  clockMs: number;
  botCpuMs: number;
  /** The whole server's processor time, in the system's own units; null: can't be read here. */
  cpu: { busy: number; total: number } | null;
  load: number | null;
  rssMb: number;
  limitMb: number | null;
  streams: number;
}

/** Milliseconds. */
export interface LoadSpread {
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** What is timed and counted (src/ops/load.ts tells what each is). */
export type LoadWork = "request" | "board" | "page" | "picture" | "telegram" | "telegramApi" | "discord" | "discordWork";
export type LoadCounted = "errors" | "telegramFailed";

export interface AdminLoadSample {
  /** When the period ended, and its length: shorter than usual for the one under way. */
  at: number;
  ms: number;
  /** When the process started: changes at a restart. */
  startedAt: number;
  /** API requests, and of them those refused as too many (429) and those that failed (500-599). */
  requests: number;
  refused: number;
  failed: number;
  /** Live streams open at the end, and those given up on in the period. */
  streams: number;
  stalled: number;
  /** How late the event loop was; null when it isn't watched. */
  loopMs: LoadSpread | null;
  /** Only what there was in the period. */
  workMs: Partial<Record<LoadWork, LoadSpread & { n: number }>>;
  counts: Partial<Record<LoadCounted, number>>;
  machine: AdminMachine;
}

/** The server and the bot's process (src/ops/machine.ts). null: can't be read here. Percentages are averages over the period. */
export interface AdminMachine {
  /** The bot's share of one processor. */
  botCpu: number;
  /** The whole server's processors: in use, taken by the provider's other customers, waiting for the disk. */
  cpu: number | null;
  steal: number | null;
  iowait: number | null;
  /** Load average over a minute. */
  load: number | null;
  rssMb: number;
  heapMb: number;
  /** The container's memory with its files' cache, and the limit it is killed at. */
  containerMb: number | null;
  limitMb: number | null;
  /** Out-of-memory kills in this container. */
  oomKills: number | null;
  diskFreeMb: number | null;
  /** Percent. */
  diskUsed: number | null;
  dbMb: number | null;
  walMb: number | null;
}

export interface AdminLoadRoute {
  /** A pattern, as "GET /api/groups/:group". */
  route: string;
  failed: number;
  refused: number;
  slow: number;
  /** Of the slow ones. */
  maxMs: number;
}

/** A job of src/ops/scheduler.ts since the start. */
export interface AdminJob {
  name: string;
  everyMs: number;
  runs: number;
  failures: number;
  /** The latest run's start; null before the first. */
  lastAt: number | null;
  lastMs: number | null;
  lastFailed: boolean;
  running: boolean;
}
