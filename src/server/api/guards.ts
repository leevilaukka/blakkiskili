// Guards wrap a handler with a check, so what a route needs is written where the route is:
//
//   "/api/drinks": { GET: user(c => …) }
//
// Security model:
//   - A session is an opaque random token in an HttpOnly cookie (services/websessions.ts).
//   - Every state-changing request must come from our own origin (Origin header) and carry a
//     custom header, which a cross-site form can't send. Login is covered too (login CSRF).
//     app.ts applies this to every route.
//   - Rate limits: per client address for sign-in, per account for everything else.
//   - Nothing here takes an account id from the request: the account is always the session's.
//   - Admin: see Api.isAdmin.

import type { ScreenAccess } from "../../services/screens.ts";
import { DEFAULT_LOCALE, withLocale } from "../../i18n.ts";
import { fail } from "../http.ts";
import type { Api, Ctx, Handler } from "./context.ts";

export type Guard = (h: Handler) => Handler;
type Limit = keyof Api["limits"];

const CSRF_HEADER = "x-kili";

/**
 * Marks a handler that authenticates requests itself instead of by their origin: Discord's
 * interactions (signed with the application's key) come from Discord's servers, not from a page.
 */
export const external = (h: Handler): Handler => Object.assign((c: Ctx) => h(c), { [EXTERNAL]: true });
const EXTERNAL = Symbol("external");

/**
 * Marks a handler the Discord Activity calls: besides our own origin it accepts exactly the
 * Activity's, https://<application id>.discordsays.com (Discord's proxy in front of this site),
 * still with the custom header. Only when the Activity is configured.
 */
export const fromActivity = (h: Handler): Handler => Object.assign((c: Ctx) => h(c), { [ACTIVITY]: true });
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
 * a larger one, while that invite goes and its group has room. `prefix` as in limitByIp.
 */
export const limitSignUp =
  (prefix = ""): Guard =>
  (h) =>
  async (c) => {
    const { limits, services } = c.api;
    if (limits.signUp.hit(prefix + c.ip) === "ok") return h(c);
    const invite = (await c.body(PASSKEY_BODY_MAX))?.invite;
    const jam = typeof invite === "string" && invite.length <= 64 ? services.groups.jamByCode(invite) : null;
    return jam && services.groups.hasRoom(jam.groupId) && limits.signUpInvited.hit(prefix + c.ip) === "ok" ? h(c) : fail(429, "rate_limited");
  };

/** Per account; inside signedIn. */
export const limitByAccount =
  (limit: Limit): Guard =>
  (h) =>
  (c) =>
    c.api.limits[limit].hit(c.session.accountId) === "ok" ? h(c) : fail(429, "rate_limited");

/** A valid session, without the general rate limit (product photos have their own). */
export const signedIn: Guard = (h) => (c) => {
  const token = c.req.cookies.get(c.api.cookies.session);
  const session = token ? c.api.services.webSessions.authenticate(token) : null;
  if (!session) return fail(401, "unauthorized");
  c.session = session;
  c.sessionToken = token;
  return h(c);
};

/**
 * Marks a handler (inside `user`) that a suspended account may still use: what it needs to get
 * its data, sign out and delete the account (src/services/restrictions.ts, scope "all").
 */
export const whileSuspended = (h: Handler): Handler => Object.assign((c: Ctx) => h(c), { [SUSPENDED_OK]: true });
const SUSPENDED_OK = Symbol("suspended ok");

/**
 * A session and its account, under the general rate limit. Most routes use this. A suspended
 * account gets 403 suspended, except from `whileSuspended` handlers.
 */
export const user: Guard = (h) => {
  const suspendedOk = (h as { [SUSPENDED_OK]?: boolean })[SUSPENDED_OK] === true;
  return signedIn(
    limitByAccount("api")((c) => {
      const p = c.api.services.accounts.get(c.session.accountId);
      if (!p) return fail(401, "unauthorized");
      // Using the site is using Bläkkiskili: it keeps the account from being deleted as inactive
      // (src/bot/inactivity.ts; the warning's push says to open the site). Written at most hourly.
      c.api.services.accounts.touch(p.id);
      if (!suspendedOk && c.api.services.restrictions.blocking(p.id, "all")) return fail(403, "suspended");
      c.user = p;
      c.admin = c.api.isAdmin(c.session);
      // What the server words itself (fallback names, announcements) follows the account's language.
      return withLocale(p.locale ?? DEFAULT_LOCALE, () => h(c));
    }),
  );
};

/**
 * A signed-in person (as `user`), or else, when `visitors` (LOCAL_ACCOUNTS), a signed-out visitor
 * held to the general limit per address. The handler tells them apart with `c.hasUser`.
 */
export const userOrVisitor =
  (visitors: boolean, limit: Limit = "api"): Guard =>
  (h) =>
  (c) => {
    const token = c.req.cookies.get(c.api.cookies.session);
    if (token && c.api.services.webSessions.authenticate(token)) return user(h)(c);
    return visitors ? limitByIp(limit, "visitor:")(h)(c) : fail(401, "unauthorized");
  };

/**
 * Not an admin: the same answer as for a path that doesn't exist, suspended or not. (Admins
 * can't be restricted.)
 */
export const admin: Guard = (h) => user(whileSuspended((c) => (c.admin ? h(c) : fail(404, "not_found"))));

/**
 * Event screens are authorised by the link's token, kept in a cookie after /api/screen/open, or
 * sent as `Authorization: Bearer <token>` by the Discord Activity (its page is in Discord's
 * iframe, where our cookies aren't sent). A bearer token is a credential the page holds, not an
 * ambient one, so it needs no origin check. A valid bearer token is rate limited by itself: every
 * Activity viewer comes through Discord's proxy, so their addresses are the proxy's.
 */
export const screen = (h: (c: Ctx, access: ScreenAccess) => Response | Promise<Response>): Handler => {
  const byCookie = limitByIp(
    "api",
    "screen:",
  )((c) => {
    const token = c.req.cookies.get(c.api.cookies.screen);
    const access = token ? c.api.services.screens.authenticate(token) : null;
    return access ? h(c, access) : fail(401, "unauthorized");
  });
  return (c) => {
    const bearer = /^Bearer ([A-Za-z0-9_-]{1,200})$/.exec(c.req.headers.get("authorization") ?? "")?.[1];
    if (!bearer) return byCookie(c);
    const access = c.api.services.screens.authenticate(bearer);
    if (!access) return limitByIp("api", "screen:")(() => fail(401, "unauthorized"))(c);
    return c.api.limits.api.hit(`screen-token:${access.hash}`) === "ok" ? h(c, access) : fail(429, "rate_limited");
  };
};
