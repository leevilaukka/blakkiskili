// Web Push delivery: RFC 8291 (aes128gcm payload encryption) and RFC 8292 (VAPID).
//
// Done with node:crypto and fetch only, so no dependency is added. The payloads are tiny JSON
// notifications. The VAPID key pair is made once (`bun run scripts/vapid.ts`) and set in .env as
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url). Used by the inactivity warning for accounts
// that have no chat login (src/bot/inactivity.ts); the settings page subscribes a browser.

import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";

/** One subscription, as the browser reported it (PushSubscription.toJSON()). */
export interface PushTarget {
  endpoint: string;
  p256dh: string; // base64url, the browser's P-256 public key
  auth: string; // base64url, the shared auth secret
}

/** What the service worker shows (src/service-worker/index.ts). */
export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  /** Buttons under the notification (Chromium shows up to two; others show none, and a tap opens `url`). */
  actions?: PushAction[];
}

/** A notification button: pressing it opens `url`, a page of the site. */
export interface PushAction {
  action: string;
  title: string;
  url: string;
}

/** "gone": the push service says the subscription ended (404/410); forget it. */
export type PushResult = "ok" | "gone" | "failed";

/** What the inactivity job needs from a push sender (tests pass a fake). */
export interface PushSender {
  send(target: PushTarget, message: PushMessage): Promise<PushResult>;
}

export interface WebPushOptions {
  /** base64url of the uncompressed (0x04 || x || y) P-256 point. */
  publicKey: string;
  /** base64url of the 32-byte P-256 private scalar. */
  privateKey: string;
  /** VAPID "sub": a https: or mailto: URL that identifies the sender (the site's origin works). */
  subject: string;
  /** How long the push service may hold a message when the browser is offline. */
  ttlSeconds?: number;
  /** POSTs to the push service; tests pass a fake. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const unb64u = (text: string) => Buffer.from(text, "base64url");
const utf8 = (text: string) => Buffer.from(text, "utf8");
const concat = (...parts: Uint8Array[]) => Buffer.concat(parts);

const KEY_INFO = utf8("WebPush: info\0");
const CEK_INFO = utf8("Content-Encoding: aes128gcm\0");
const NONCE_INFO = utf8("Content-Encoding: nonce\0");
const UNCOMPRESSED_POINT = 0x04;
const RECORD_SIZE = 4096;
/** A push service needn't take a body over 4096 bytes, which leaves this for the text (RFC 8291, section 4). */
const MAX_PLAINTEXT = 3993;

// The push services the big browsers use. Checking the host keeps a crafted subscription from
// making the server POST to an internal host (SSRF): these are known public services. Chromium
// builds that are not Google Chrome (e.g. Arch's) use Google's staging FCM host, jmt17.google.com.
const PUSH_HOSTS = [
  "fcm.googleapis.com",
  "jmt17.google.com",
  "android.googleapis.com",
  "push.services.mozilla.com",
  "push.apple.com",
  "notify.windows.com",
];

/** Whether a subscription endpoint is one of the known browser push services (https only). */
export function isPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Encrypts `plaintext` for one subscription (RFC 8291, single record). Returns the aes128gcm body:
 * salt || record size || key id length || application-server public key || ciphertext.
 */
export function encryptPayload(target: PushTarget, plaintext: Uint8Array): Buffer {
  const uaPublic = unb64u(target.p256dh);
  if (uaPublic.length !== 65 || uaPublic[0] !== UNCOMPRESSED_POINT) throw new Error("bad subscription key");
  const authSecret = unb64u(target.auth);
  if (authSecret.length !== 16) throw new Error("bad subscription auth");

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(); // uncompressed 65-byte point
  const shared = ecdh.computeSecret(uaPublic);

  // HKDF(salt = auth secret, ikm = ECDH secret) → IKM for the content keys.
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, concat(KEY_INFO, uaPublic, asPublic), 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, CEK_INFO, 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, NONCE_INFO, 12));

  // aes128gcm marks the last (here only) record with a 0x02 delimiter byte.
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const record = concat(cipher.update(concat(plaintext, Uint8Array.of(2))), cipher.final(), cipher.getAuthTag());

  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE, 0);
  return concat(salt, size, Uint8Array.of(asPublic.length), asPublic, record);
}

/**
 * The JSON sent: our own fields, which the service worker reads, and the same as a Declarative Web
 * Push (https://www.w3.org/TR/push-api/, Safari 18.4 and later), which the browser shows and opens by
 * itself, without the worker. Both, since a browser that has not been here for months still runs an
 * old worker, and those are the ones the deletion warning is for. `site` is null when the sender has
 * no web address; without it, or when both would not fit one message, only our own fields go.
 */
export function pushPayload(message: PushMessage, site: string | null): Buffer {
  const own = utf8(JSON.stringify(message));
  if (!site) return own;
  // `navigate` must be a whole address; anything but a page of ours becomes the front page, as in the worker
  const page = (path: string | undefined) => {
    const url = path?.startsWith("/") ? new URL(path, site) : null;
    return url?.origin === site ? url.href : `${site}/`;
  };
  const { title, body, url, tag, actions } = message;
  const both = utf8(
    JSON.stringify({
      ...message,
      web_push: 8030,
      notification: {
        title,
        body,
        navigate: page(url),
        ...(tag && { tag }),
        ...(actions && { actions: actions.map((a) => ({ action: a.action, title: a.title, navigate: page(a.url) })) }),
      },
    }),
  );
  return both.length <= MAX_PLAINTEXT ? both : own;
}

interface VapidKeys {
  /** The base64url public key sent in the Authorization header's `k=`. */
  publicKey: string;
  key: KeyObject;
}

/** Rebuilds the signing key from the raw public point and private scalar. */
function vapidKeys(publicKey: string, privateKey: string): VapidKeys {
  const publicRaw = unb64u(publicKey);
  if (publicRaw.length !== 65 || publicRaw[0] !== UNCOMPRESSED_POINT) {
    throw new Error("VAPID_PUBLIC_KEY must be a base64url uncompressed P-256 point (65 bytes)");
  }
  const privateRaw = unb64u(privateKey);
  if (privateRaw.length !== 32) throw new Error("VAPID_PRIVATE_KEY must be a base64url 32-byte P-256 scalar");
  const key = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: b64u(publicRaw.subarray(1, 33)),
      y: b64u(publicRaw.subarray(33, 65)),
      d: b64u(privateRaw),
    },
  });
  return { publicKey, key };
}

export class WebPush implements PushSender {
  private readonly keys: VapidKeys;
  private readonly origin: string;
  /** The site's origin, where notifications lead; null when the subject is a mailto:. */
  private readonly site: string | null;
  private readonly ttlSeconds: number;
  private readonly doFetch: (url: string, init: RequestInit) => Promise<Response>;
  private readonly now: () => number;

  constructor(opts: WebPushOptions) {
    this.keys = vapidKeys(opts.publicKey, opts.privateKey);
    let subject: URL;
    try {
      subject = new URL(opts.subject);
    } catch {
      throw new Error("Web Push subject must be a URL (e.g. the site's origin)");
    }
    // VAPID wants https or mailto; allow http on localhost so dev can use WEB_ORIGIN=http://localhost:5173.
    const local = subject.hostname === "localhost" || subject.hostname === "127.0.0.1";
    if (subject.protocol !== "https:" && subject.protocol !== "mailto:" && !(local && subject.protocol === "http:")) {
      throw new Error("Web Push subject must be an https: or mailto: URL (http only for localhost)");
    }
    this.origin = opts.subject;
    this.site = subject.protocol === "mailto:" ? null : subject.origin;
    this.ttlSeconds = opts.ttlSeconds ?? 12 * 3600;
    this.doFetch = opts.fetch ?? ((url, init) => fetch(url, init));
    this.now = opts.now ?? Date.now;
  }

  get publicKey(): string {
    return this.keys.publicKey;
  }

  /** A VAPID Authorization header value for a push service origin (RFC 8292). */
  private authorization(endpointOrigin: string): string {
    const header = b64u(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const claims = b64u(
      utf8(JSON.stringify({ aud: endpointOrigin, exp: Math.floor(this.now() / 1000) + 12 * 3600, sub: this.origin })),
    );
    const unsigned = `${header}.${claims}`;
    const signature = sign("sha256", Buffer.from(unsigned), { key: this.keys.key, dsaEncoding: "ieee-p1363" });
    return `vapid t=${unsigned}.${b64u(signature)}, k=${this.keys.publicKey}`;
  }

  async send(target: PushTarget, message: PushMessage): Promise<PushResult> {
    if (!isPushEndpoint(target.endpoint)) return "gone";
    const endpointOrigin = new URL(target.endpoint).origin;
    let body: Buffer;
    try {
      body = encryptPayload(target, pushPayload(message, this.site));
    } catch {
      return "gone"; // malformed subscription: nothing can ever be delivered to it
    }
    let res: Response;
    try {
      res = await this.doFetch(target.endpoint, {
        method: "POST",
        headers: {
          authorization: this.authorization(endpointOrigin),
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: String(this.ttlSeconds),
          urgency: "normal",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return "failed"; // network, timeout: try again next run
    }
    if (res.status >= 200 && res.status < 300) return "ok";
    if (res.status === 404 || res.status === 410) return "gone";
    return "failed";
  }
}
