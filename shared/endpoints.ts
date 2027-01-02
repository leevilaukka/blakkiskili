// The website's JSON API as one table: "METHOD /path/:param" → what it takes and what it answers.
// The client (web/src/lib/api.ts) calls through it, so a path, its parameters, its body and its
// answer are written once and checked together. Types only: no runtime code, no dependencies.
//
// `body`: the JSON body. `query`: the query string (GET). `res`: the JSON answer. Paths that
// aren't JSON (pictures, files, streams, the CSV and zip imports) are not here.

import type {
  AdminAccount,
  AdminFindAccountRequest,
  AdminFindGroupRequest,
  AdminGroup,
  AdminGroupLimitRequest,
  AdminLoadNow,
  AdminLoadView,
  AdminRestrictRequest,
  AdminGrowth, AdminTrends,
  AdminView,
  AnnouncementsView,
  ApiTokenItem,
  AppInstallEventRequest,
  AssignableRole,
  BacModelChoice,
  BarcodeResult,
  CalibrationView,
  ChartData,
  CreateApiTokenRequest,
  Config,
  CustomProductRequest,
  Dashboard,
  DocBlock,
  DrinkItem,
  DrinkLog,
  Favorites,
  FeedbackRequest,
  GroupEvent,
  GroupEventAnswer,
  GroupJoinPreview,
  GroupNight,
  GroupNote,
  GroupSummary,
  GroupView,
  HangoverPrompt,
  HangoverRating,
  HangoverRatings,
  HangoverView,
  JamPreview,
  LocalAccountEventRequest,
  LocalImportRequest,
  LocalImportResult,
  Locale,
  LoginPlatform,
  ConfirmInfo,
  LoginsView,
  LogDrinkRequest,
  Me,
  OldDrinksResult,
  OldDrinksView,
  MoveDrinkRequest,
  MixRequest,
  Mixes,
  ObservationItem,
  ObservationRequest,
  PersonalModelView,
  ProductItem,
  PushKey,
  PushRenewRequest,
  PushSubscriptionRequest,
  ResearchConsentView,
  RestrictionScope,
  ScreenLinkItem,
  ScreenLook,
  ScreenPresence,
  ScreenView,
  StartJamRequest,
  UpdateJamRequest,
  SessionsInfo,
  SignupRequest,
  SignupSource,
  SignupSourceRequest,
  SiteContact,
  TelegramReturn,
  GroupYearAnswer,
  OfflineCopy,
  YearReview,
  YearReviewEvent,
} from "./api.ts";
import type { OldDrinksMonths } from "./olddrinks.ts";
import type { PageSpeedRequest } from "./pagespeed.ts";

type Ok = { ok: true };
type Id = string | number;

export interface Endpoints {
  "GET /api/config": { res: Config };
  "GET /api/docs/:page": { query: { lang: Locale }; res: { blocks: DocBlock[] } };

  "GET /api/me": { res: Me };
  "PATCH /api/me": { body: Partial<Pick<Me, "name" | "nameFollows" | "chartName" | "weight" | "height" | "gender" | "locale" | "announcementMessages">>; res: Me };
  "GET /api/dashboard": { res: Dashboard };
  "GET /api/offline": { res: OfflineCopy };
  "GET /api/year/:year": { res: YearReview };
  "POST /api/year/:year/event": { body: { event: YearReviewEvent; group?: boolean }; res: Ok };

  // Drinks
  "POST /api/drinks": { body: LogDrinkRequest; res: DrinkItem };
  "GET /api/drinks": { query: { from?: number; to?: number; q?: string; before?: string; limit?: number }; res: DrinkLog };
  "GET /api/drinks/chart": { query: { from: number; to: number }; res: ChartData };
  "GET /api/drinks/last": { res: { drink: DrinkItem | null } };
  "POST /api/drinks/undo": { res: DrinkItem };
  "PATCH /api/drinks/:id": { body: MoveDrinkRequest; res: DrinkItem };
  "DELETE /api/drinks/:id": { res: Ok };
  "DELETE /api/drinks/key/:key": { query: { owner?: string }; res: { ok: true; deleted: boolean } };

  "GET /api/favorites": { res: Favorites };
  "POST /api/favorites": { body: { drinkId: number }; res: Favorites };
  "DELETE /api/favorites/:id": { res: Favorites };
  "GET /api/mixes": { res: Mixes };
  "POST /api/mixes": { body: MixRequest; res: Mixes };
  "PUT /api/mixes/:id": { body: MixRequest; res: Mixes };
  "DELETE /api/mixes/:id": { res: Mixes };

  "GET /api/hangovers": { res: HangoverView };
  "GET /api/hangovers/prompt": { res: HangoverPrompt };
  "GET /api/hangovers/ratings": { res: HangoverRatings };
  "PUT /api/hangovers/:night": { body: { rating: HangoverRating }; res: Ok };
  "DELETE /api/hangovers/:night": { res: Ok };

  // Products and barcodes
  "GET /api/products": { query: { q: string }; res: { products: ProductItem[] } };
  "GET /api/products/:id": { res: ProductItem };
  "GET /api/barcodes/:ean": { res: BarcodeResult };
  "PUT /api/barcodes/:ean/product": { body: CustomProductRequest; res: BarcodeResult };
  "DELETE /api/barcodes/:ean/product": { res: Ok };
  "POST /api/barcodes/:ean/report": { body: { message: string }; res: Ok };

  // Account
  "GET /api/account/old-drinks": { res: OldDrinksView };
  "PUT /api/account/old-drinks": { body: { months: OldDrinksMonths | null }; res: OldDrinksResult };
  "DELETE /api/account": { body: { confirm: true }; res: Ok };
  "POST /api/account/local-import": { body: LocalImportRequest; res: LocalImportResult };

  "GET /api/account/tokens": { res: { tokens: ApiTokenItem[] } };
  /** `token` is in this answer only. */
  "POST /api/account/tokens": { body: CreateApiTokenRequest; res: { token: string; item: ApiTokenItem } };
  "DELETE /api/account/tokens/:ref": { res: Ok };

  // Sign-in
  "POST /api/auth/telegram/start": { res: { state: string } };
  "POST /api/auth/telegram": { body: TelegramReturn; res: Ok };
  "POST /api/auth/telegram/miniapp": { body: { initData: string }; res: Ok };
  "POST /api/auth/telegram/link/start": { res: { state: string } };
  "POST /api/auth/telegram/link": { body: TelegramReturn; res: LoginsView };
  "POST /api/auth/link/info": { body: { token: string }; res: { name: string } };
  "POST /api/auth/link": { body: { token: string }; res: Ok };
  "POST /api/auth/logout": { res: Ok };
  "POST /api/auth/logout-all": { res: Ok & { sessions: number } };
  "GET /api/auth/sessions": { res: SessionsInfo };
  "POST /api/auth/:platform/:action": { body: { source?: SignupSource }; res: { url: string } };
  "GET /api/auth/signup": { res: { method: LoginPlatform; name: string | null } };
  "POST /api/auth/signup": { body: SignupRequest; res: Ok };
  "POST /api/signup-source": { body: SignupSourceRequest; res: Ok };
  "POST /api/local-account/event": { body: LocalAccountEventRequest; res: Ok };
  "GET /api/auth/logins": { res: LoginsView };
  "GET /api/auth/confirm": { res: ConfirmInfo };
  "POST /api/auth/confirm/passkey/options": { res: Record<string, unknown> };
  "POST /api/auth/confirm/passkey": { body: { response: unknown }; res: Ok };
  "POST /api/auth/confirm/telegram/start": { res: { state: string } };
  "POST /api/auth/confirm/telegram": { body: TelegramReturn; res: Ok };
  "DELETE /api/auth/logins/:platform": { res: LoginsView };
  "POST /api/auth/passkey/login/options": { res: Record<string, unknown> };
  "POST /api/auth/passkey/login": { body: { response: unknown }; res: Ok };
  "POST /api/auth/passkey/signup/options": { body: { name: string; invite?: string }; res: Record<string, unknown> };
  "POST /api/auth/passkey/add/options": { res: Record<string, unknown> };
  "POST /api/auth/passkey/add": { body: { response: unknown }; res: Ok };
  "DELETE /api/auth/passkeys/:id": { res: Ok };

  // Notifications and the installed app
  "GET /api/push/key": { res: PushKey };
  "POST /api/push/subscribe": { body: PushSubscriptionRequest; res: Ok };
  "POST /api/push/renew": { body: PushRenewRequest; res: Ok };
  "POST /api/push/unsubscribe": { body: { endpoint: string }; res: Ok };
  "GET /api/announcements": { res: AnnouncementsView };
  "POST /api/announcements/seen": { res: Ok };
  "POST /api/app/opened": { res: Ok };
  "POST /api/app/install-event": { body: AppInstallEventRequest; res: Ok };
  "POST /api/page-speed": { body: PageSpeedRequest; res: Ok };

  // Feedback
  "GET /api/contact": { res: SiteContact };
  "POST /api/feedback": { body: FeedbackRequest; res: Ok };

  // Admin
  "GET /api/admin": { res: AdminView };
  "GET /api/admin/trends": { query: { from?: number; to?: number }; res: AdminTrends };
  "GET /api/admin/growth": { query: { from?: number; to?: number }; res: AdminGrowth };
  "GET /api/admin/load": { res: AdminLoadView };
  "GET /api/admin/load/now": { res: AdminLoadNow };
  "PUT /api/admin/products/:ean": { body: CustomProductRequest; res: Ok };
  "DELETE /api/admin/products/:ean": { res: Ok };
  "DELETE /api/admin/products/:ean/reports": { res: Ok };
  "DELETE /api/admin/feedback/:id": { res: Ok };
  "PUT /api/admin/adders/:ref": { body: { trusted: boolean }; res: Ok & { notified: boolean } };
  "POST /api/admin/groups/find": { body: AdminFindGroupRequest; res: AdminGroup };
  "PUT /api/admin/groups/:group/limit": { body: AdminGroupLimitRequest; res: AdminGroup };
  "POST /api/admin/accounts/find": { body: AdminFindAccountRequest; res: AdminAccount };
  "PUT /api/admin/accounts/:ref/restrictions": { body: AdminRestrictRequest; res: Ok & { notified: boolean; account: AdminAccount } };
  "DELETE /api/admin/accounts/:ref/restrictions/:scope": { res: Ok & { account: AdminAccount } };

  // Groups, jams and screens
  "GET /api/groups": { res: { groups: GroupSummary[] } };
  "POST /api/groups": { body: { name: string }; res: GroupSummary };
  "PUT /api/groups/order": { body: { ids: string[] }; res: Ok };
  "POST /api/groups/join": { body: { code: string }; res: { id: string } };
  "GET /api/groups/:id/year/:year": { res: GroupYearAnswer };
  /** Last night's recap; null outside the morning after (5–18) and when nobody drank. */
  "GET /api/groups/:id/night": { res: { night: GroupNight | null } };
  "PUT /api/groups/:id/note": { body: GroupNote; res: GroupView };
  "GET /api/groups/:id/event": { res: GroupEventAnswer };
  "PUT /api/groups/:id/event": { body: GroupEvent; res: GroupView };
  "DELETE /api/groups/:id/event": { res: GroupView };
  "GET /api/groups/:id": { res: GroupView };
  "PATCH /api/groups/:id": { body: { name: string }; res: GroupView };
  "DELETE /api/groups/:id": { res: Ok };
  "GET /api/groups/:id/join": { res: GroupJoinPreview };
  "POST /api/groups/:id/join": { res: { id: string } };
  "PATCH /api/groups/:id/me": { body: { screen: ScreenPresence }; res: GroupView };
  "POST /api/groups/:id/leave": { res: Ok };
  "DELETE /api/groups/:id/members/:ref": { res: Ok };
  "PATCH /api/groups/:id/members/:ref": { body: { role: AssignableRole }; res: GroupView };
  "POST /api/groups/:id/jams": { body: StartJamRequest; res: GroupView };
  "PATCH /api/groups/:id/jams/:ref": { body: UpdateJamRequest; res: GroupView };
  "DELETE /api/groups/:id/jams/:ref": { res: GroupView };
  "POST /api/groups/:id/jams/:ref/share": { res: { id: string } };
  "POST /api/jam/preview": { body: { code: string }; res: JamPreview };
  "POST /api/jam/join": { body: { code: string }; res: { id: string } };
  "POST /api/groups/:id/invite": { res: { code: string; expiresAt: number } };
  "DELETE /api/groups/:id/invite": { res: Ok };
  /** `cast`: the link is for casting to a TV, and ends with the cast. */
  "POST /api/groups/:id/screens": { body: { hours: number; cast?: true; invite?: string }; res: { token: string; expiresAt: number } };
  /** `invite`: the ref of the pikakutsu whose QR code the screen shows from now on; null: the group's page. */
  "PATCH /api/groups/:id/screens/:ref": { body: { invite: string | null }; res: GroupView };
  "DELETE /api/groups/:id/screens/:ref": { res: Ok };
  /** Changes how the open screen looks; what is left out stays. */
  "PATCH /api/groups/:id/screens/:ref/look": { body: Partial<ScreenLook>; res: GroupView };
  "GET /api/screens": { res: { screens: ScreenLinkItem[] } };
  "POST /api/screens": { body: { hours: number }; res: { token: string; expiresAt: number } };
  "DELETE /api/screens/:ref": { res: Ok };
  "POST /api/screen/open": { body: { token: string }; res: Ok };
  "GET /api/screen": { res: ScreenView };

  // Calibrate and the research opt-in
  "GET /api/calibration": { res: CalibrationView };
  "POST /api/calibration": { body: ObservationRequest; res: ObservationItem };
  "PUT /api/calibration/:id": { body: ObservationRequest; res: ObservationItem };
  "DELETE /api/calibration/:id": { res: Ok };
  "DELETE /api/calibration": { body: { confirm: true }; res: Ok & { deleted: number } };
  "PUT /api/calibration/model": { body: { model: BacModelChoice; anyway: boolean }; res: PersonalModelView };
  "PUT /api/research/consent": { body: { consent: boolean; version?: string }; res: ResearchConsentView };
}

export type EndpointKey = keyof Endpoints;

/** The path of a key: "GET /api/x/:id" → "/api/x/:id". */
type PathOf<K extends string> = K extends `${string} ${infer P}` ? P : never;
/** The `:names` in a path. */
type ParamNames<P extends string> = P extends `${string}:${infer R}` ? (R extends `${infer N}/${infer Rest}` ? N | ParamNames<`/${Rest}`> : R) : never;

/** What a call to `K` is given: its path parameters, query and body, as the table says. */
export type CallArgs<K extends EndpointKey> = ([ParamNames<PathOf<K>>] extends [never] ? unknown : { params: Record<ParamNames<PathOf<K>>, Id> }) &
  (Endpoints[K] extends { query: infer Q } ? { query: Q } : unknown) &
  (Endpoints[K] extends { body: infer B } ? { body: B } : unknown);

export type CallResult<K extends EndpointKey> = Endpoints[K]["res"];
