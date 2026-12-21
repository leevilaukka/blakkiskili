// Typed client for the bot's JSON API (src/server/app.ts). Same origin, so the session cookie goes
// along by itself; state-changing calls also send the custom header the server requires (a
// cross-site form can't), and the browser adds the Origin header on its own.

import type {
  HangoverPrompt,
  HangoverRating,
  HangoverRatings,
  HangoverView,
  MixRequest,
  Mixes,
  AdminAccount,
  AdminFindAccountRequest,
  AdminRestrictRequest,
  AdminView,
  AnnouncementsView,
  AppInstallEventRequest,
  BarcodeResult,
  BacModelChoice,
  CalibrationView,
  ChartData,
  Config,
  CustomProductRequest,
  Dashboard,
  DrinkItem,
  DocBlock,
  DocPage,
  Locale,
  DrinkLog,
  Favorites,
  ImportOutcome,
  ImportZipOutcome,
  GroupSummary,
  GroupView,
  AssignableRole,
  LogDrinkRequest,
  LoginPlatform,
  LoginsView,
  GroupJoinPreview,
  JamPreview,
  Me,
  PushKey,
  PushSubscriptionRequest,
  ProductItem,
  RestrictionScope,
  ScreenLinkItem,
  ScreenPresence,
  ScreenView,
  ServingDrink,
  SessionsInfo,
  SignupRequest,
  LocalImportRequest,
  LocalImportResult,
  ObservationItem,
  ObservationRequest,
  PersonalModelView,
  ResearchConsentView,
  YearReview,
  YearReviewEvent,
} from "#shared/api.ts";
import { localApi } from "./local/backend.ts";
import { LocalError } from "./local/core.ts";
import { session } from "./session.svelte.ts";
import { T } from "./i18n.svelte.ts";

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

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    credentials: "same-origin",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(method === "GET" ? {} : { "x-kili": "1" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await responseError(res);
  return (await res.json().catch(() => ({}))) as T;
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

// The same for everyone and fixed until a deploy (which the update banner tells of), and several
// pages ask for it: one answer per page load, asked again only after a failure.
let config: Promise<Config> | null = null;

const server = {
  config: () => (config ??= request<Config>("GET", "/api/config").catch((e) => ((config = null), Promise.reject(e)))),
  docs: (page: DocPage, locale: Locale) => request<{ blocks: DocBlock[] }>("GET", `/api/docs/${page}?lang=${locale}`),
  favorites: () => request<Favorites>("GET", "/api/favorites"),
  pinFavorite: (drinkId: number) => request<Favorites>("POST", "/api/favorites", { drinkId }),
  unpinFavorite: (id: number) => request<Favorites>("DELETE", `/api/favorites/${id}`),
  mixes: () => request<Mixes>("GET", "/api/mixes"),
  addMix: (m: MixRequest) => request<Mixes>("POST", "/api/mixes", m),
  updateMix: (id: number, m: MixRequest) => request<Mixes>("PUT", `/api/mixes/${id}`, m),
  deleteMix: (id: number) => request<Mixes>("DELETE", `/api/mixes/${id}`),
  /** The morning after (routes/hangovers); accounts only, as Calibrate. */
  hangovers: () => request<HangoverView>("GET", "/api/hangovers"),
  hangoverPrompt: () => request<HangoverPrompt>("GET", "/api/hangovers/prompt"),
  hangoverRatings: () => request<HangoverRatings>("GET", "/api/hangovers/ratings"),
  rateNight: (night: string, rating: HangoverRating) => request<{ ok: true }>("PUT", `/api/hangovers/${night}`, { rating }),
  unrateNight: (night: string) => request<{ ok: true }>("DELETE", `/api/hangovers/${night}`),
  importFile: (text: string) => postText<ImportOutcome>("/api/account/import", text),
  importZip: (file: Blob) => postFile<ImportZipOutcome>("/api/account/import-zip", file),
  deleteAccount: () => request<{ ok: true }>("DELETE", "/api/account", { confirm: true }),
  me: () => request<Me>("GET", "/api/me"),
  patchMe: (changes: Partial<Pick<Me, "name" | "chartName" | "weight" | "height" | "gender" | "locale" | "announcementMessages">>) => request<Me>("PATCH", "/api/me", changes),
  dashboard: () => request<Dashboard>("GET", "/api/dashboard"),
  /** The year review (routes/year). */
  year: (year: number) => request<YearReview>("GET", `/api/year/${year}`),
  /** The year review's counts (opened, finished, shared): to the server for local accounts too. */
  yearEvent: (year: number, event: YearReviewEvent) => request<{ ok: true }>("POST", `/api/year/${year}/event`, { event }),
  products: (q: string) => request<{ products: ProductItem[] }>("GET", `/api/products?q=${encodeURIComponent(q)}`),
  /** One drink by its number (a shared link, routes/share). */
  product: (id: string) => request<ProductItem>("GET", `/api/products/${encodeURIComponent(id)}`),
  barcode: (ean: string) => request<BarcodeResult>("GET", `/api/barcodes/${encodeURIComponent(ean)}`),
  saveCustomProduct: (ean: string, product: CustomProductRequest) =>
    request<BarcodeResult>("PUT", `/api/barcodes/${encodeURIComponent(ean)}/product`, product),
  deleteCustomProduct: (ean: string) => request<{ ok: true }>("DELETE", `/api/barcodes/${encodeURIComponent(ean)}/product`),
  /** "Ilmoita virheestä" on a user-added product. */
  reportCustomProduct: (ean: string, message: string) =>
    request<{ ok: true }>("POST", `/api/barcodes/${encodeURIComponent(ean)}/report`, { message }),
  /** `signal`: the outbox aborts a send that gets no answer in time (#lib/outbox-core.ts). */
  log: (drink: LogDrinkRequest, signal?: AbortSignal) => request<DrinkItem>("POST", "/api/drinks", drink, signal),
  /** The logbook; see DrinkLog for the parameters. */
  drinks: (filter: { from?: number; to?: number; q?: string; before?: string; limit?: number }) => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== "") params.set(k, String(v));
    return request<DrinkLog>("GET", `/api/drinks?${params}`);
  },
  /** The estimate over a past session, first to last drink (epoch ms). */
  sessionChart: (from: number, to: number) => request<ChartData>("GET", `/api/drinks/chart?from=${from}&to=${to}`),
  lastDrink: () => request<{ drink: DrinkItem | null }>("GET", "/api/drinks/last"),
  undo: () => request<DrinkItem>("POST", "/api/drinks/undo", {}),
  remove: (id: number) => request<{ ok: true }>("DELETE", `/api/drinks/${id}`),
  signInWithTelegram: (widgetData: unknown) => request<{ ok: true }>("POST", "/api/auth/telegram", widgetData),
  /** The Mini App's launch data (#lib/miniapp.ts). */
  signInWithMiniApp: (initData: string) => request<{ ok: true }>("POST", "/api/auth/telegram/miniapp", { initData }),
  signInWithLink: (token: string) => request<{ ok: true }>("POST", "/api/auth/link", { token }),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout", {}),
  logoutEverywhere: () => request<{ ok: true; sessions: number }>("POST", "/api/auth/logout-all", {}),
  sessions: () => request<SessionsInfo>("GET", "/api/auth/sessions"),

  // Sign-in methods besides Telegram (#lib/logins.ts drives them) and the account's logins.
  oauthStart: (platform: "discord" | "google" | "microsoft" | "github", link: boolean) => request<{ url: string }>("POST", `/api/auth/${platform}/${link ? "link" : "start"}`, {}),
  /** The sign-up waiting for this browser; `name` is the platform's, which the account takes (the Telegram Mini App). */
  signupInfo: () => request<{ method: LoginPlatform; name: string | null }>("GET", "/api/auth/signup"),
  signup: (req: SignupRequest) => request<{ ok: true }>("POST", "/api/auth/signup", req),
  logins: () => request<LoginsView>("GET", "/api/auth/logins"),
  removeLogin: (platform: LoginPlatform) => request<LoginsView>("DELETE", `/api/auth/logins/${platform}`),
  linkTelegram: (widgetData: unknown) => request<LoginsView>("POST", "/api/auth/telegram/link", widgetData),
  passkeyLoginOptions: () => request<Record<string, unknown>>("POST", "/api/auth/passkey/login/options", {}),
  passkeyLogin: (response: unknown) => request<{ ok: true }>("POST", "/api/auth/passkey/login", { response }),
  passkeySignupOptions: (name: string) => request<Record<string, unknown>>("POST", "/api/auth/passkey/signup/options", { name }),
  passkeyAddOptions: () => request<Record<string, unknown>>("POST", "/api/auth/passkey/add/options", {}),
  passkeyAdd: (response: unknown) => request<{ ok: true }>("POST", "/api/auth/passkey/add", { response }),
  removePasskey: (id: string) => request<{ ok: true }>("DELETE", `/api/auth/passkeys/${encodeURIComponent(id)}`),

  // Web Push (Settings): the key to subscribe with, then the browser's subscription.
  pushKey: () => request<PushKey>("GET", "/api/push/key"),
  pushSubscribe: (sub: PushSubscriptionRequest) => request<{ ok: true }>("POST", "/api/push/subscribe", sub),
  pushUnsubscribe: (endpoint: string) => request<{ ok: true }>("POST", "/api/push/unsubscribe", { endpoint }),

  // Announcements (the banner): unseen ones, and dismissing them so the bot doesn't repeat them.
  announcements: () => request<AnnouncementsView>("GET", "/api/announcements"),
  markAnnouncementsSeen: () => request<{ ok: true }>("POST", "/api/announcements/seen", {}),

  // The site installed as an app (#lib/install.svelte.ts): this session runs in the app's window,
  // and what came of the install prompt (counted per day, without who).
  appOpened: () => request<{ ok: true }>("POST", "/api/app/opened", {}),
  appInstallEvent: (e: AppInstallEventRequest) => request<{ ok: true }>("POST", "/api/app/install-event", e),

  admin: () => request<AdminView>("GET", "/api/admin"),
  adminEditProduct: (ean: string, product: CustomProductRequest) => request<{ ok: true }>("PUT", `/api/admin/products/${ean}`, product),
  adminDeleteProduct: (ean: string) => request<{ ok: true }>("DELETE", `/api/admin/products/${ean}`),
  adminClearReports: (ean: string) => request<{ ok: true }>("DELETE", `/api/admin/products/${ean}/reports`),
  adminTrustAdder: (ref: string, trusted: boolean) => request<{ ok: true; notified: boolean }>("PUT", `/api/admin/adders/${ref}`, { trusted }),
  adminFindAccount: (login: string) => request<AdminAccount>("POST", "/api/admin/accounts/find", { login } satisfies AdminFindAccountRequest),
  adminRestrict: (ref: string, scope: RestrictionScope, hours: number | null) =>
    request<{ ok: true; notified: boolean; account: AdminAccount }>("PUT", `/api/admin/accounts/${ref}/restrictions`, { scope, hours } satisfies AdminRestrictRequest),
  adminLift: (ref: string, scope: RestrictionScope) => request<{ ok: true; account: AdminAccount }>("DELETE", `/api/admin/accounts/${ref}/restrictions/${scope}`),

  groups: () => request<{ groups: GroupSummary[] }>("GET", "/api/groups"),
  createGroup: (name: string) => request<GroupSummary>("POST", "/api/groups", { name }),
  joinGroup: (code: string) => request<{ id: string }>("POST", "/api/groups/join", { code }),
  group: (id: string) => request<GroupView>("GET", `/api/groups/${id}`),
  groupJoinPreview: (id: string) => request<GroupJoinPreview>("GET", `/api/groups/${id}/join`),
  joinGroupHere: (id: string) => request<{ id: string }>("POST", `/api/groups/${id}/join`, {}),
  renameGroup: (id: string, name: string) => request<GroupView>("PATCH", `/api/groups/${id}`, { name }),
  setScreenPresence: (id: string, screen: ScreenPresence) => request<GroupView>("PATCH", `/api/groups/${id}/me`, { screen }),
  leaveGroup: (id: string) => request<{ ok: true }>("POST", `/api/groups/${id}/leave`, {}),
  deleteGroup: (id: string) => request<{ ok: true }>("DELETE", `/api/groups/${id}`),
  removeMember: (id: string, ref: string) => request<{ ok: true }>("DELETE", `/api/groups/${id}/members/${ref}`),
  setMemberRole: (id: string, ref: string, role: AssignableRole) => request<GroupView>("PATCH", `/api/groups/${id}/members/${ref}`, { role }),
  startJam: (id: string, hours: number) => request<GroupView>("POST", `/api/groups/${id}/jam`, { hours }),
  endJam: (id: string) => request<GroupView>("DELETE", `/api/groups/${id}/jam`),
  jamPreview: (code: string) => request<JamPreview>("POST", "/api/jam/preview", { code }),
  jamJoin: (code: string) => request<{ id: string }>("POST", "/api/jam/join", { code }),
  createInvite: (id: string) => request<{ code: string; expiresAt: number }>("POST", `/api/groups/${id}/invite`, {}),
  revokeInvite: (id: string) => request<{ ok: true }>("DELETE", `/api/groups/${id}/invite`),
  /** The bot prepares the jam's invite as a Telegram message (the Mini App's "Jaa Telegramiin"). */
  prepareJamShare: (id: string) => request<{ id: string }>("POST", `/api/groups/${id}/jam/share`),
  /** The bot prepares a chart (`…/chart/share`) as a Telegram photo message (the Mini App's "Jaa kuvana"). */
  prepareChartShare: (path: string) => request<{ id: string }>("POST", path),
  /** A file a GET path serves, held for Telegram's downloader (the Mini App, #lib/download.ts). */
  downloadLink: (path: string) => request<{ url: string; fileName: string }>("POST", path),
  createGroupScreen: (id: string, hours: number) => request<{ token: string; expiresAt: number }>("POST", `/api/groups/${id}/screens`, { hours }),
  revokeGroupScreen: (id: string, ref: string) => request<{ ok: true }>("DELETE", `/api/groups/${id}/screens/${ref}`),

  myScreens: () => request<{ screens: ScreenLinkItem[] }>("GET", "/api/screens"),
  createMyScreen: (hours: number) => request<{ token: string; expiresAt: number }>("POST", "/api/screens", { hours }),
  revokeMyScreen: (ref: string) => request<{ ok: true }>("DELETE", `/api/screens/${ref}`),

  openScreen: (token: string) => request<{ ok: true }>("POST", "/api/screen/open", { token }),
  screen: () => request<ScreenView>("GET", "/api/screen"),

  // Calibrate: breathalyzer measurements, and the separate research opt-in. No local-account version.
  calibration: () => request<CalibrationView>("GET", "/api/calibration"),
  addObservation: (o: ObservationRequest) => request<ObservationItem>("POST", "/api/calibration", o),
  updateObservation: (id: number, o: ObservationRequest) => request<ObservationItem>("PUT", `/api/calibration/${id}`, o),
  deleteObservation: (id: number) => request<{ ok: true }>("DELETE", `/api/calibration/${id}`),
  deleteAllObservations: () => request<{ ok: true; deleted: number }>("DELETE", "/api/calibration", { confirm: true }),
  chooseModel: (model: BacModelChoice, anyway = false) => request<PersonalModelView>("PUT", "/api/calibration/model", { model, anyway }),
  researchConsent: (consent: boolean, version?: string) => request<ResearchConsentView>("PUT", "/api/research/consent", { consent, version }),

  /** A local account's data joining the signed-in account (#lib/local/migrate.ts). */
  localImport: (batch: LocalImportRequest) => request<LocalImportResult>("POST", "/api/account/local-import", batch),
};

// ---------- Local accounts ----------

const local = localApi((id, key) => request<ServingDrink>("GET", `/api/products/${encodeURIComponent(id)}/servings/${encodeURIComponent(key)}`));

/** Calls that go to the server for a local account too: nothing personal in them. */
const ALWAYS_SERVER = new Set<string>([
  "config", "docs", "products", "product", "oauthStart", "signupInfo", "signup", "passkeyLoginOptions", "passkeyLogin",
  "passkeySignupOptions", "signInWithTelegram", "appInstallEvent", "yearEvent", "signInWithMiniApp", "signInWithLink", "openScreen", "screen", "jamPreview",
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
