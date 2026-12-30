// Confirming again: a signed-in person proves with one of the account's own logins that they are
// still the one using this session. The `confirmed` and `admin` guards (guards.ts) ask for it before
// what a stolen session must not do.
//
//   GET  /api/auth/confirm                    → ConfirmInfo: which logins can be used
//   POST /api/auth/confirm/passkey/options    → options for navigator.credentials.get()
//   POST /api/auth/confirm/passkey            ← its answer
//   POST /api/auth/confirm/telegram/start     → { state }: to Telegram's login page (telegramlogin.ts)
//   POST /api/auth/confirm/telegram           ← TelegramReturn
//   POST /api/auth/<p>/confirm                → { url }: to an OAuth provider, back through its callback (logins.ts)
//
// In the Mini App a new launch does it (POST /api/auth/telegram/miniapp, auth.ts): Telegram signs one.
// These work for a suspended account too, which must be able to get its data and delete it.

import type { ConfirmInfo } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, FlowOwner, Routes, SessionCtx } from "./context.ts";
import { confirmMethods, PASSKEY_BODY_MAX, user, whileSuspended } from "./guards.ts";
import { checkPasskey, passkeyOptions } from "./passkeys.ts";
import { finishTelegram, startTelegram } from "./telegramlogin.ts";

/** The account and session a flow is for. */
export const ownerOf = (c: SessionCtx): FlowOwner => ({ accountId: c.session.accountId, sessionHash: c.api.services.webSessions.tokenHash(c.sessionToken) });

export function confirmRoutes(api: Api): Routes {
  const { services, auth, cookies } = api;
  const routes: Routes = {
    "/api/auth/confirm": {
      GET: user(whileSuspended((c) => json({ methods: confirmMethods(api, c.user.id) } satisfies ConfirmInfo))),
    },

    "/api/auth/confirm/telegram/start": {
      POST: user(whileSuspended((c) => startTelegram(api, "confirm", ownerOf(c)))),
    },

    "/api/auth/confirm/telegram": {
      POST: user(
        whileSuspended(async (c) => {
          const owner = ownerOf(c);
          const check = await finishTelegram(api, c, "confirm", owner);
          if (check instanceof Response) return check;
          const login = services.identities.key({ platform: "telegram", platformUserId: check.telegramId });
          if (services.identities.accountOf(login) !== owner.accountId) return fail(403, "confirm_other_login");
          services.webSessions.confirm(owner.sessionHash);
          return json({ ok: true });
        }),
      ),
    },
  };
  if (!auth.providers.includes("passkey")) return routes;

  return {
    ...routes,
    "/api/auth/confirm/passkey/options": {
      POST: user(
        whileSuspended((c) =>
          passkeyOptions(
            api,
            (challenge) => ({ kind: "confirm", challenge, owner: ownerOf(c) }),
            // Only this account's own, so the browser doesn't offer another account's.
            services.passkeys.list(c.user.id),
          ),
        ),
      ),
    },

    "/api/auth/confirm/passkey": {
      POST: user(
        whileSuspended(async (c) => {
          const data = await c.body(PASSKEY_BODY_MAX);
          const flow = auth.flows.passkey.take(c.req.cookies.get(cookies.passkey));
          const owner = ownerOf(c);
          if (flow?.kind !== "confirm" || flow.owner.accountId !== owner.accountId || flow.owner.sessionHash !== owner.sessionHash) return fail(401, "passkey_expired");
          const passkey = await checkPasskey(api, data?.response, flow.challenge);
          if (passkey instanceof Response) return passkey;
          if (passkey.accountId !== owner.accountId) return fail(403, "confirm_other_login");
          services.webSessions.confirm(owner.sessionHash, { passkeyId: passkey.id });
          return json({ ok: true });
        }),
      ),
    },
  };
}
