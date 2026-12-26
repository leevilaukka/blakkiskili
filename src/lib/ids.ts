// Identity hashing and field encryption.
//
// Platform user ids (Telegram, later e.g. Discord) and chat ids are never stored raw. They are stored as HMAC-SHA256 under a key
// derived from APP_SECRET, so a leaked database file alone can't be mapped back to Telegram
// accounts by hashing candidate IDs (which is possible with the original bot's plain sha256).
// Names, body data, notes and the like are encrypted (sealed.ts) under other derived keys.
//
// Losing or changing APP_SECRET makes every stored account unreachable. Back it up.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { pad, placeOf, SEALED, unpad, VERSION_1, WRITES_FORMAT, type Purpose, type SealedColumn, type SealFormat } from "./sealed.ts";

/**
 * Where a kili account can be signed in from: chat platforms (the bots) and the website's own
 * sign-in methods (Google, Microsoft, passkeys). Each is one kind of identity.
 */
/**
 * Inline result ids of the messages the bot prepares for sharing (savePreparedInlineMessage, the
 * Mini App's "Jaa Telegramiin"). Sending one reaches the bot as a chosen_inline_result like a
 * drink picked in inline search, so src/bot/inline.ts skips these: they log nothing.
 */
export const SHARED_RESULT_PREFIX = "share-";

export const PLATFORMS = ["telegram", "discord", "google", "microsoft", "github", "passkey"] as const;
export type Platform = (typeof PLATFORMS)[number];
export const isPlatform = (s: string): s is Platform => (PLATFORMS as readonly string[]).includes(s);

/** Platforms with a bot that can message the person; only their identities keep a contact. */
export const CHAT_PLATFORMS: readonly Platform[] = ["telegram", "discord"];
/** The website's sign-in methods besides Telegram. */
export const WEB_PLATFORMS = ["discord", "google", "microsoft", "github", "passkey"] as const satisfies readonly Platform[];
export type WebPlatform = (typeof WEB_PLATFORMS)[number];

export interface Crypto {
  /** Key of one platform login (an identity). Discord ids exceed 2^53, so pass them as strings. */
  identityKey(platform: Platform, platformUserId: string | number): string;
  groupKey(telegramChatId: number): string;
  /** Key of a Discord server (guild): its group's id, as groupKey is a Telegram chat's. Pass the id as a string. */
  guildKey(guildId: string): string;
  /** Key of a group in the original bot's groups.csv, from its legacyHash there: anyone could find the chat id behind that. */
  legacyGroupKey(hash: string): string;
  /** Key of one person in one Discord Activity instance (their Activity screen token). */
  activityKey(instanceId: string, userId: string): string;
  /** Lookup key for a one-time account-linking code. */
  linkCodeKey(code: string): string;
  /** Lookup key for a website token (session, login link, screen link). Only the hash is stored. */
  webTokenKey(token: string): string;
  /** Encrypts a value for one column of one row (sealed.ts); `row` is the row's key, as SEALED says. */
  seal(column: SealedColumn, row: string, plain: string): string;
  seal(column: SealedColumn, row: string, plain: string | null): string | null;
  /** The value sealed there. Throws when it was sealed for another place, or with another secret. */
  open(column: SealedColumn, row: string, sealed: string): string;
  open(column: SealedColumn, row: string, sealed: string | null): string | null;
  /** The format `seal` writes. */
  readonly writes: SealFormat;
}

/** With format 0 by itself, which the migrations before 56 wrote and read. Nothing else uses it. */
export interface MigrationCrypto extends Crypto {
  encrypt(plain: string): string;
  decrypt(token: string): string;
}

/** `writes`: for tests, the other format than this release's. */
export function createCrypto(appSecret: string, { writes = WRITES_FORMAT }: { writes?: SealFormat } = {}): MigrationCrypto {
  if (appSecret.length < 32) throw new Error("APP_SECRET must be at least 32 characters");
  // The salt and info labels are part of key derivation: changing them after deployment
  // makes all stored data unreachable, just like changing APP_SECRET.
  const derive = (info: string) =>
    Buffer.from(hkdfSync("sha256", appSecret, "blakkiskili", info, 32));
  const idKey = derive("id-hmac");
  const dataKey = derive("data-aes-gcm");

  const hmac = (kind: string, id: string | number) =>
    new Bun.CryptoHasher("sha256", idKey).update(`${kind}:${id}`).digest("hex");

  const purposeKeys = new Map<Purpose, Buffer>();
  const keyFor = (column: SealedColumn) => {
    const { purpose } = SEALED[column];
    let key = purposeKeys.get(purpose);
    if (!key) purposeKeys.set(purpose, (key = derive(`seal-1:${purpose}`)));
    return key;
  };
  // Tells secrets apart, and nothing about this one.
  const keyId = derive("seal-1-key-id").subarray(0, 6).toString("base64url");

  const encryptGcm = (key: Buffer, plain: Buffer, aad?: Buffer) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    if (aad) cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
  };
  const decryptGcm = (key: Buffer, parts: string[], aad?: Buffer) => {
    const [iv, tag, body] = parts.map((part) => Buffer.from(part, "base64url"));
    // A shorter tag would be easier to forge, and node:crypto accepts one unless told the length.
    if (parts.length !== 3 || !iv || !tag || !body || tag.length !== 16) throw new Error("Malformed encrypted value");
    const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]);
  };
  const encrypt = (plain: string) => encryptGcm(dataKey, Buffer.from(plain, "utf8"));
  const decrypt = (token: string) => decryptGcm(dataKey, token.split(".")).toString("utf8");

  function seal(column: SealedColumn, row: string, plain: string): string;
  function seal(column: SealedColumn, row: string, plain: string | null): string | null;
  function seal(column: SealedColumn, row: string, plain: string | null) {
    if (plain === null) return null;
    if (writes === 0) return encrypt(plain);
    return `${VERSION_1}.${keyId}.${encryptGcm(keyFor(column), pad(Buffer.from(plain, "utf8"), SEALED[column].block), placeOf(column, row))}`;
  }

  function open(column: SealedColumn, row: string, sealed: string): string;
  function open(column: SealedColumn, row: string, sealed: string | null): string | null;
  function open(column: SealedColumn, row: string, sealed: string | null) {
    if (sealed === null) return null;
    if (!sealed.startsWith(`${VERSION_1}.`)) return decrypt(sealed);
    const [, id, ...parts] = sealed.split(".");
    if (id !== keyId) throw new Error("Encrypted with another secret");
    return unpad(decryptGcm(keyFor(column), parts, placeOf(column, row))).toString("utf8");
  }

  return {
    // Telegram keeps the label it had before other platforms existed, so stored keys stay valid.
    identityKey: (platform, id) => hmac(platform === "telegram" ? "user" : `${platform}-user`, id),
    groupKey: (id) => hmac("group", id),
    guildKey: (id) => hmac("discord-guild", id),
    legacyGroupKey: (hash) => hmac("legacy-group", hash),
    activityKey: (instanceId, userId) => hmac("discord-activity", `${instanceId}:${userId}`),
    linkCodeKey: (code) => hmac("link-code", code),
    webTokenKey: (token) => hmac("web-token", token),
    writes,
    seal,
    open,
    encrypt,
    decrypt,
  };
}

/**
 * The original bot's identifier: unsalted sha256 of the decimal Telegram ID.
 * Only used to verify that an imported /data export belongs to the sender, and to
 * recognise the sender's old groups (stored under Crypto.legacyGroupKey). Never stored as it is.
 */
export function legacyHash(telegramId: number): string {
  return new Bun.CryptoHasher("sha256").update(String(telegramId)).digest("hex");
}
