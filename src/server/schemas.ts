// Request bodies of the website's API as Zod schemas, read with `c.parse(schema)` (api/context.ts).
// A body that doesn't fit is the same 400 bad_request as one that isn't JSON. Values that are the
// right shape but not allowed (a drink dated a month back, an amount of 500 cl) are not decided
// here: their routes answer them with a specific 4xx code the site shows.
//
// Where a type for the body already exists in shared/api.ts, the schema `satisfies z.ZodType<…>` of it.
// Zod stays on the server: shared/ and src/lib/ are used in the browser and stay dependency-free.

import { z } from "zod";
import { isPushEndpoint } from "./webpush.ts";
import { isHangoverRating, type HangoverRating } from "../lib/hangover.ts";
import { isOldDrinksMonths, type OldDrinksMonths } from "../../shared/olddrinks.ts";
import { SPEED_DEVICES, SPEED_METRICS, SPEED_PAGES, type PageSpeedRequest } from "../../shared/pagespeed.ts";
import { LOCALES } from "../i18n.ts";
import { FEEDBACK_KINDS } from "../services/feedback.ts";
import { ASSIGNABLE_ROLES } from "../services/groups.ts";
import { API_TOKEN_DAYS, APP_INSTALL_EVENTS, APP_INSTALL_METHODS, APP_INSTALL_SOURCES, SCREEN_PRESENCES, SIGNUP_SOURCES, YEAR_REVIEW_EVENTS, type ActivityDrinkRequest, type AdminFindGroupRequest, type AdminGroupLimitRequest, type CreateApiTokenRequest, type FeedbackRequest, type ApiTokenDays, type AppInstallEventRequest, type AssignableRole, type GroupEvent, type GroupNote, type LogDrinkRequest, type MoveDrinkRequest, type PushRenewRequest, type ScreenLook, type ScreenPresence, type LocalAccountEventRequest, type SignupSourceRequest, type StartJamRequest, type UpdateJamRequest, type YearReviewEvent } from "../../shared/api.ts";

/**
 * A number whose type the route checks itself, because a wrong one has its own answer there (a
 * drink id that isn't a number is a 404 not_found, a bad `at` a 422 invalid_time), not a 400.
 */
const routeChecked = () => z.custom<number>(() => true);
const oneOf = <T extends string>(values: readonly T[]) => z.custom<T>((v) => (values as readonly unknown[]).includes(v));

/** What every drink request may carry besides its kind. */
const drinkExtras = {
  /** Against the clock by the route (422 invalid_time). */
  at: routeChecked().optional(),
  key: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
  /** Against the session's account by the route (409 other_account). */
  owner: z.string().max(64).optional(),
};

export const logDrinkRequest = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("preset"), id: z.string(), ...drinkExtras }),
  z.object({ kind: z.literal("product"), productId: z.string(), serving: z.string(), ...drinkExtras }),
  // The amounts' limits are the route's 422 invalid_amount.
  z.object({ kind: z.literal("custom"), cl: z.number(), percent: z.number(), ...drinkExtras }),
  z.object({ kind: z.literal("repeat"), ...drinkExtras }),
  z.object({ kind: z.literal("favorite"), id: routeChecked(), ...drinkExtras }),
  z.object({ kind: z.literal("again"), drinkId: routeChecked(), ...drinkExtras }),
  z.object({ kind: z.literal("mix"), id: routeChecked(), ...drinkExtras }),
]) satisfies z.ZodType<LogDrinkRequest>;

/** The time is checked against the clock by the route (422 invalid_drink_time). */
export const moveDrinkRequest = z.object({ at: routeChecked() }) satisfies z.ZodType<MoveDrinkRequest>;
export const pinFavoriteRequest = z.object({ drinkId: z.number().refine(Number.isSafeInteger) });
/** The lengths are the service's (422 invalid_feedback). */
export const feedbackRequest = z.object({ kind: oneOf(FEEDBACK_KINDS), message: z.string(), details: z.string().nullable() }) satisfies z.ZodType<FeedbackRequest>;
export const rateNightRequest = z.object({ rating: z.custom<HangoverRating>(isHangoverRating) });
/** At least one number: a browser tells only what it can measure. */
export const pageSpeedRequest = z
  .object({
    page: oneOf(SPEED_PAGES),
    device: oneOf(SPEED_DEVICES),
    lcp: z.number().min(0).max(3_600_000).optional(),
    inp: z.number().min(0).max(3_600_000).optional(),
    cls: z.number().min(0).max(1_000_000).optional(),
  })
  .refine((load) => SPEED_METRICS.some((m) => load[m] !== undefined)) satisfies z.ZodType<PageSpeedRequest>;
export const yearEventRequest = z.object({ event: oneOf<YearReviewEvent>(YEAR_REVIEW_EVENTS), group: z.boolean().optional() });

export const codeRequest = z.object({ code: z.string().max(100) });
export const screenOpenRequest = z.object({ token: z.string().max(200) });
export const loginLinkRequest = z.object({ token: z.string().max(200) });
/** `invite`: a pikakutsu's ref, or null for the group's page. */
export const updateScreenRequest = z.object({ invite: z.string().max(64).nullable() });
/** At least one choice. The colour's id is the browser's to know (#lib/ui/accents.ts). */
export const screenLookRequest = z
  .object({
    locale: oneOf(LOCALES),
    theme: oneOf<ScreenLook["theme"]>(["auto", "dark", "light"]),
    accent: z.string().regex(/^[a-z]{1,20}$/),
    board: z.boolean(),
    scroll: z.boolean(),
    large: z.boolean(),
    hideNames: z.boolean(),
    sounds: z.boolean(),
  })
  .partial()
  .refine((look) => Object.values(look).some((v) => v !== undefined)) satisfies z.ZodType<Partial<ScreenLook>>;
export const screenPresenceRequest = z.object({ screen: oneOf<ScreenPresence>(SCREEN_PRESENCES) });
/** Ids that aren't the account's groups are passed over (Groups.setOrder). */
export const groupOrderRequest = z.object({ ids: z.array(z.string().max(64)).max(2000) });
export const memberRoleRequest = z.object({ role: oneOf<AssignableRole>(ASSIGNABLE_ROLES) });
/** `hours` null: until someone ends it. */
export const startJamRequest = z.object({ hours: z.number().positive().nullable(), name: z.string().max(200).optional() }) satisfies z.ZodType<StartJamRequest>;
export const updateJamRequest = z.object({ hours: z.number().positive().nullable().optional(), name: z.string().max(200).optional(), takeOver: z.literal(true).optional() }) satisfies z.ZodType<UpdateJamRequest>;
/** The route holds the text to NOTE_MAX (422 invalid_note) and the times to validEvent (422 invalid_event). */
export const groupNoteRequest = z.object({ text: z.string().max(2000), onScreen: z.boolean() }) satisfies z.ZodType<GroupNote>;
export const groupEventRequest = z.object({ from: z.number(), to: z.number(), onInvites: z.boolean().default(false) }) satisfies z.ZodType<GroupEvent>;
export const confirmRequest = z.object({ confirm: z.literal(true) });
/** Null turns the automatic deletion off. */
export const oldDrinksRequest = z.object({ months: z.custom<OldDrinksMonths>(isOldDrinksMonths).nullable() });
export const trustAdderRequest = z.object({ trusted: z.boolean() });
export const adminFindGroupRequest = z.object({ link: z.string().max(500) }) satisfies z.ZodType<AdminFindGroupRequest>;
export const adminGroupLimitRequest = z.object({ limit: z.number().nullable() }) satisfies z.ZodType<AdminGroupLimitRequest>;
export const unsubscribeRequest = z.object({ endpoint: z.string().max(2000) });
export const subscribeRequest = z.object({
  endpoint: z.string().max(2000).refine(isPushEndpoint), // only a browser's own push service
  keys: z.object({ p256dh: z.string().max(300), auth: z.string().max(300) }),
});
export const renewPushRequest = subscribeRequest.extend({ replaces: z.string().max(2000).optional() }) satisfies z.ZodType<PushRenewRequest>;
export const installEventRequest = z.object({
  event: oneOf(APP_INSTALL_EVENTS),
  source: oneOf(APP_INSTALL_SOURCES),
  method: oneOf(APP_INSTALL_METHODS),
}) satisfies z.ZodType<AppInstallEventRequest>;

export const signupSourceRequest = z.object({
  source: oneOf(SIGNUP_SOURCES),
  event: z.enum(["visit", "local"]),
}) satisfies z.ZodType<SignupSourceRequest>;

export const localAccountEventRequest = z.object({ event: z.enum(["started", "used"]) }) satisfies z.ZodType<LocalAccountEventRequest>;

/** Discord's Activity sign-in: the OAuth code and the voice channel's instance. */
export const activitySignInRequest = z.object({ code: z.string().min(1).max(200), instanceId: z.string().regex(/^[\w.:-]{1,100}$/) });
/** What the Activity may log: no catalogue products, no backdating (`at` is refused, not ignored). */
export const activityDrinkRequest = z.union(
  logDrinkRequest.options
    .filter((o) => ["preset", "custom", "repeat", "favorite"].includes(o.shape.kind.value))
    .map((o) => o.extend({ at: z.undefined().optional() })) as unknown as [z.ZodType<ActivityDrinkRequest>, z.ZodType<ActivityDrinkRequest>],
);

/** A personal API token; the route checks the name (422 invalid_name). Changing the favourites shows them, so it can't go with the estimate alone. */
export const createApiTokenRequest = z.object({
  name: z.string(),
  days: z.custom<ApiTokenDays>((v) => (API_TOKEN_DAYS as readonly unknown[]).includes(v)),
  canLog: z.boolean(),
  canEditFavorites: z.boolean().optional(),
  canReadDrinks: z.boolean().optional(),
  canAddProducts: z.boolean().optional(),
}).refine((r) => r.canReadDrinks !== false || !r.canEditFavorites) satisfies z.ZodType<CreateApiTokenRequest>;

const v1Amount = { cl: z.number(), percent: z.number(), name: z.string().optional() };
const absent = z.undefined().optional();
const v1Id = z.number().refine(Number.isSafeInteger);
const v1NoAmount = { cl: absent, percent: absent, name: absent };
const v1DrinkExtras = { time: z.string().optional(), key: drinkExtras.key };

/**
 * A drink from someone's own script (api/v1.ts): an amount, a favourite or a mix of theirs, or a
 * barcode; two at once is refused, as it wouldn't be clear which. The amounts' limits, the name, the
 * barcode and the time are the route's 422s.
 */
export const v1DrinkRequest = z.union([
  z.object({ ...v1Amount, ...v1DrinkExtras, favoriteId: absent, mixId: absent, ean: absent }),
  z.object({ ...v1NoAmount, ...v1DrinkExtras, favoriteId: v1Id, mixId: absent, ean: absent }),
  z.object({ ...v1NoAmount, ...v1DrinkExtras, favoriteId: absent, mixId: v1Id, ean: absent }),
  z.object({ ...v1NoAmount, ...v1DrinkExtras, favoriteId: absent, mixId: absent, ean: z.string().max(40), cl: z.number().optional() }),
]);

/** A product for a barcode nobody knows, from someone's own script. The values' limits are the route's 422s. */
export const v1ProductRequest = z.object({ ean: z.string().max(40), kind: z.enum(["beer", "wine", "sparkling", "spirits", "other"]), name: z.string(), cl: z.number(), percent: z.number(), kcal100: z.number().nullish() });

/** A favourite from someone's own script: a drink of theirs, or an amount. */
export const v1FavoriteRequest = z.union([pinFavoriteRequest.strict(), z.object(v1Amount).strict()]);
