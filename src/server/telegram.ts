// Verifies what Telegram hands to the page: the Login Widget's data (signing in on the site) and
// the Mini App's launch data (the site opened inside Telegram). The widget:
// https://core.telegram.org/widgets/login#checking-authorization
//
// The widget signs the user's fields with HMAC-SHA256 under SHA256(bot token). We recompute the
// signature, compare in constant time, and reject old logins; the routes also take each one only
// once (usedlogins.ts), so a captured payload can't be replayed.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const LOGIN_MAX_AGE_S = 5 * 60;
const FIELDS = ["id", "first_name", "last_name", "username", "photo_url", "auth_date"] as const;

/** `names` as telegramNames; left out when Telegram gave none. */
/** `signature` and `validUntil` (epoch ms) are for UsedLogins: the check itself passes as often as asked. */
export type LoginCheck = { ok: true; telegramId: number; signature: string; validUntil: number; names?: { name: string; fullName: string } } | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export function verifyTelegramLogin(data: unknown, botToken: string, nowMs: number): LoginCheck {
  if (typeof data !== "object" || data === null) return { ok: false, reason: "malformed" };
  const d = data as Record<string, unknown>;
  const hash = d.hash;
  if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: "malformed" };

  // Only the fields the widget documents take part; anything else the client adds is ignored.
  const pairs: string[] = [];
  for (const key of [...FIELDS].sort()) {
    const v = d[key];
    if (v === undefined) continue;
    if (typeof v !== "string" && typeof v !== "number") return { ok: false, reason: "malformed" };
    // What is signed is one field to a line: with a line break in a value, the same signature would
    // also fit other fields, another id among them.
    if (String(v).includes("\n")) return { ok: false, reason: "malformed" };
    pairs.push(`${key}=${v}`);
  }
  const secret = createHash("sha256").update(botToken).digest();
  const expected = createHmac("sha256", secret).update(pairs.join("\n")).digest();
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: "bad_signature" };

  const id = Number(d.id);
  const authDate = Number(d.auth_date);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(authDate)) return { ok: false, reason: "malformed" };
  const age = nowMs / 1000 - authDate;
  if (age > LOGIN_MAX_AGE_S || age < -60) return { ok: false, reason: "expired" };
  const names = telegramNames(d); // signed too: FIELDS
  return { ok: true, telegramId: id, signature: hash, validUntil: (authDate + LOGIN_MAX_AGE_S) * 1000 + 1, ...(names && { names }) };
}

// The bot's Mini App: Telegram opens the site with signed launch data (`initData`, the
// `tgWebAppData` fragment parameter) for the person who opened it.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
//
// The data-check-string is every field but `hash`, sorted, as key=value lines; the key is
// HMAC-SHA256 of the bot token keyed with "WebAppData". Clients since Bot API 8.0 also send a
// `signature` (Ed25519, for third parties). Telegram's text leaves it unclear whether the bot's
// hash covers it, so both forms are accepted: either one was computed with our bot token.
//
// Signing in uses only `user.id`. The names (as the bot takes them from a message: the @username,
// else the full name) are for creating an account in the Mini App. Each launch signs in afresh, so the age limit only has to cover loading
// the page; an hour also allows for a slow network. Within it, only the webview that used a launch
// first may send it again (api/auth.ts).

export const MINI_APP_MAX_AGE_S = 60 * 60;
const INIT_DATA_MAX_LENGTH = 4096;

export type MiniAppCheck =
  | { ok: true; telegramId: number; names: { name: string; fullName: string }; /** When Telegram launched the app (epoch ms). */ authAt: number; /** As in LoginCheck. */ signature: string; validUntil: number }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

const NAME_MAX = 128;

export function verifyMiniAppInitData(initData: unknown, botToken: string, nowMs: number): MiniAppCheck {
  if (typeof initData !== "string" || initData.length === 0 || initData.length > INIT_DATA_MAX_LENGTH) return { ok: false, reason: "malformed" };
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (hash === null || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, reason: "malformed" };
  const fields = new Map<string, string>();
  for (const [key, value] of params) {
    if (key === "hash") continue;
    if (fields.has(key)) return { ok: false, reason: "malformed" }; // a repeated key could hide one from the check
    fields.set(key, value);
  }

  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const given = Buffer.from(hash, "hex");
  const matches = (keys: string[]) => {
    const check = keys.sort().map((k) => `${k}=${fields.get(k)}`).join("\n");
    const expected = createHmac("sha256", secret).update(check).digest();
    return timingSafeEqual(given, expected);
  };
  const keys = [...fields.keys()];
  if (!matches(keys) && !(fields.has("signature") && matches(keys.filter((k) => k !== "signature")))) return { ok: false, reason: "bad_signature" };

  let user: unknown;
  try {
    user = JSON.parse(fields.get("user") ?? "");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const u = (typeof user === "object" && user !== null ? user : {}) as Record<string, unknown>;
  const id = u.id;
  const authDate = Number(fields.get("auth_date"));
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(authDate)) return { ok: false, reason: "malformed" };
  const age = nowMs / 1000 - authDate;
  if (age > MINI_APP_MAX_AGE_S || age < -60) return { ok: false, reason: "expired" };
  const names = telegramNames(u) ?? { name: String(id), fullName: "" };
  return { ok: true, telegramId: id, names, authAt: authDate * 1000, signature: hash, validUntil: (authDate + MINI_APP_MAX_AGE_S) * 1000 + 1 };
}

/** A Telegram user's names as displayName() and fullName() in src/bot/context.ts take them: the @username, else the full name. */
export function telegramNames(user: unknown): { name: string; fullName: string } | undefined {
  const u = (typeof user === "object" && user !== null ? user : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, NAME_MAX) : "");
  const fullName = [text(u.first_name), text(u.last_name)].filter(Boolean).join(" ");
  const name = text(u.username) || fullName;
  return name ? { name, fullName: fullName || name } : undefined;
}
