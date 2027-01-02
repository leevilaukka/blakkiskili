// Typed client for the bot's JSON API (src/server/app.ts). Same origin, so the session cookie goes
// along by itself; state-changing calls also send the custom header the server requires (a
// cross-site form can't), and the browser adds the Origin header on its own.

import type {
  HangoverRating,
  MixRequest,
  AppInstallEventRequest,
  BacModelChoice,
  Config,
  CreateApiTokenRequest,
  CustomProductRequest,
  FeedbackRequest,
  DocPage,
  Locale,
  Me,
  Dashboard,
  DrinkItem,
  DrinkLog,
  Favorites,
  Mixes,
  ImportOutcome,
  ImportZipOutcome,
  AssignableRole,
  GroupEvent,
  GroupNote,
  LogDrinkRequest,
  LoginPlatform,
  PushRenewRequest,
  PushSubscriptionRequest,
  RestrictionScope,
  ScreenLook,
  ScreenPresence,
  ServingDrink,
  SignupRequest,
  SignupSource,
  SignupSourceRequest,
  TelegramReturn,
  LocalAccountEventRequest,
  LocalImportRequest,
  ObservationRequest,
  YearReviewEvent,
  StartJamRequest,
  UpdateJamRequest,
} from "#shared/api.ts";
import type { CallArgs, CallResult, EndpointKey, Endpoints } from "#shared/endpoints.ts";
import { createSignOut } from "./auth/signout-core.ts";
import { localApi } from "./local/backend.ts";
import { LocalError } from "./local/core.ts";
import { session } from "./session.svelte.ts";
import { T } from "./i18n.svelte.ts";

/** What a visit to a login's page is for: signing in, adding the login to the account, or confirming with it (#lib/auth/stepup.svelte.ts). */
export type LoginPurpose = "login" | "link" | "confirm";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/**
 * The error of a failed response. A 502–504 without our JSON body is Cloudflare's own page while
 * the bot is down or restarting, so it reads as a lost connection, not as a failed request.
 */
export async function responseError(res: Response): Promise<ApiError> {
  const data = await res.json().catch(() => null);
  if (typeof data?.error === "string") return new ApiError(res.status, data.error);
  return new ApiError(res.status, res.status >= 502 && res.status <= 504 ? "network" : "error");
}

/** Asks the person to confirm with a login; set by #lib/auth/stepup.svelte.ts, which imports this module. */
let confirmLogin: ((passkeyOnly: boolean) => Promise<boolean>) | null = null;
export const onConfirmNeeded = (ask: typeof confirmLogin) => void (confirmLogin = ask);

/** `go`'s answer; when the server first wants a confirmation of who is asking, asks for it and goes again. */
export async function fetchConfirmed(go: () => Promise<Response>): Promise<Response> {
  const res = await go();
  if (res.status !== 403 || !confirmLogin) return res;
  const error = (await res.clone().json().catch(() => null))?.error;
  if (error !== "confirm_needed" && error !== "passkey_needed") return res;
  return (await confirmLogin(error === "passkey_needed")) ? go() : res;
}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, quiet = false): Promise<T> {
  const go = () =>
    fetch(path, {
      method,
      signal,
      credentials: "same-origin",
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(method === "GET" ? {} : { "x-kili": "1" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const res = await (quiet ? go() : fetchConfirmed(go));
  if (!res.ok) throw await responseError(res);
  return (await res.json().catch(() => ({}))) as T;
}

/** The server can't be reached or can't answer now; not an answer about the request itself. */
export const unreachable = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429;

/** No answer in this time: what this device knows is shown instead (weak wifi may leave a request hanging for minutes). */
export const PATIENCE_MS = 5_000;
/** The same at the start, when there is nothing on screen yet. */
export const START_MS = 3_000;

/** What this device can answer itself while the server can't be reached; set by #lib/offline/offline.ts, which imports this module. */
interface Kept {
  dashboard(): Promise<Dashboard | null>;
  favorites(): Favorites | null;
  mixes(): Mixes | null;
  lastDrink(): { drink: DrinkItem | null } | null;
}
let kept: Kept | null = null;
export const onUnreachable = (answers: Kept) => void (kept = answers);

/** The server's answer, or this device's when none comes in PATIENCE_MS or the server is out of reach; at once while the site is open from its copy. */
async function orKept<T>(ask: Promise<T>, own: (k: Kept) => T | null | Promise<T | null>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<"slow">((resolve) => (timer = setTimeout(() => resolve("slow"), session.unconfirmed ? 0 : PATIENCE_MS)));
  try {
    const first = await Promise.race([ask, slow]);
    if (first !== "slow") return first as T;
    return (kept && (await own(kept))) ?? (await ask);
  } catch (e) {
    const answer = kept && unreachable(e) ? await own(kept) : null;
    if (answer === null) throw e;
    return answer;
  } finally {
    clearTimeout(timer);
  }
}

/** POST of a raw text body (an imported CSV file). */
async function postText<T>(path: string, text: string): Promise<T> {
  const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "text/csv", "x-kili": "1" }, body: text });
  if (!res.ok) throw await responseError(res);
  return (await res.json().catch(() => ({}))) as T;
}

/** POST of a file as it is (an imported zip). */
async function postFile<T>(path: string, file: Blob): Promise<T> {
  const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/zip", "x-kili": "1" }, body: file });
  if (!res.ok) throw await responseError(res);
  return (await res.json().catch(() => ({}))) as T;
}

interface CallOptions {
  signal?: AbortSignal;
  quiet?: boolean;
}

/**
 * A call through the endpoint table (#shared/endpoints.ts): the path, its parameters, the body and
 * the answer are typed together. A body-less POST, PUT or PATCH sends `{}`, as the server expects JSON.
 * `quiet`: what the page asks by itself on a timer fails instead of asking the person to confirm.
 * `signal`: the outbox aborts a send that gets no answer in time (#lib/drinks/outbox-core.ts).
 */
function call<K extends EndpointKey>(key: K, ...[args]: {} extends CallArgs<K> ? [args?: CallArgs<K> & CallOptions] : [args: CallArgs<K> & CallOptions]): Promise<CallResult<K>> {
  const { params, query, body, signal, quiet } = (args ?? {}) as { params?: Record<string, string | number>; query?: Record<string, unknown>; body?: unknown } & CallOptions;
  const [method, template] = key.split(" ") as [string, string];
  const path = template.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(String(params?.[name])));
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== "") search.set(k, String(v));
  const url = search.size ? `${path}?${search}` : path;
  return request(method, url, body === undefined && method !== "GET" && method !== "DELETE" ? {} : body, signal, quiet);
}

/** GET /api/config's answer as the server wrote it into the page (static.ts, `withConfig`); null in `vite dev`, which has no such server. */
export const configInPage: Config | null = (() => {
  try {
    return JSON.parse(document.getElementById("kili-config")?.textContent || "null");
  } catch {
    return null;
  }
})();

// The same for everyone and fixed until a deploy (which the update banner tells of), and several
// pages ask for it: one answer per page load, asked again only after a failure.
let config: Promise<Config> | null = configInPage && Promise.resolve(configInPage);

/**
 * The page load's first GET /api/me, which app.html's inline script sent while the app's code was
 * still loading; asked now when it didn't. Only for that first question: anything that signs in
 * asks again with `api.me()`.
 */
export async function meAtStart(): Promise<Me> {
  const early = (window as Window & { kiliMe?: Promise<Response | null> }).kiliMe;
  const res = await early;
  if (!res) return api.me();
  if (!res.ok) throw await responseError(res);
  return res.json();
}

/** A sign-out that waits for a connection (#lib/auth/signout-core.ts); each attempt gives up in PATIENCE_MS. */
export const signOut = createSignOut(() => call("POST /api/auth/logout", { signal: AbortSignal.timeout(PATIENCE_MS) }), unreachable);

/** For every call that signs in: a sign-out still waiting goes first, or it would end the new session later. */
async function signedOutFirst<T>(go: () => Promise<T>): Promise<T> {
  if (!(await signOut.finish())) throw new ApiError(0, "network");
  return go();
}

const server = {
  config: () => (config ??= call("GET /api/config").catch((e) => ((config = null), Promise.reject(e)))),
  docs: (page: DocPage, locale: Locale) => call("GET /api/docs/:page", { params: { page }, query: { lang: locale } }),
  favorites: () => orKept(call("GET /api/favorites"), (k) => k.favorites()),
  pinFavorite: (drinkId: number) => call("POST /api/favorites", { body: { drinkId } }),
  unpinFavorite: (id: number) => call("DELETE /api/favorites/:id", { params: { id } }),
  mixes: () => orKept(call("GET /api/mixes"), (k) => k.mixes()),
  addMix: (body: MixRequest) => call("POST /api/mixes", { body }),
  updateMix: (id: number, body: MixRequest) => call("PUT /api/mixes/:id", { params: { id }, body }),
  deleteMix: (id: number) => call("DELETE /api/mixes/:id", { params: { id } }),
  /** The morning after (routes/hangovers); accounts only, as Calibrate. */
  hangovers: () => call("GET /api/hangovers"),
  hangoverPrompt: () => call("GET /api/hangovers/prompt"),
  hangoverRatings: () => call("GET /api/hangovers/ratings"),
  rateNight: (night: string, rating: HangoverRating) => call("PUT /api/hangovers/:night", { params: { night }, body: { rating } }),
  unrateNight: (night: string) => call("DELETE /api/hangovers/:night", { params: { night } }),
  importFile: (text: string) => postText<ImportOutcome>("/api/account/import", text),
  importZip: (file: Blob) => postFile<ImportZipOutcome>("/api/account/import-zip", file),
  deleteAccount: () => call("DELETE /api/account", { body: { confirm: true } }),
  me: (signal?: AbortSignal) => call("GET /api/me", { signal }),
  oldDrinks: () => call("GET /api/account/old-drinks"),
  setOldDrinks: (months: Endpoints["PUT /api/account/old-drinks"]["body"]["months"]) => call("PUT /api/account/old-drinks", { body: { months } }),
  patchMe: (body: Endpoints["PATCH /api/me"]["body"]) => call("PATCH /api/me", { body }),
  dashboard: () => orKept(call("GET /api/dashboard"), (k) => k.dashboard()),
  /** What this browser keeps to work without a connection (#lib/offline/). */
  offline: (signal?: AbortSignal) => call("GET /api/offline", { signal }),
  /** The year review (routes/year). */
  year: (year: number) => call("GET /api/year/:year", { params: { year } }),
  /** The year review's counts (opened, finished, shared): to the server for local accounts too. */
  yearEvent: (year: number, event: YearReviewEvent, group = false) => call("POST /api/year/:year/event", { params: { year }, body: { event, ...(group && { group }) } }),
  products: (q: string) => call("GET /api/products", { query: { q } }),
  /** One drink by its number (a shared link, routes/share). */
  product: (id: string) => call("GET /api/products/:id", { params: { id } }),
  barcode: (ean: string) => call("GET /api/barcodes/:ean", { params: { ean } }),
  saveCustomProduct: (ean: string, body: CustomProductRequest) => call("PUT /api/barcodes/:ean/product", { params: { ean }, body }),
  deleteCustomProduct: (ean: string) => call("DELETE /api/barcodes/:ean/product", { params: { ean } }),
  /** "Ilmoita virheestä" on a user-added product. */
  reportCustomProduct: (ean: string, message: string) => call("POST /api/barcodes/:ean/report", { params: { ean }, body: { message } }),
  /** `signal`: the outbox aborts a send that gets no answer in time (#lib/drinks/outbox-core.ts). */
  log: (body: LogDrinkRequest, signal?: AbortSignal) => call("POST /api/drinks", { body, signal }),
  /** Deletes the drink logged under the outbox's `key`, if one was. */
  unlog: (key: string, owner: string, signal?: AbortSignal) => call("DELETE /api/drinks/key/:key", { params: { key }, query: { owner }, signal }),
  /** The logbook; see DrinkLog for the parameters. */
  drinks: (query: Endpoints["GET /api/drinks"]["query"]) => call("GET /api/drinks", { query }),
  /** The estimate over a past session, first to last drink (epoch ms). */
  sessionChart: (from: number, to: number) => call("GET /api/drinks/chart", { query: { from, to } }),
  lastDrink: () => orKept(call("GET /api/drinks/last"), (k) => k.lastDrink()),
  undo: () => call("POST /api/drinks/undo"),
  /** Another time for a logged drink. */
  moveDrink: (id: number, at: number) => call("PATCH /api/drinks/:id", { params: { id }, body: { at } }),
  remove: (id: number) => call("DELETE /api/drinks/:id", { params: { id } }),
  /** A visit to Telegram's login page: the state it must come back with (#lib/auth/logins.ts goToTelegram). */
  telegramStart: (purpose: LoginPurpose) =>
    signedOutFirst(() => call(({ login: "POST /api/auth/telegram/start", link: "POST /api/auth/telegram/link/start", confirm: "POST /api/auth/confirm/telegram/start" } as const)[purpose])),
  confirmInfo: () => call("GET /api/auth/confirm"),
  confirmTelegram: (body: TelegramReturn) => call("POST /api/auth/confirm/telegram", { body }),
  confirmPasskeyOptions: () => call("POST /api/auth/confirm/passkey/options"),
  confirmPasskey: (response: unknown) => call("POST /api/auth/confirm/passkey", { body: { response } }),
  signInWithTelegram: (body: TelegramReturn) => signedOutFirst(() => call("POST /api/auth/telegram", { body })),
  /** The Mini App's launch data (#lib/app/miniapp.ts). */
  signInWithMiniApp: (initData: string) => signedOutFirst(() => call("POST /api/auth/telegram/miniapp", { body: { initData } })),
  /** Whose account a /web link signs in to; the link stays unused. */
  linkInfo: (token: string) => call("POST /api/auth/link/info", { body: { token } }),
  signInWithLink: (token: string) => signedOutFirst(() => call("POST /api/auth/link", { body: { token } })),
  logoutEverywhere: () => call("POST /api/auth/logout-all"),
  sessions: () => call("GET /api/auth/sessions"),

  // Sign-in methods besides Telegram (#lib/auth/logins.ts drives them) and the account's logins.
  oauthStart: (platform: "discord" | "google" | "microsoft" | "github", purpose: LoginPurpose, source?: SignupSource) => signedOutFirst(() => call("POST /api/auth/:platform/:action", { params: { platform, action: purpose === "login" ? "start" : purpose }, body: { source } })),
  /** The sign-up waiting for this browser; `name` is the platform's, which the account takes (Telegram). */
  signupInfo: () => call("GET /api/auth/signup"),
  signup: (body: SignupRequest) => signedOutFirst(() => call("POST /api/auth/signup", { body })),
  /** Came through a known link (#lib/auth/signupsource.ts): counted per day, without who. */
  countLocal: (event: LocalAccountEventRequest["event"]) => call("POST /api/local-account/event", { body: { event } }),
  countSource: (body: SignupSourceRequest) => call("POST /api/signup-source", { body }),
  logins: () => call("GET /api/auth/logins"),
  removeLogin: (platform: LoginPlatform) => call("DELETE /api/auth/logins/:platform", { params: { platform } }),
  linkTelegram: (body: TelegramReturn) => call("POST /api/auth/telegram/link", { body }),
  passkeyLoginOptions: () => call("POST /api/auth/passkey/login/options"),
  passkeyLogin: (response: unknown) => signedOutFirst(() => call("POST /api/auth/passkey/login", { body: { response } })),
  passkeySignupOptions: (name: string, invite?: string) => call("POST /api/auth/passkey/signup/options", { body: { name, invite } }),
  passkeyAddOptions: () => call("POST /api/auth/passkey/add/options"),
  passkeyAdd: (response: unknown) => call("POST /api/auth/passkey/add", { body: { response } }),
  removePasskey: (id: string) => call("DELETE /api/auth/passkeys/:id", { params: { id } }),

  // Web Push (Settings): the key to subscribe with, then the browser's subscription.
  pushKey: () => call("GET /api/push/key"),
  pushSubscribe: (body: PushSubscriptionRequest) => call("POST /api/push/subscribe", { body }),
  /** Sent by the browser itself (#lib/app/push.ts), so it never asks the person anything. */
  pushRenew: (body: PushRenewRequest) => call("POST /api/push/renew", { body, quiet: true }),
  pushUnsubscribe: (endpoint: string) => call("POST /api/push/unsubscribe", { body: { endpoint } }),

  // Announcements (the banner): unseen ones, and dismissing them so the bot doesn't repeat them.
  announcements: () => call("GET /api/announcements"),
  markAnnouncementsSeen: () => call("POST /api/announcements/seen"),

  // The site installed as an app (#lib/app/install.svelte.ts): this session runs in the app's window,
  // and what came of the install prompt (counted per day, without who).
  appOpened: () => call("POST /api/app/opened"),
  appInstallEvent: (body: AppInstallEventRequest) => call("POST /api/app/install-event", { body }),

  /** How to reach the maintainer directly, and a problem or an idea for the admins (Settings). */
  contact: () => call("GET /api/contact"),
  sendFeedback: (body: FeedbackRequest) => call("POST /api/feedback", { body }),

  admin: () => call("GET /api/admin"),
  adminTrends: (query: Endpoints["GET /api/admin/trends"]["query"]) => call("GET /api/admin/trends", { query }),
  adminGrowth: (query: Endpoints["GET /api/admin/growth"]["query"]) => call("GET /api/admin/growth", { query }),
  adminLoad: () => call("GET /api/admin/load"),
  adminLoadNow: (signal: AbortSignal) => call("GET /api/admin/load/now", { quiet: true, signal }),
  adminEditProduct: (ean: string, body: CustomProductRequest) => call("PUT /api/admin/products/:ean", { params: { ean }, body }),
  adminDeleteProduct: (ean: string) => call("DELETE /api/admin/products/:ean", { params: { ean } }),
  adminClearReports: (ean: string) => call("DELETE /api/admin/products/:ean/reports", { params: { ean } }),
  adminClearFeedback: (id: number) => call("DELETE /api/admin/feedback/:id", { params: { id } }),
  adminTrustAdder: (ref: string, trusted: boolean) => call("PUT /api/admin/adders/:ref", { params: { ref }, body: { trusted } }),
  adminFindGroup: (link: string) => call("POST /api/admin/groups/find", { body: { link } }),
  adminGroupLimit: (group: string, limit: number | null) => call("PUT /api/admin/groups/:group/limit", { params: { group }, body: { limit } }),
  adminFindAccount: (login: string) => call("POST /api/admin/accounts/find", { body: { login } }),
  adminRestrict: (ref: string, scope: RestrictionScope, hours: number | null) => call("PUT /api/admin/accounts/:ref/restrictions", { params: { ref }, body: { scope, hours } }),
  adminLift: (ref: string, scope: RestrictionScope) => call("DELETE /api/admin/accounts/:ref/restrictions/:scope", { params: { ref, scope } }),

  groups: () => call("GET /api/groups"),
  createGroup: (name: string) => call("POST /api/groups", { body: { name } }),
  joinGroup: (code: string) => call("POST /api/groups/join", { body: { code } }),
  group: (id: string) => call("GET /api/groups/:id", { params: { id } }),
  /** The group's year review (routes/groups/[id]/year). */
  groupYear: (id: string, year: number) => call("GET /api/groups/:id/year/:year", { params: { id, year } }),
  /** Last night in the group, on the morning after. */
  groupNight: (id: string) => call("GET /api/groups/:id/night", { params: { id } }),
  setGroupNote: (id: string, body: GroupNote) => call("PUT /api/groups/:id/note", { params: { id }, body }),
  /** The group's event and its recap (routes/groups/[id]/event). */
  groupEvent: (id: string) => call("GET /api/groups/:id/event", { params: { id } }),
  setGroupEvent: (id: string, body: GroupEvent) => call("PUT /api/groups/:id/event", { params: { id }, body }),
  removeGroupEvent: (id: string) => call("DELETE /api/groups/:id/event", { params: { id } }),
  groupJoinPreview: (id: string) => call("GET /api/groups/:id/join", { params: { id } }),
  joinGroupHere: (id: string) => call("POST /api/groups/:id/join", { params: { id } }),
  renameGroup: (id: string, name: string) => call("PATCH /api/groups/:id", { params: { id }, body: { name } }),
  setScreenPresence: (id: string, screen: ScreenPresence) => call("PATCH /api/groups/:id/me", { params: { id }, body: { screen } }),
  /** The account's own order of its groups list. */
  orderGroups: (ids: string[]) => call("PUT /api/groups/order", { body: { ids } }),
  leaveGroup: (id: string) => call("POST /api/groups/:id/leave", { params: { id } }),
  deleteGroup: (id: string) => call("DELETE /api/groups/:id", { params: { id } }),
  removeMember: (id: string, ref: string) => call("DELETE /api/groups/:id/members/:ref", { params: { id, ref } }),
  setMemberRole: (id: string, ref: string, role: AssignableRole) => call("PATCH /api/groups/:id/members/:ref", { params: { id, ref }, body: { role } }),
  startJam: (id: string, body: StartJamRequest) => call("POST /api/groups/:id/jams", { params: { id }, body }),
  updateJam: (id: string, ref: string, body: UpdateJamRequest) => call("PATCH /api/groups/:id/jams/:ref", { params: { id, ref }, body }),
  endJam: (id: string, ref: string) => call("DELETE /api/groups/:id/jams/:ref", { params: { id, ref } }),
  jamPreview: (code: string) => call("POST /api/jam/preview", { body: { code } }),
  jamJoin: (code: string) => call("POST /api/jam/join", { body: { code } }),
  createInvite: (id: string) => call("POST /api/groups/:id/invite", { params: { id } }),
  revokeInvite: (id: string) => call("DELETE /api/groups/:id/invite", { params: { id } }),
  /** The bot prepares the jam's invite as a Telegram message (the Mini App's "Jaa Telegramiin"). */
  prepareJamShare: (id: string, ref: string) => call("POST /api/groups/:id/jams/:ref/share", { params: { id, ref } }),
  /** The bot prepares a chart (`…/chart/share`) as a Telegram photo message (the Mini App's "Jaa kuvana"). */
  prepareChartShare: (path: string) => request<{ id: string }>("POST", path),
  /** A file a GET path serves, held for Telegram's downloader (the Mini App, #lib/app/download.ts). */
  downloadLink: (path: string) => request<{ url: string; fileName: string }>("POST", path),
  createGroupScreen: (id: string, body: { hours: number; cast?: true; invite?: string }) => call("POST /api/groups/:id/screens", { params: { id }, body }),
  setScreenInvite: (id: string, ref: string, invite: string | null) => call("PATCH /api/groups/:id/screens/:ref", { params: { id, ref }, body: { invite } }),
  setScreenLook: (id: string, ref: string, look: Partial<ScreenLook>) => call("PATCH /api/groups/:id/screens/:ref/look", { params: { id, ref }, body: look }),
  revokeGroupScreen: (id: string, ref: string) => call("DELETE /api/groups/:id/screens/:ref", { params: { id, ref } }),

  myScreens: () => call("GET /api/screens"),
  createMyScreen: (hours: number) => call("POST /api/screens", { body: { hours } }),
  revokeMyScreen: (ref: string) => call("DELETE /api/screens/:ref", { params: { ref } }),

  openScreen: (token: string) => call("POST /api/screen/open", { body: { token } }),
  screen: () => call("GET /api/screen"),

  // Calibrate: breathalyzer measurements, and the separate research opt-in. No local-account version.
  calibration: () => call("GET /api/calibration"),
  addObservation: (body: ObservationRequest) => call("POST /api/calibration", { body }),
  updateObservation: (id: number, body: ObservationRequest) => call("PUT /api/calibration/:id", { params: { id }, body }),
  deleteObservation: (id: number) => call("DELETE /api/calibration/:id", { params: { id } }),
  deleteAllObservations: () => call("DELETE /api/calibration", { body: { confirm: true } }),
  chooseModel: (model: BacModelChoice, anyway = false) => call("PUT /api/calibration/model", { body: { model, anyway } }),
  researchConsent: (consent: boolean, version?: string) => call("PUT /api/research/consent", { body: { consent, version } }),

  // Personal API tokens (Settings).
  apiTokens: () => call("GET /api/account/tokens"),
  createApiToken: (body: CreateApiTokenRequest) => call("POST /api/account/tokens", { body }),
  revokeApiToken: (ref: string) => call("DELETE /api/account/tokens/:ref", { params: { ref } }),

  /** A local account's data joining the signed-in account (#lib/local/migrate.ts). */
  localImport: (body: LocalImportRequest) => call("POST /api/account/local-import", { body }),
};

// ---------- Local accounts ----------

const local = localApi((id, key) => request<ServingDrink>("GET", `/api/products/${encodeURIComponent(id)}/servings/${encodeURIComponent(key)}`));

/** Calls that go to the server for a local account too: nothing personal in them. */
const ALWAYS_SERVER = new Set<string>([
  "config", "contact", "docs", "products", "product", "oauthStart", "signupInfo", "signup", "passkeyLoginOptions", "passkeyLogin",
  "passkeySignupOptions", "signInWithTelegram", "appInstallEvent", "yearEvent", "countSource", "countLocal", "signInWithMiniApp", "linkInfo", "signInWithLink", "openScreen", "screen", "jamPreview",
]);

type Fn = (...args: never[]) => Promise<unknown>;

/**
 * The API as the pages use it. While a local account is in use, its own calls are answered in the
 * browser (#lib/local/backend.ts) and the rest, which need an account on the server (groups, screen
 * links…), fail with "local_only"; errorText says how to move online.
 */
function withLocal<T extends Record<string, Fn>>(calls: T): T {
  const localCalls = local as unknown as Record<string, Fn>;
  return Object.fromEntries(
    Object.entries(calls).map(([name, call]) => [
      name,
      (...args: never[]) => {
        if (!session.local || ALWAYS_SERVER.has(name)) return call(...args);
        const own = localCalls[name];
        if (!own) return Promise.reject(new ApiError(409, "local_only"));
        return own(...args).catch((e: unknown) => {
          if (e instanceof LocalError) throw new ApiError(e.status, e.code);
          if (e instanceof Error && e.message === "no local account") throw new ApiError(401, "unauthorized");
          throw e;
        });
      },
    ]),
  ) as T;
}

export const api = withLocal(server);

/** The text for an error code the API returns, in the site's language. */
export function errorText(e: unknown): string {
  const code = e instanceof ApiError ? e.code : "network";
  return T.errors.codes[code] ?? T.errors.other;
}
