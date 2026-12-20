// GitHub sign-in: an OAuth app's web flow with PKCE (GitHub isn't OpenID Connect, so there is no
// ID token: the access token asks GET /user who signed in).
//
// No scope is asked for, which gives read-only access to public information. Of /user's answer
// only the numeric `id` is used: it never changes, unlike the login name. The access token is
// thrown away at once, and nothing else from GitHub is stored; the id becomes an identity key (an
// HMAC) like a Telegram id. GitHub isn't a chat platform, so no contact is kept either.

import { createHash, randomBytes } from "node:crypto";
import type { OAuthClient } from "../config.ts";
import type { OidcResult, OidcStart } from "./oidc.ts";

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const USER_URL = "https://api.github.com/user";
const TIMEOUT_MS = 10_000;
/** GitHub's API refuses requests without a User-Agent. */
const API_HEADERS = { accept: "application/vnd.github+json", "user-agent": "Blakkiskili", "x-github-api-version": "2022-11-28" };

const b64url = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString("base64url");
const random = () => b64url(randomBytes(32));

export class GitHubClient {
  constructor(
    private readonly client: OAuthClient,
    private readonly redirectUri: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  start(): OidcStart {
    const state = random();
    const verifier = random();
    const q = new URLSearchParams({
      client_id: this.client.clientId,
      redirect_uri: this.redirectUri,
      state,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      // Shared devices: always ask which account, never sign in silently as whoever used it last.
      prompt: "select_account",
    });
    // No nonce in OAuth without OpenID Connect; the flow keeps one anyway, unused.
    return { url: `${AUTHORIZE_URL}?${q}`, state, nonce: random(), verifier };
  }

  async finish(code: string, verifier: string, _nonce: string): Promise<OidcResult> {
    const accessToken = await this.exchange(code, verifier);
    if (!accessToken) return { ok: false, reason: "exchange_failed" };
    const sub = await this.userId(accessToken);
    return sub ? { ok: true, sub } : { ok: false, reason: "bad_token" };
  }

  private async exchange(code: string, verifier: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          client_id: this.client.clientId,
          client_secret: this.client.clientSecret,
          code,
          redirect_uri: this.redirectUri,
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return null;
      // A refused code can still be a 200, with `error` instead of `access_token`.
      const token = (await res.json()) as { access_token?: unknown; token_type?: unknown };
      if (typeof token.access_token !== "string" || token.access_token.length === 0 || token.access_token.length > 4096) return null;
      if (typeof token.token_type !== "string" || token.token_type.toLowerCase() !== "bearer") return null;
      return token.access_token;
    } catch {
      return null;
    }
  }

  private async userId(accessToken: string): Promise<string | null> {
    try {
      const res = await this.fetchFn(USER_URL, {
        headers: { ...API_HEADERS, authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const user = (await res.json()) as { id?: unknown };
      return typeof user.id === "number" && Number.isSafeInteger(user.id) && user.id > 0 ? String(user.id) : null;
    } catch {
      return null;
    }
  }
}
