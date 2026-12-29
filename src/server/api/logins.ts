// Sign-in methods besides Telegram, and the logins of an account.
//
//   Discord / Google / Microsoft / GitHub (only when configured, see Config.auth; otherwise the routes don't exist):
//     POST /api/auth/<p>/start      → { url }: the provider's page; the browser goes there
//     POST /api/auth/<p>/link       → the same, to add the login to the signed-in account
//     POST /api/auth/<p>/confirm    → the same, to confirm with it (confirm.ts)
//     GET  /api/auth/<p>/callback   ← the provider sends the browser back here; we redirect to
//                                     /login#signedin, /signup (a new person), /settings#linked=<p>, /settings#confirmed,
//                                     or #error=<code> on the page it came from
//   Sign-up (a login that worked but has no account yet, Telegram's too, a Mini App launch without one, or a new passkey):
//     GET  /api/auth/signup         → { method, name } while a sign-up is waiting (name: the
//                                     platform's, which the account takes; Telegram)
//     POST /api/auth/signup         ← SignupRequest
//   The account's logins (Settings):
//     GET    /api/auth/logins       → LoginsView
//     DELETE /api/auth/logins/:platform
//     POST   /api/auth/telegram/link/start, /api/auth/telegram/link: adding Telegram to the account (telegramlogin.ts)
//
// The OAuth state, nonce and PKCE verifier stay on the server (authflows.ts) under a random key in
// an HttpOnly cookie, so the callback only works in the browser that started it. Linking keeps the
// session that asked for it (its hash) and checks it is still signed in to that account when the
// provider sends the browser back. Accounts are never merged, and an email address never links
// anything: see Identities.link.

import { DEFAULT_LOCALE, isLocale } from "../../i18n.ts";
import { isGender, isValidHeight, isValidWeight, webName, type NewProfile } from "../../services/accounts.ts";
import { isPlatform, type Platform } from "../../lib/ids.ts";
import { isSignupSource, type LoginPlatform, type LoginsView } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import { localAccountEventRequest, signupSourceRequest } from "../schemas.ts";
import type { Api, Ctx, FlowPurpose, Handler, OAuthPlatform, Routes } from "./context.ts";
import { ownerOf } from "./confirm.ts";
import { confirmed, limitByAccount, limitByIp, limitSignUp, PASSKEY_BODY_MAX, user, whileSuspended } from "./guards.ts";
import { finishPasskeySignup } from "./passkeys.ts";
import { finishTelegram, startTelegram } from "./telegramlogin.ts";

/** A 303 to a page of the site, setting and clearing cookies on the way. */
function redirect(path: string, cookies: string[] = []): Response {
  const headers = new Headers({ location: path, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 303, headers });
}

/** The body of a sign-up, checked; or the error code to answer with. */
export function readSignup(
  data: Record<string, unknown> | null,
  names?: { name: string; fullName: string },
): { profile: NewProfile } | { error: string } {
  if (!data) return { error: "bad_request" };
  if (data.acceptTerms !== true) return { error: "terms_not_accepted" };
  // A login whose platform names the person (Telegram) needs no typed name.
  const name = names ? names.name : webName(data.name);
  if (!name) return { error: "invalid_user_name" };
  const { weight, height, gender } = data;
  if (!(typeof weight === "number" && isValidWeight(weight))) return { error: "invalid_weight" };
  if (!(typeof height === "number" && isValidHeight(height))) return { error: "invalid_height" };
  if (!(typeof gender === "string" && isGender(gender))) return { error: "invalid_gender" };
  // The site's language at sign-up becomes the account's (bots and site); Finnish when not given.
  const locale = isLocale(data.locale) ? data.locale : DEFAULT_LOCALE;
  return { profile: { name, ...(names ? { fullName: names.fullName } : { typedName: true }), weight, height, gender, locale } };
}

export function loginRoutes(api: Api): Routes {
  const { services, cookies, auth, now, opts } = api;
  const { flows } = auth;
  const signInLimit = limitByIp("signIn");
  const changeLimit = limitByAccount("loginChange");
  const usable = (p: Platform) => (auth.providers as readonly string[]).includes(p);

  const sessionCookie = (accountId: string, identityId: string, passkeyId?: string) => {
    const { sessionToken, expiresAt } = services.webSessions.createSession(accountId, identityId, { passkeyId });
    return cookies.set(cookies.session, sessionToken, expiresAt);
  };
  const flowCookie = (name: string, key: string, ttlMs: number) => cookies.set(name, key, now() + ttlMs);

  // ---------- OAuth providers ----------

  const start =
    (platform: OAuthPlatform, purpose: FlowPurpose): Handler =>
    async (c) => {
      const client = auth.oauth[platform]!;
      const source = purpose === "login" ? (await c.body())?.source : undefined;
      const s = client.start();
      const key = flows.oauth.put({
        platform,
        state: s.state,
        nonce: s.nonce,
        verifier: s.verifier,
        purpose,
        owner: purpose === "login" ? null : ownerOf(c),
        source: isSignupSource(source) ? source : null,
      });
      return json({ url: s.url }, 200, { "set-cookie": flowCookie(cookies.oauth, key, flows.oauth.ttlMs) });
    };

  const callback =
    (platform: OAuthPlatform): Handler =>
    async (c) => {
      const flow = flows.oauth.take(c.req.cookies.get(cookies.oauth));
      const clear = [cookies.clear(cookies.oauth)];
      // The page forgets where the person came from when it goes to the provider: give it back.
      const from = flow?.source ? `?from=${flow.source}` : "";
      const back = flow?.owner ? "/settings" : `/login${from}`;
      const failed = (code: string) => redirect(`${back}#${flow?.purpose === "confirm" ? "confirm_error" : "error"}=${code}`, clear);
      const q = c.url.searchParams;
      const code = q.get("code");
      if (!flow || flow.platform !== platform || q.get("state") !== flow.state) return failed("invalid_state");
      if (q.get("error") || !code || code.length > 2048) return failed("cancelled");
      if (platform === "discord" && q.get("iss") !== "https://discord.com") return failed("provider_failed");

      const result = await auth.oauth[platform]!.finish(code, flow.verifier, flow.nonce);
      if (!result.ok) return failed("provider_failed");
      const ref = { platform, platformUserId: result.sub };

      if (flow.owner) {
        const session = services.webSessions.byHash(flow.owner.sessionHash);
        if (session?.accountId !== flow.owner.accountId) return failed("unauthorized");
        if (flow.purpose === "confirm") {
          if (services.identities.accountOf(services.identities.key(ref)) !== session.accountId) return failed("confirm_other_login");
          services.webSessions.confirm(flow.owner.sessionHash);
          return redirect("/settings#confirmed", clear);
        }
        const r = services.identities.link(session.accountId, ref);
        return r === "ok" ? redirect(`/settings#linked=${platform}`, clear) : failed(r);
      }

      const identityId = services.identities.key(ref);
      const accountId = services.identities.accountOf(identityId);
      if (accountId) return redirect("/login#signedin", [...clear, sessionCookie(accountId, identityId)]);
      // Signed in fine, but nobody has this login yet: the sign-up form may create an account for it.
      const ticket = flows.signup.put({ ref });
      return redirect(`/signup${from}`, [...clear, flowCookie(cookies.signup, ticket, flows.signup.ttlMs)]);
    };

  const oauthRoutes: Routes = {};
  for (const platform of Object.keys(auth.oauth) as OAuthPlatform[]) {
    oauthRoutes[`/api/auth/${platform}/start`] = { POST: signInLimit(start(platform, "login")) };
    oauthRoutes[`/api/auth/${platform}/link`] = { POST: user(confirmed(changeLimit(start(platform, "link")))) };
    oauthRoutes[`/api/auth/${platform}/confirm`] = { POST: user(whileSuspended(start(platform, "confirm"))) };
    oauthRoutes[`/api/auth/${platform}/callback`] = { GET: signInLimit(callback(platform)) };
  }

  // ---------- Sign-up ----------

  const signup = async (c: Ctx): Promise<Response> => {
    const data = await c.body(PASSKEY_BODY_MAX);
    const waiting = data?.passkey === undefined ? flows.signup.peek(c.req.cookies.get(cookies.signup)) : null;
    const checked = readSignup(data, waiting?.names);
    if ("error" in checked) return fail(checked.error === "bad_request" ? 400 : 422, checked.error);
    const source = isSignupSource(data!.source) ? data!.source : null;

    if (data!.passkey !== undefined) {
      if (!auth.providers.includes("passkey")) return fail(404, "not_found");
      const r = await finishPasskeySignup(api, c, data!.passkey, checked.profile);
      if (!r.ok) return fail(r.status, r.error);
      if (source) services.stats.recordSourcedAccount(source, "passkey");
      return json({ ok: true }, 200, { "set-cookie": sessionCookie(r.accountId, r.identityId, r.passkeyId) });
    }

    const ticket = flows.signup.take(c.req.cookies.get(cookies.signup));
    if (!ticket) return fail(401, "no_signup");
    const identityId = services.identities.key(ticket.ref);
    // Two tabs: the other one made the account already. Sign in to it as it is.
    const existing = services.identities.accountOf(identityId);
    const accountId = existing ?? services.accounts.register(ticket.ref, checked.profile).profile.id;
    if (!existing && source) services.stats.recordSourcedAccount(source, ticket.ref.platform);
    const headers = new Headers();
    headers.append("set-cookie", sessionCookie(accountId, identityId));
    headers.append("set-cookie", cookies.clear(cookies.signup));
    return withHeaders(json({ ok: true }), headers);
  };

  // ---------- Logins ----------

  const loginsView = (c: Ctx): LoginsView => ({
    logins: services.identities.list(c.user.id).map((i) => ({
      platform: i.platform as LoginPlatform,
      createdAt: i.createdAt,
      current: i.id === c.session.identityId,
      usable: usable(i.platform),
    })),
    passkeys: services.passkeys.list(c.user.id).map((p) => ({ id: p.id, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.id === c.session.passkeyId })),
  });

  return {
    ...oauthRoutes,

    // Known links to the site (SIGNUP_SOURCES): a signed-out visit, or a local account begun after
    // one. A daily count, never who. Accounts are counted where they are made.
    "/api/signup-source": {
      POST: limitByIp("api", "source:")(async (c) => {
        const e = await c.parse(signupSourceRequest);
        if (!e || (e.event === "local" && !auth.local)) return fail(400, "bad_request");
        services.stats.recordSignupSource(e.source, e.event);
        return json({ ok: true });
      }),
    },

    // The site used without an account (LOCAL_ACCOUNTS): begun, and each day's use once per browser.
    // A daily count, never who.
    "/api/local-account/event": {
      POST: limitByIp("api", "local:")(async (c) => {
        const e = await c.parse(localAccountEventRequest);
        if (!e || !auth.local) return fail(400, "bad_request");
        services.stats.recordLocalAccount(e.event);
        return json({ ok: true });
      }),
    },

    "/api/auth/signup": {
      GET: signInLimit((c) => {
        const ticket = flows.signup.peek(c.req.cookies.get(cookies.signup));
        return ticket ? json({ method: ticket.ref.platform, name: ticket.names?.name ?? null }) : fail(404, "no_signup");
      }),
      POST: limitSignUp()(signup),
    },

    "/api/auth/logins": {
      GET: user((c) => json(loginsView(c))),
    },

    // Removing a login. Not the one this browser is signed in with (that would sign it out
    // mid-click; sign in another way first), never the last one, and never so that only logins
    // the site can't currently sign in with are left.
    "/api/auth/logins/:platform": {
      DELETE: user(confirmed(changeLimit((c) => {
        const platform = c.param("platform", /^[a-z]{1,16}$/);
        if (!platform || !isPlatform(platform)) return fail(404, "not_found");
        const all = services.identities.list(c.user.id);
        const target = all.find((i) => i.platform === platform);
        if (!target) return fail(404, "not_found");
        if (target.id === c.session.identityId) return fail(409, "current_login");
        if (!all.some((i) => i.id !== target.id && usable(i.platform))) return fail(409, "last_login");
        const r = services.identities.unlink(c.user.id, platform);
        if (r === "last") return fail(409, "last_login");
        return json(loginsView(c));
      }))),
    },

    // Adds Telegram to an account made on the website. The browser went to Telegram's login page
    // and came back to /settings?state=…#tgAuthResult=…, like signing in (see telegramlogin.ts).
    "/api/auth/telegram/link/start": {
      POST: user(confirmed(changeLimit((c) => startTelegram(api, "link", ownerOf(c))))),
    },

    "/api/auth/telegram/link": {
      POST: user(async (c) => {
        const check = await finishTelegram(api, c, "link", ownerOf(c));
        if (check instanceof Response) return check;
        const r = services.identities.link(c.user.id, { platform: "telegram", platformUserId: check.telegramId });
        return r === "ok" ? json(loginsView(c)) : fail(409, r);
      }),
    },
  };
}

/** `res` with these extra headers (Set-Cookie may repeat). */
export function withHeaders(res: Response, extra: Headers): Response {
  const headers = new Headers(res.headers);
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(res.body, { status: res.status, headers });
}
