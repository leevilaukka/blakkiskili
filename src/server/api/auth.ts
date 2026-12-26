// The site's config, signing in (Telegram's login page, the bot's Mini App or a /web link) and signing out.

import { CATALOG } from "../../lib/catalog.ts";
import { toStandardDrinks } from "../../lib/units.ts";
import type { Config } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import { verifyMiniAppInitData, verifyTelegramLogin } from "../telegram.ts";
import type { Api, Routes, SignupTicket } from "./context.ts";
import { loginLinkRequest } from "../schemas.ts";
import { limitByIp, user, whileSuspended } from "./guards.ts";
import { withHeaders } from "./logins.ts";

export function authRoutes({ services, opts, cookies, live, now, auth }: Api): Routes {
  const signInLimit = limitByIp("signIn");
  const signedIn = (sessionToken: string, expiresAt: number) =>
    json({ ok: true }, 200, { "set-cookie": cookies.set(cookies.session, sessionToken, expiresAt) });
  // Telegram has said who they are, but they have no account: the sign-up form (POST
  // /api/auth/signup) may make one for this login, named as the bot would name them.
  const notRegistered = (telegramId: number, names: SignupTicket["names"], headers = new Headers()) => {
    const ticket = auth.flows.signup.put({ ref: { platform: "telegram", platformUserId: telegramId }, names });
    headers.append("set-cookie", cookies.set(cookies.signup, ticket, now() + auth.flows.signup.ttlMs));
    return withHeaders(fail(404, "not_registered"), headers);
  };
  const signedOut = (data: object) => json({ ok: true, ...data }, 200, { "set-cookie": cookies.clear(cookies.session) });

  return {
    "/api/config": {
      GET: () =>
        json({
          botUsername: typeof opts.botUsername === "function" ? opts.botUsername() : opts.botUsername,
          botId: Number(opts.botToken.split(":")[0]), // public: the part of the token before the colon
          catalogue: services.products.ready,
          barcodes: services.barcodes.enabled || services.products.enabled,
          loginProviders: auth.providers,
          localAccounts: auth.local,
          push: opts.pushPublicKey !== undefined,
          castAppId: opts.castAppId ?? null,
          version: opts.version ? { commit: opts.version.commit, url: opts.version.url ?? null } : null,
          discordActivity: opts.discordActivity?.applicationId ?? null,
          // The bot is the same application as the Discord sign-in. Scopes as in RUNBOOK §9.
          discordInvite:
            opts.discordBot && opts.auth?.discord
              ? `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: opts.auth.discord.clientId, scope: "bot applications.commands", integration_type: "0" })}`
              : null,
          discordUserInstall:
            opts.discordBot && opts.auth?.discord && opts.discordUserInstall
              ? `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: opts.auth.discord.clientId, scope: "applications.commands", integration_type: "1" })}`
              : null,
          presets: CATALOG.flatMap((c) =>
            c.presets.map((pr) => ({
              id: pr.id,
              name: pr.name,
              ...(pr.nameEn ? { nameEn: pr.nameEn } : {}),
              ...(pr.nameSv ? { nameSv: pr.nameSv } : {}),
              standardDrinks: toStandardDrinks(pr.mg / 1000),
              kcal: pr.kcal,
              category: c.id as "miedot" | "viinit" | "shotit",
            })),
          ),
        } satisfies Config),
    },

    "/api/auth/telegram": {
      POST: signInLimit(async (c) => {
        const data = await c.body();
        if (!data) return fail(400, "bad_request");
        const check = verifyTelegramLogin(data, opts.botToken, now());
        if (!check.ok) return fail(check.reason === "expired" ? 401 : 400, check.reason);
        const identityId = services.identities.key({ platform: "telegram", platformUserId: check.telegramId });
        const accountId = services.identities.accountOf(identityId);
        if (!accountId) return notRegistered(check.telegramId, check.names);
        const { sessionToken, expiresAt } = services.webSessions.createSession(accountId, identityId);
        return signedIn(sessionToken, expiresAt);
      }),
    },

    // The bot's Mini App (web/src/lib/app/miniapp.ts): the page opened inside Telegram posts its launch
    // data, signed by Telegram for whoever opened it. Every launch does this, so a browser already
    // signed in with that same Telegram login keeps its session instead of piling up new ones; one
    // signed in as anyone else is signed out (its live pages too), then signed in as this person if
    // they have an account. (A Telegram app with several accounts shares one webview's cookies.)
    "/api/auth/telegram/miniapp": {
      POST: signInLimit(async (c) => {
        const data = await c.body();
        if (!data) return fail(400, "bad_request");
        const check = verifyMiniAppInitData(data.initData, opts.botToken, now());
        if (!check.ok) return fail(check.reason === "expired" ? 401 : 400, check.reason);
        const identityId = services.identities.key({ platform: "telegram", platformUserId: check.telegramId });
        const accountId = services.identities.accountOf(identityId);
        const current = c.req.cookies.get(cookies.session);
        const existing = current ? services.webSessions.authenticate(current) : null;
        if (accountId && existing?.accountId === accountId && existing.identityId === identityId) return json({ ok: true });
        if (current) {
          services.webSessions.revoke(current);
          live.endSession(current);
        }
        // Someone without an account sees nobody's data, not the last person's in this webview, and
        // may create one.
        if (!accountId) {
          const headers = new Headers();
          if (current) headers.append("set-cookie", cookies.clear(cookies.session));
          return notRegistered(check.telegramId, check.names, headers);
        }
        const { sessionToken, expiresAt } = services.webSessions.createSession(accountId, identityId);
        return signedIn(sessionToken, expiresAt);
      }),
    },

    "/api/auth/link": {
      POST: signInLimit(async (c) => {
        const data = await c.parse(loginLinkRequest);
        if (!data) return fail(400, "bad_request");
        const redeemed = services.webSessions.redeemLoginLink(data.token);
        if (!redeemed) return fail(401, "invalid_link");
        return signedIn(redeemed.sessionToken, redeemed.expiresAt);
      }),
    },

    // This browser's open live pages are told to stop too.
    "/api/auth/logout": {
      POST: user(whileSuspended((c) => {
        services.webSessions.revoke(c.sessionToken!);
        live.endSession(c.sessionToken!);
        return signedOut({});
      })),
    },

    // Every browser signed in to this account, this one included; open live pages are told to stop.
    "/api/auth/logout-all": {
      POST: user(whileSuspended((c) => {
        const sessions = services.webSessions.revokeAll(c.user.id);
        live.endOwner(c.user.id);
        return signedOut({ sessions });
      })),
    },

    "/api/auth/sessions": {
      GET: user((c) => json({ count: services.webSessions.count(c.user.id) })),
    },
  };
}
