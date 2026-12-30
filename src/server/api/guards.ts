// Guards wrap a handler with a check, so what a route needs is written where the route is:
//
//   "/api/drinks": { GET: user(c => …) }
//
// A guard's type says what its handler can count on: inside `user`, c.user is there (UserCtx); in
// a handler without it, reading c.user.id is a type error. A route must also say who may call it,
// with one of the guards that check (they give a `Route`) or `open`: limits alone don't do.
// Guards fill in the context with Object.assign, which gives it the narrower type without a cast.
//
// Security model:
//   - A session is an opaque random token in an HttpOnly cookie (services/websessions.ts).
//   - Every state-changing request must come from our own origin (Origin header) and carry a
//     custom header, which a cross-site form can't send. Login is covered too (login CSRF).
//     app.ts applies this to every route.
//   - Rate limits: per client address for sign-in, per account for everything else.
//   - Nothing here takes an account id from the request: the account is always the session's.
//   - Exports, deletion and changes of logins need a recent sign-in or confirmation (`confirmed`).
//   - Admin: see Api.isAdmin, and the `admin` guard for the passkey it needs.

import type { LoginProvider } from "../../../shared/api.ts";
import { HOUR_MS, MINUTE_MS } from "../../lib/units.ts";
import type { ApiTokenRights } from "../../services/apitokens.ts";
import type { ScreenAccess } from "../../services/screens.ts";
import { DEFAULT_LOCALE, withLocale } from "../../i18n.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, FlowOwner, Handler, Route, SessionCtx, TokenCtx, UserCtx } from "./context.ts";

/** A check that adds nothing to the context: it passes on what it got, and `Needs` some of it. */
export type Guard<Needs extends Ctx = Ctx> = <C extends Needs>(h: Handler<C>) => Handler<C>;
type Limit = keyof Api["limits"];

const CSRF_HEADER = "x-kili";

/** Makes a route of a handler that has checked who is calling. For writing guards: a route itself uses one of them, or `open`. */
export const guarded = (h: Handler): Route => h as Route;

/**
 * A route anyone may call, signed in or not: the outermost guard but for `fromActivity`. It checks
 * nothing, so give what costs something a limit: open(limitByIp("api")(h)).
 */
export const open = (h: Handler): Route => guarded(h);

/**
 * Marks a handler that authenticates requests itself instead of by their origin: Discord's
 * interactions (signed with the application's key) come from Discord's servers, not from a page.
 */
export const external = (h: Handler): Route => guarded(Object.assign((c: Ctx) => h(c), { [EXTERNAL]: true }));
const EXTERNAL = Symbol("external");

/**
 * Marks a handler the Discord Activity calls: besides our own origin it accepts exactly the
 * Activity's, https://<application id>.discordsays.com (Discord's proxy in front of this site),
 * still with the custom header. Only when the Activity is configured.
 */
export const fromActivity = (h: Route): Route => guarded(Object.assign((c: Ctx) => h(c), { [ACTIVITY]: true }));
const ACTIVITY = Symbol("activity");

/** The Discord Activity's origin, or null when the Activity isn't configured. */
export const activityOrigin = (api: Api): string | null => (api.opts.discordActivity ? `https://${api.opts.discordActivity.applicationId}.discordsays.com` : null);

export const sameOrigin: Guard = (h) => (c) => {
  if ((h as { [EXTERNAL]?: boolean })[EXTERNAL]) return h(c);
  if (c.req.method === "GET" || c.req.method === "HEAD") return h(c);
  const headers = c.req.headers;
  const origin = headers.get("origin");
  const allowed = origin === c.api.opts.origin || ((h as { [ACTIVITY]?: boolean })[ACTIVITY] === true && origin !== null && origin === activityOrigin(c.api));
  return allowed && headers.get(CSRF_HEADER) === "1" ? h(c) : fail(403, "forbidden");
};

/** Per client address; `prefix` keeps separate budgets in one limiter. */
export const limitByIp =
  (limit: Limit, prefix = ""): Guard =>
  (h) =>
  (c) =>
    c.api.limits[limit].hit(prefix + c.ip) === "ok" ? h(c) : fail(429, "rate_limited");

/** A passkey's answer (in a sign-up too) is larger than other bodies (a public key, and attestation if the device insists). */
export const PASSKEY_BODY_MAX = 16 * 1024;

/**
 * New accounts, per client address. A whole event may sign up behind one address (the venue's
 * Wi-Fi), so past the usual limit those on their way to a pikakutsu (`invite` in the body) have
 * a larger one, as many as the group takes, while that invite goes and there is room. `prefix` as in
 * limitByIp.
 */
export const limitSignUp =
  (prefix = ""): Guard =>
  (h) =>
  async (c) => {
    const { limits, services } = c.api;
    if (limits.signUp.hit(prefix + c.ip) === "ok") return h(c);
    const invite = (await c.body(PASSKEY_BODY_MAX))?.invite;
    const jam = typeof invite === "string" && invite.length <= 64 ? services.groups.jamByCode(invite) : null;
    return jam && services.groups.hasRoom(jam.groupId) && limits.signUpInvited.hit(prefix + c.ip, services.groups.memberLimit(jam.groupId)) === "ok" ? h(c) : fail(429, "rate_limited");
  };

/** Per account; inside signedIn. */
export const limitByAccount =
  (limit: Limit): Guard<SessionCtx> =>
  (h) =>
  (c) =>
    c.api.limits[limit].hit(c.session.accountId) === "ok" ? h(c) : fail(429, "rate_limited");

/** A valid session, without the general rate limit (product photos have their own). */
export const signedIn = (h: Handler<SessionCtx>): Route =>
  guarded((c) => {
    const sessionToken = c.req.cookies.get(c.api.cookies.session);
    const session = sessionToken ? c.api.services.webSessions.authenticate(sessionToken) : null;
    if (!sessionToken || !session) return fail(401, "unauthorized");
    return h(Object.assign(c, { session, sessionToken }));
  });

/**
 * Marks a handler (inside `user`) that a suspended account may still use: what it needs to get
 * its data, sign out and delete the account (src/services/restrictions.ts, scope "all").
 */
export const whileSuspended: Guard = <C extends Ctx>(h: Handler<C>): Handler<C> => Object.assign((c: C) => h(c), { [SUSPENDED_OK]: true });
const SUSPENDED_OK = Symbol("suspended ok");

/**
 * A session and its account, under the general rate limit. Most routes use this. A suspended
 * account gets 403 suspended, except from `whileSuspended` handlers.
 */
export const user = (h: Handler<UserCtx>): Route => {
  const suspendedOk = (h as { [SUSPENDED_OK]?: boolean })[SUSPENDED_OK] === true;
  return signedIn(
    limitByAccount("api")((c) => {
      const p = c.api.services.accounts.get(c.session.accountId);
      if (!p) return fail(401, "unauthorized");
      // Using the site is using Bläkkiskili: it keeps the account from being deleted as inactive
      // (src/bot/inactivity.ts; the warning's push says to open the site). Written at most hourly.
      c.api.services.accounts.touch(p.id);
      if (!suspendedOk && c.api.services.restrictions.blocking(p.id, "all")) return fail(403, "suspended");
      const signedInAs = Object.assign(c, { user: p, admin: c.api.isAdmin(c.session) });
      // What the server words itself (fallback names, announcements) follows the account's language.
      return withLocale(p.locale ?? DEFAULT_LOCALE, () => h(signedInAs));
    }),
  );
};

/**
 * A signed-in person (as `user`), or else, when `visitors` (LOCAL_ACCOUNTS), a signed-out visitor
 * held to the general limit per address. The handler tells them apart by `c.user`, undefined for a visitor.
 */
export const userOrVisitor =
  (visitors: boolean, limit: Limit = "api") =>
  (h: Handler): Route =>
    guarded((c) => {
      const token = c.req.cookies.get(c.api.cookies.session);
      if (token && c.api.services.webSessions.authenticate(token)) return user(h)(c);
      return visitors ? limitByIp(limit, "visitor:")(h)(c) : fail(401, "unauthorized");
    });

/**
 * A personal API token (services/apitokens.ts), sent as `Authorization: Bearer kili_…`: only for
 * /api/v1 (v1.ts). No other guard takes one, and this one takes no session. Its account is
 * `c.user`; there is no `c.session`. An account's tokens share one budget, apart from the site's.
 */
export const apiToken = (h: Handler<TokenCtx>): Route => withApiToken(h);

/**
 * As `apiToken`, for logging a drink: the token must have been made for that. Scripts send no
 * origin, and need none: the token is a credential the script holds, which no page can make a
 * browser send. The outermost guard, for `external` to be seen.
 */
export const loggingApiToken = (h: Handler<TokenCtx>): Route => external(withApiToken(h, "canLog"));

/** As `apiToken`, for what tells more than the estimate: not a token that shows it alone. */
export const readingApiToken = (h: Handler<TokenCtx>): Route => withApiToken(h, "canReadDrinks");

/** As `loggingApiToken`, for adding and removing favourites. */
export const favoritesApiToken = (h: Handler<TokenCtx>): Route => external(withApiToken(h, "canEditFavorites"));

/** As `loggingApiToken`, for adding products everyone sees. */
export const productsApiToken = (h: Handler<TokenCtx>): Route => external(withApiToken(h, "canAddProducts"));

const withApiToken = (h: Handler<TokenCtx>, needs?: keyof ApiTokenRights): Route =>
  guarded((c) => {
    const bearer = /^Bearer +(\S{1,200})$/i.exec(c.req.headers.get("authorization") ?? "")?.[1];
    const access = bearer ? c.api.services.apiTokens.authenticate(bearer) : null;
    const p = access && c.api.services.accounts.get(access.accountId);
    if (!p) return limitByIp("signIn", "api-token:")(() => json({ error: "unauthorized" }, 401, { "www-authenticate": "Bearer" }))(c);
    if (c.api.limits.api.hit(`api-token:${p.id}`) !== "ok") return fail(429, "rate_limited");
    if (c.api.services.restrictions.blocking(p.id, "all")) return fail(403, "suspended");
    if (needs && !access[needs]) return fail(403, needs === "canReadDrinks" ? "estimate_only" : "read_only");
    const known = Object.assign(c, { user: p, tokenRights: access });
    return withLocale(p.locale ?? DEFAULT_LOCALE, () => h(known));
  });

/** How long a sign-in or a confirmation covers what the `confirmed` and `admin` guards protect. */
export const CONFIRM_MS = 10 * MINUTE_MS;

/** How long it covers watching the server's numbers (`adminWatching`): a night. */
export const WATCH_MS = 12 * HOUR_MS;

const recent = (c: SessionCtx, ms = CONFIRM_MS) => c.api.now() - c.session.verifiedAt < ms;

/** The account and session a flow is for: only that session can finish it. */
export const ownerOf = (c: SessionCtx): FlowOwner => ({ accountId: c.session.accountId, sessionHash: c.api.services.webSessions.tokenHash(c.sessionToken) });
export const sameOwner = (a: FlowOwner, b: FlowOwner) => a.accountId === b.accountId && a.sessionHash === b.sessionHash;

/** The account's logins the site can confirm with now (their providers are configured). */
export const confirmMethods = ({ auth, services }: Api, accountId: string): LoginProvider[] => {
  const has = new Set<string>(services.identities.list(accountId).map((i) => i.platform));
  return auth.providers.filter((p) => has.has(p));
};

/**
 * Inside `user`, for what someone with a stolen session must not do: take all the data, delete the
 * account, or add and remove logins (which would make the theft permanent). The person must have
 * signed in or confirmed with one of the account's logins lately (api/confirm.ts); otherwise 403
 * confirm_needed, which the page answers by asking them to (web/src/lib/auth/stepup.svelte.ts).
 */
export const confirmed: Guard<SessionCtx> = (h) => (c) => (recent(c) ? h(c) : fail(403, "confirm_needed"));

/**
 * As `confirmed`, but lets through an account none of whose logins work on the site any more: it has
 * nothing to confirm with. Only for getting its data out and deleting the account, never for what
 * would give whoever holds the session a lasting way in (logins, passkeys, API tokens).
 */
export const confirmedIfPossible: Guard<SessionCtx> = (h) => (c) => (confirmMethods(c.api, c.session.accountId).length === 0 ? h(c) : confirmed(h)(c));

/** A passkey approved for /admin was used in this session lately. */
export const adminPasskey = (c: SessionCtx, ms = CONFIRM_MS): boolean => {
  const passkey = lastPasskey(c, ms);
  return passkey !== null && passkey.adminSince !== null;
};

/** The account's passkey used in this session lately, or null. */
const lastPasskey = (c: SessionCtx, ms: number) => {
  const passkey = recent(c, ms) && c.session.verifiedPasskey ? c.api.services.passkeys.get(c.session.verifiedPasskey) : null;
  return passkey?.accountId === c.session.accountId ? passkey : null;
};

/**
 * Not an admin: the same answer as for a path that doesn't exist, suspended or not. (Admins
 * can't be restricted.) An admin must also have used a passkey lately, one approved for this on the
 * server (src/ops/adminpasskeys.ts): a passkey can't be phished, or made with a leaked bot token.
 * Without PASSKEYS there are none, and any of the account's logins will do.
 */
export const admin = (h: Handler<UserCtx>): Route => adminWithin(CONFIRM_MS, h);

/**
 * As `admin`, but the passkey may have been used up to WATCH_MS ago: for the tiles that keep up while
 * the admin page is open. Only for what is of no use to someone with a stolen session: numbers
 * about the machine, never people's data, and nothing that changes anything.
 */
export const adminWatching = (h: Handler<UserCtx>): Route => adminWithin(WATCH_MS, h);

const adminWithin = (ms: number, h: Handler<UserCtx>): Route =>
  user(
    whileSuspended((c) => {
      if (!c.admin) return fail(404, "not_found");
      if (!c.api.auth.providers.includes("passkey")) return recent(c, ms) ? h(c) : fail(403, "confirm_needed");
      if (!lastPasskey(c, ms)) return fail(403, "passkey_needed");
      return adminPasskey(c, ms) ? h(c) : fail(403, "passkey_not_approved");
    }),
  );

/**
 * Event screens are authorised by the link's token, kept in a cookie after /api/screen/open, or
 * sent as `Authorization: Bearer <token>` by the Discord Activity (its page is in Discord's
 * iframe, where our cookies aren't sent). A bearer token is a credential the page holds, not an
 * ambient one, so it needs no origin check. A valid bearer token is rate limited by itself: every
 * Activity viewer comes through Discord's proxy, so their addresses are the proxy's.
 */
export const screen = (h: (c: Ctx, access: ScreenAccess) => Response | Promise<Response>): Route => {
  const byCookie = limitByIp(
    "api",
    "screen:",
  )((c) => {
    const token = c.req.cookies.get(c.api.cookies.screen);
    const access = token ? c.api.services.screens.authenticate(token) : null;
    return access ? h(c, access) : fail(401, "unauthorized");
  });
  return guarded((c) => {
    const bearer = /^Bearer ([A-Za-z0-9_-]{1,200})$/.exec(c.req.headers.get("authorization") ?? "")?.[1];
    if (!bearer) return byCookie(c);
    const access = c.api.services.screens.authenticate(bearer);
    if (!access) return limitByIp("api", "screen:")(() => fail(401, "unauthorized"))(c);
    return c.api.limits.api.hit(`screen-token:${access.hash}`) === "ok" ? h(c, access) : fail(429, "rate_limited");
  });
};
