// The browser's side of signing in: Telegram's and the OAuth providers' redirects, and passkeys.
// The server decides which methods exist (Config.loginProviders); see src/server/api/logins.ts.

import {
  browserSupportsWebAuthn,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { T } from "../i18n.svelte.ts";
import type { LoginPlatform, TelegramReturn } from "#shared/api.ts";
import { api, ApiError, type LoginPurpose } from "../api.ts";
import { signupSource } from "./signupsource.ts";
import type { IconName } from "../components/ui/Icon.svelte";

const LOGIN_NAMES: Record<Exclude<LoginPlatform, "passkey">, string> = {
  telegram: "Telegram",
  discord: "Discord",
  google: "Google",
  microsoft: "Microsoft",
  github: "GitHub",
};
/** A sign-in method's name (a passkey's in the site's language). */
export const loginName = (p: LoginPlatform): string => (p === "passkey" ? T.parts.passkey : LOGIN_NAMES[p]);

/** Each login's logo (Icon.svelte); a passkey is a key. */
export const LOGIN_ICONS: Record<LoginPlatform, IconName> = {
  telegram: "telegram",
  discord: "discord",
  google: "google",
  microsoft: "microsoft",
  github: "github",
  passkey: "key",
};

/**
 * Leaves for another site's page. It settles only if the person comes back with the browser's back
 * button and the browser shows this page as it was left (its back/forward cache): whatever was
 * waiting for the page to go then has to let go, or it would wait for ever.
 */
function leaveFor(url: string): Promise<void> {
  return new Promise((resolve) => {
    const shown = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      window.removeEventListener("pageshow", shown);
      resolve();
    };
    window.addEventListener("pageshow", shown);
    location.href = url;
  });
}

/**
 * Telegram sign-in is a redirect, not Telegram's widget script (it needs eval(), which our CSP
 * forbids): oauth.telegram.org asks the person to confirm, then sends them back to
 * `<page>?state=…#tgAuthResult=<base64url JSON>`, the same signed fields the widget would give.
 * The server gives the state and takes the fields only with it (src/server/api/telegramlogin.ts).
 * `purpose`: signing in, adding Telegram to the signed-in account, or confirming with it.
 */
export async function goToTelegram(botId: number, purpose: LoginPurpose) {
  const { state } = await api.telegramStart(purpose);
  const back = new URL(purpose === "login" ? "/login" : "/settings", location.origin);
  back.searchParams.set("state", state);
  if (purpose === "confirm") back.searchParams.set("confirm", "1");
  const source = signupSource();
  if (source && purpose === "login") back.searchParams.set("from", source);
  const q = new URLSearchParams({
    bot_id: String(botId),
    origin: location.origin,
    request_access: "write",
    return_to: back.href,
  });
  await leaveFor(`https://oauth.telegram.org/auth?${q}`);
}

/** What Telegram's page came back with (`data`: tgAuthResult) and the visit's state, off the address. Throws when it was cancelled. */
export function telegramReturn(data: string, search: string): TelegramReturn {
  return { state: new URLSearchParams(search).get("state"), user: decodeTelegramResult(data) };
}

function decodeTelegramResult(data: string): unknown {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const json = new TextDecoder().decode(Uint8Array.from(atob(b64 + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0)));
  const user = JSON.parse(json);
  if (!user || typeof user !== "object") throw new Error("cancelled");
  return user;
}

/** The sign-in methods that leave for the provider's page and come back through the server. */
export type OAuthProvider = "discord" | "google" | "microsoft" | "github";
export const isOAuthProvider = (p: string | null | undefined): p is OAuthProvider => p === "discord" || p === "google" || p === "microsoft" || p === "github";

/** Discord, Google, Microsoft or GitHub: the server gives the provider's address, and the browser goes there. */
export async function goToProvider(platform: OAuthProvider, purpose: LoginPurpose) {
  const { url } = await api.oauthStart(platform, purpose, signupSource());
  await leaveFor(url);
}

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

/**
 * The person closed the browser's passkey dialog (or it timed out): not an error worth a message.
 * Anything else from the browser becomes an ApiError for errorText.
 */
async function browserStep<T>(step: () => Promise<T>): Promise<T | null> {
  if (!passkeysSupported()) throw new ApiError(0, "passkey_unsupported");
  try {
    return await step();
  } catch (e) {
    if (e instanceof WebAuthnError && e.code === "ERROR_CEREMONY_ABORTED") return null;
    if (e instanceof Error && e.name === "NotAllowedError") return null;
    if (e instanceof WebAuthnError && e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") throw new ApiError(0, "passkey_exists");
    throw new ApiError(0, "passkey_failed");
  }
}

/**
 * Tells the password manager that the site no longer knows a passkey, so that it stops offering it
 * (the WebAuthn Signal API, where the browser has it). The passkeys' site is this host (`rpId` in
 * src/server/app.ts). Best effort: nothing waits for it or shows it failing.
 */
export function signalPasskeyGone(credentialID: string): void {
  if (passkeysSupported()) void sendSignal({ signalName: "unknownCredential", rpID: location.hostname, credentialID }).catch(() => {});
}

/** Sends a passkey's answer to the server; one it doesn't know was removed there. */
async function answer<R extends { id: string }>(response: R, send: (response: R) => Promise<unknown>): Promise<void> {
  try {
    await send(response);
  } catch (e) {
    if (e instanceof ApiError && e.code === "unknown_passkey") signalPasskeyGone(response.id);
    throw e;
  }
}

/** Signs in with a passkey; false if the person cancelled. */
export async function signInWithPasskey(): Promise<boolean> {
  const options = (await api.passkeyLoginOptions()) as unknown as PublicKeyCredentialRequestOptionsJSON;
  const response = await browserStep(() => startAuthentication({ optionsJSON: options }));
  if (!response) return false;
  await answer(response, api.passkeyLogin);
  return true;
}

/** Confirms with one of the account's passkeys (#lib/auth/stepup.svelte.ts); false if the person cancelled. */
export async function confirmWithPasskey(): Promise<boolean> {
  const options = (await api.confirmPasskeyOptions()) as unknown as PublicKeyCredentialRequestOptionsJSON;
  const response = await browserStep(() => startAuthentication({ optionsJSON: options }));
  if (!response) return false;
  await answer(response, api.confirmPasskey);
  return true;
}

/** Makes the first passkey of a new account; its answer goes with the sign-up form. Null if cancelled. */
export async function createSignupPasskey(name: string, invite?: string): Promise<unknown | null> {
  const options = (await api.passkeySignupOptions(name, invite)) as unknown as PublicKeyCredentialCreationOptionsJSON;
  return browserStep(() => startRegistration({ optionsJSON: options }));
}

/** Adds a passkey to the signed-in account; false if the person cancelled. */
export async function addPasskey(): Promise<boolean> {
  const options = (await api.passkeyAddOptions()) as unknown as PublicKeyCredentialCreationOptionsJSON;
  const response = await browserStep(() => startRegistration({ optionsJSON: options }));
  if (!response) return false;
  await api.passkeyAdd(response);
  return true;
}
