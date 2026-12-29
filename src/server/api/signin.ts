// Signing a browser in, the same for every way of doing it (auth.ts, logins.ts, passkeys.ts).

import type { SignInProof } from "../../services/websessions.ts";
import type { Ctx } from "./context.ts";

/**
 * Ends the session this browser has had until now, whoever's it is, and its live pages. Its cookie is
 * about to be replaced or cleared: left alone, the session would stay valid until it expires, with no
 * browser to sign it out from. Returns whether there was a cookie.
 */
export function endCurrentSession(c: Ctx): boolean {
  const { services, cookies, live } = c.api;
  const current = c.req.cookies.get(cookies.session);
  if (!current) return false;
  services.webSessions.revoke(current);
  live.endSession(current);
  return true;
}

/** Signs this browser in to the account, in place of the session it had. Returns the Set-Cookie value. */
export function startSession(c: Ctx, accountId: string, identityId: string | null, proof: SignInProof = {}): string {
  const { services, cookies } = c.api;
  endCurrentSession(c);
  const { sessionToken, expiresAt } = services.webSessions.createSession(accountId, identityId, proof);
  return cookies.set(cookies.session, sessionToken, expiresAt);
}
