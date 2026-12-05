// Discord OAuth2 sign-in. Profile fields are discarded; the user ID becomes the identity/contact.

import { createHash, randomBytes } from "node:crypto";
import type { OAuthClient } from "../config.ts";
import type { OidcStart, OidcResult } from "./oidc.ts";

const AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
const TOKEN_URL = "https://discord.com/api/oauth2/token";
const USER_URL = "https://discord.com/api/v10/users/@me";
const TIMEOUT_MS = 10_000;

const b64url = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString("base64url");
const random = () => b64url(randomBytes(32));

export class DiscordClient {
  constructor(
    private readonly client: OAuthClient,
    private readonly redirectUri: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  start(): OidcStart {
    const state = random();
    const verifier = random();
    const q = new URLSearchParams({
      response_type: "code",
      client_id: this.client.clientId,
      redirect_uri: this.redirectUri,
      scope: "identify",
      state,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
    });
    return { url: `${AUTHORIZE_URL}?${q}`, state, nonce: random(), verifier };
  }

  async finish(code: string, verifier: string, _nonce: string): Promise<OidcResult> {
    let accessToken: unknown;
    try {
      const res = await this.fetchFn(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: this.redirectUri,
          client_id: this.client.clientId,
          client_secret: this.client.clientSecret,
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, reason: "exchange_failed" };
      const token = (await res.json()) as { access_token?: unknown; token_type?: unknown };
      if (typeof token.access_token !== "string" || token.access_token.length === 0 || token.access_token.length > 4096 || token.token_type !== "Bearer") {
        return { ok: false, reason: "exchange_failed" };
      }
      accessToken = token.access_token;
    } catch {
      return { ok: false, reason: "exchange_failed" };
    }

    try {
      const res = await this.fetchFn(USER_URL, {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return { ok: false, reason: "bad_token" };
      const user = (await res.json()) as { id?: unknown };
      return typeof user.id === "string" && /^\d{1,20}$/.test(user.id) && user.id !== "0" ? { ok: true, sub: user.id } : { ok: false, reason: "bad_token" };
    } catch {
      return { ok: false, reason: "bad_token" };
    }
  }
}
