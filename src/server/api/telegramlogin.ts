// Telegram's login page (oauth.telegram.org), which the browser visits to sign in or to add Telegram
// to an account. It comes back to `/login` or `/settings` with the signed fields in the fragment,
// and the page posts them.
//
//   POST /api/auth/telegram/start        → { state }, POST /api/auth/telegram       (auth.ts)
//   POST /api/auth/telegram/link/start   → { state }, POST /api/auth/telegram/link  (logins.ts)
//
// Telegram's signature says who signed in at Telegram, not that this browser asked for it. Without
// that, a link carrying the sender's own fresh sign-in would add the sender's Telegram to the
// account of whoever opened it. So, as with the OAuth logins, a visit starts here: its state goes to
// Telegram and back in the return address, and its key in an HttpOnly cookie. Both must match, once.

import { randomBytes } from "node:crypto";
import { fail, json } from "../http.ts";
import { verifyTelegramLogin, type LoginCheck } from "../telegram.ts";
import type { Api, Ctx, TelegramFlow } from "./context.ts";

/** `link`: the account and session Telegram is being added to; null when signing in. */
export function startTelegram({ auth, cookies, now }: Api, link: TelegramFlow["link"]): Response {
  const flows = auth.flows.telegram;
  const state = randomBytes(16).toString("base64url");
  const key = flows.put({ state, link });
  return json({ state }, 200, { "set-cookie": cookies.set(cookies.telegram, key, now() + flows.ttlMs) });
}

/** Who signed in at Telegram, on a visit this browser started for the same purpose; or the refusal. */
export async function finishTelegram({ auth, cookies, opts, now }: Api, c: Ctx, link: TelegramFlow["link"]): Promise<Extract<LoginCheck, { ok: true }> | Response> {
  const data = await c.body();
  if (!data) return fail(400, "bad_request");
  const flow = auth.flows.telegram.take(c.req.cookies.get(cookies.telegram));
  if (!flow || data.state !== flow.state || flow.link?.accountId !== link?.accountId || flow.link?.sessionHash !== link?.sessionHash) {
    return fail(401, "invalid_state");
  }
  const check = verifyTelegramLogin(data.user, opts.botToken, now());
  return check.ok ? check : fail(check.reason === "expired" ? 401 : 400, check.reason);
}
