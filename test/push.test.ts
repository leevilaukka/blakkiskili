import { afterEach, describe, expect, test } from "bun:test";
import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";
import { GrammyError, type Api } from "grammy";
import { runInactivityJob } from "../src/bot/inactivity.ts";
import { notifyAccount } from "../src/bot/notify.ts";
import type { Config } from "../src/config.ts";
import { DAY_MS } from "../src/lib/units.ts";
import { pushPayload, WebPush, type PushMessage, type PushTarget } from "../src/server/webpush.ts";
import { serveTestApp, setup, TEST_SECRET, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const profile = { name: "n", weight: 80, height: 180, gender: "mies" as const };
const noSleep = async () => {};

/** A VAPID key pair, in the same base64url form scripts/vapid.ts prints. */
function vapid() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const priv = privateKey.export({ format: "jwk" }) as { d: string };
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]).toString("base64url"),
    privateKey: Buffer.from(priv.d, "base64url").toString("base64url"),
  };
}

/** A browser subscription, and the arithmetic the browser does to decrypt a push. */
function browserSubscription(endpoint = "https://fcm.googleapis.com/fcm/send/abc") {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const uaPublic = ecdh.getPublicKey();
  const auth = randomBytes(16);
  const target: PushTarget = { endpoint, p256dh: uaPublic.toString("base64url"), auth: auth.toString("base64url") };
  const decrypt = (body: Buffer) => {
    const salt = body.subarray(0, 16);
    const idlen = body[20]!;
    const asPublic = body.subarray(21, 21 + idlen);
    const record = body.subarray(21 + idlen);
    const shared = ecdh.computeSecret(asPublic);
    const ikm = Buffer.from(
      hkdfSync("sha256", shared, auth, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32),
    );
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const tag = record.subarray(record.length - 16);
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
    return plain.subarray(0, plain.length - 1); // drop the 0x02 last-record delimiter
  };
  return { target, decrypt };
}

function sender(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, now = () => 0) {
  return new WebPush({ ...vapid(), subject: ORIGIN, fetch: fetchImpl, now });
}

describe("Web Push sender", () => {
  test("encrypts the payload and signs it with VAPID", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const wp = sender(async (url, init) => {
      seen = { url: String(url), init: init! };
      return new Response(null, { status: 201 });
    });
    const ua = browserSubscription();

    expect(await wp.send(ua.target, { title: "T", body: "B", url: "/settings" })).toBe("ok");
    expect(seen).not.toBeNull();
    expect(seen!.url).toBe("https://fcm.googleapis.com/fcm/send/abc");
    expect(JSON.parse(ua.decrypt(seen!.init.body as Buffer).toString())).toEqual({
      title: "T",
      body: "B",
      url: "/settings",
      web_push: 8030,
      notification: { title: "T", body: "B", navigate: `${ORIGIN}/settings` },
    });

    const headers = new Headers(seen!.init.headers);
    expect(headers.get("content-encoding")).toBe("aes128gcm");
    expect(headers.get("content-type")).toBe("application/octet-stream");
    expect(headers.get("ttl")).toBe("43200");
    const auth = headers.get("authorization")!;
    expect(auth).toStartWith("vapid t=");
    expect(auth).toContain(`, k=${wp.publicKey}`);
    // The JWT's claims name the push service and this site.
    const claims = JSON.parse(Buffer.from(auth.slice("vapid t=".length, auth.indexOf(", k=")).split(".")[1]!, "base64url").toString());
    expect(claims).toMatchObject({ aud: "https://fcm.googleapis.com", sub: ORIGIN });
  });

  test("says the same declaratively, for browsers that show it without the service worker", () => {
    const payload = (message: PushMessage, site: string | null = ORIGIN) => JSON.parse(pushPayload(message, site).toString());
    const warning: PushMessage = { title: "T", body: "B", tag: "inactive", url: "/", actions: [{ action: "data", title: "Lataa", url: "/settings#data" }] };
    expect(payload(warning)).toEqual({
      ...warning,
      web_push: 8030,
      notification: { title: "T", body: "B", tag: "inactive", navigate: `${ORIGIN}/`, actions: [{ action: "data", title: "Lataa", navigate: `${ORIGIN}/settings#data` }] },
    });
    // Every notification leads somewhere, and never off the site.
    expect(payload({ title: "T", body: "B" }).notification.navigate).toBe(`${ORIGIN}/`);
    for (const url of ["https://evil.test/x", "//evil.test/x", "/\\evil.test"]) expect(payload({ title: "T", body: "B", url }).notification.navigate).toBe(`${ORIGIN}/`);
    // No web address to lead to: only the worker's fields.
    expect(payload(warning, null)).toEqual(warning);
  });

  test("a long message goes without the declarative copy rather than over what push services take", async () => {
    const long: PushMessage = { title: "T", body: "ä".repeat(1200), url: "/" };
    expect(JSON.parse(pushPayload(long, ORIGIN).toString())).toEqual(long);
    // The longest that still has both: a body of 4096 bytes at most, as sent.
    let n = 1;
    while ("web_push" in JSON.parse(pushPayload({ title: "T", body: "a".repeat(n + 1) }, ORIGIN).toString())) n++;
    let sent: Buffer | null = null;
    const ua = browserSubscription();
    await sender(async (_, init) => ((sent = init.body as unknown as Buffer), new Response(null, { status: 201 }))).send(ua.target, { title: "T", body: "a".repeat(n) });
    expect(sent!.length).toBeGreaterThan(4090);
    expect(sent!.length).toBeLessThanOrEqual(4096);
  });

  test("accepts Chromium's staging FCM endpoint", async () => {
    let seenUrl = "";
    const wp = sender(async (url) => {
      seenUrl = String(url);
      return new Response(null, { status: 201 });
    });
    const ua = browserSubscription("https://jmt17.google.com/fcm/send/abc");
    expect(await wp.send(ua.target, { title: "T", body: "B" })).toBe("ok");
    expect(seenUrl).toBe("https://jmt17.google.com/fcm/send/abc");
  });

  test("maps the push service's answers", async () => {
    const ua = browserSubscription();
    expect(await sender(async () => new Response(null, { status: 201 })).send(ua.target, { title: "", body: "" })).toBe("ok");
    expect(await sender(async () => new Response(null, { status: 404 })).send(ua.target, { title: "", body: "" })).toBe("gone");
    expect(await sender(async () => new Response(null, { status: 410 })).send(ua.target, { title: "", body: "" })).toBe("gone");
    expect(await sender(async () => new Response(null, { status: 500 })).send(ua.target, { title: "", body: "" })).toBe("failed");
    expect(
      await sender(async () => {
        throw new Error("offline");
      }).send(ua.target, { title: "", body: "" }),
    ).toBe("failed");
    // A subscription that can't be decrypted can never work again.
    expect(
      await sender(async () => new Response(null, { status: 201 })).send({ ...ua.target, p256dh: "AAAA" }, { title: "", body: "" }),
    ).toBe("gone");
    // Nor can one pointing somewhere other than a browser push service (SSRF guard).
    expect(
      await sender(async () => new Response(null, { status: 201 })).send({ ...ua.target, endpoint: "https://internal.example/x" }, { title: "", body: "" }),
    ).toBe("gone");
  });

  test("rejects a malformed VAPID key or subject, but allows localhost http in dev", () => {
    expect(() => new WebPush({ ...vapid(), publicKey: "nope", subject: ORIGIN })).toThrow();
    expect(() => new WebPush({ ...vapid(), subject: "http://insecure.test" })).toThrow();
    expect(() => new WebPush({ ...vapid(), subject: "http://localhost:5173" })).not.toThrow();
  });
});

describe("PushSubscriptions", () => {
  test("stores subscriptions encrypted and finds them by an HMAC", () => {
    const { db, services } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const ua = browserSubscription();

    services.push.upsert(accountId, ua.target);
    expect(services.push.has(accountId)).toBe(true);
    expect(services.push.list(accountId)).toEqual([{ endpointHash: services.deps.crypto.webTokenKey(ua.target.endpoint), ...ua.target }]);

    const row = db.query("SELECT endpoint_enc, p256dh_enc, auth_enc FROM push_subscriptions").get() as {
      endpoint_enc: string;
      p256dh_enc: string;
      auth_enc: string;
    };
    expect(row.endpoint_enc).not.toContain("fcm.googleapis");
    expect(row.p256dh_enc).not.toBe(ua.target.p256dh);
    expect(row.auth_enc).not.toBe(ua.target.auth);

    // Subscribing the same endpoint again replaces the row.
    services.push.upsert(accountId, ua.target);
    expect(services.push.list(accountId)).toHaveLength(1);

    services.push.removeEndpoint(accountId, ua.target.endpoint);
    expect(services.push.has(accountId)).toBe(false);
  });

  test("keeps at most 10 subscriptions per account, newest first", () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    for (let i = 0; i < 12; i += 1) services.push.upsert(accountId, browserSubscription(`https://fcm.googleapis.com/fcm/send/${i}`).target);
    const list = services.push.list(accountId);
    expect(list).toHaveLength(10);
    expect(list[0]!.endpoint).toBe("https://fcm.googleapis.com/fcm/send/11");
  });

  test("remove() forgets a subscription the push service ended", () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const ua = browserSubscription();
    services.push.upsert(accountId, ua.target);
    expect(services.push.remove(services.deps.crypto.webTokenKey(ua.target.endpoint))).toBe(1);
    expect(services.push.has(accountId)).toBe(false);
  });
});

describe("push API", () => {
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  test("serves the key and stores a signed-in account's subscription", async () => {
    const { services, crypto } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot", pushPublicKey: "PUB" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(accountId, null).sessionToken}`;
    const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
      app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));

    expect(await (await call("GET", "/api/push/key")).json()).toEqual({ key: "PUB" });

    const ua = browserSubscription();
    const res = await call("POST", "/api/push/subscribe", { endpoint: ua.target.endpoint, keys: { p256dh: ua.target.p256dh, auth: ua.target.auth } });
    expect(res.status).toBe(200);
    expect(services.push.list(accountId)[0]!.endpoint).toBe(ua.target.endpoint);
    const stored = services.deps.db.query("SELECT endpoint_hash, endpoint_enc FROM push_subscriptions").get() as { endpoint_hash: string; endpoint_enc: string };
    expect(stored.endpoint_enc).not.toContain(ua.target.endpoint);
    expect(crypto.open("push_subscriptions.endpoint_enc", stored.endpoint_hash, stored.endpoint_enc)).toBe(ua.target.endpoint);

    expect((await call("POST", "/api/push/unsubscribe", { endpoint: ua.target.endpoint })).status).toBe(200);
    expect(services.push.has(accountId)).toBe(false);
  });

  test("a browser renews its own subscription, never another account's", () => {
    const { services } = setup();
    const alice = services.accounts.register(tg(1), profile).profile.id;
    const bob = services.accounts.register(tg(2), profile).profile.id;
    const at = (n: string) => browserSubscription(`https://fcm.googleapis.com/fcm/send/${n}`).target;
    const endpoints = (id: string) => services.push.list(id).map((s) => s.endpoint.split("/").pop()!).sort();
    services.push.upsert(alice, at("old"));
    services.push.upsert(alice, at("laptop"));

    // The browser changed it: the new one takes the old one's place, the other browser's stays.
    expect(services.push.renew(alice, at("new"), at("old").endpoint)).toBe(true);
    expect(endpoints(alice)).toEqual(["laptop", "new"]);
    // The app opened: the same one again, or one the server had lost.
    expect(services.push.renew(alice, at("new"))).toBe(true);
    services.push.removeEndpoint(alice, at("new").endpoint);
    expect(services.push.renew(alice, at("new"))).toBe(true);
    expect(endpoints(alice)).toEqual(["laptop", "new"]);

    // Bob signed in to the same browser: the warnings Alice turned on there stay hers.
    expect(services.push.renew(bob, at("new"))).toBe(false);
    expect(services.push.renew(bob, at("newer"), at("new").endpoint)).toBe(false);
    expect(endpoints(bob)).toEqual([]);
    expect(endpoints(alice)).toEqual(["laptop", "new"]);
  });

  test("needs a signed-in account and a valid subscription", async () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot", pushPublicKey: "PUB" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(accountId, null).sessionToken}`;
    const post = (body: unknown, withCookie = true) =>
      app(new Request(`${ORIGIN}/api/push/subscribe`, { method: "POST", headers: { ...(withCookie && { cookie }), origin: ORIGIN, "x-kili": "1" }, body: JSON.stringify(body) }));

    expect((await post({ endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: "a", auth: "b" } }, false)).status).toBe(401);
    expect((await post({ endpoint: "http://insecure.example/1", keys: { p256dh: "a", auth: "b" } })).status).toBe(400);
    expect((await post({ endpoint: "https://internal.example/1", keys: { p256dh: "a", auth: "b" } })).status).toBe(400);
    expect((await post({ endpoint: "https://fcm.googleapis.com/fcm/send/1", keys: { p256dh: "a" } })).status).toBe(400);
    // Chromium builds that are not Chrome use Google's staging FCM host.
    const staging = browserSubscription("https://jmt17.google.com/fcm/send/1");
    expect((await post({ endpoint: staging.target.endpoint, keys: { p256dh: staging.target.p256dh, auth: staging.target.auth } })).status).toBe(200);
  });

  test("no key when Web Push is off", async () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(accountId, null).sessionToken}`;
    const res = await app(new Request(`${ORIGIN}/api/push/key`, { headers: { cookie } }));
    expect(await res.json()).toEqual({ key: null });
  });
});

describe("inactivity warning by push", () => {
  const policy = { deleteAfterDays: 730, warnDaysBefore: 30 };
  const config = { inactivity: policy, appSecret: TEST_SECRET } as Config;

  function fakeApi() {
    return { sendMessage: async () => ({ message_id: 1 }) } as unknown as import("grammy").Api;
  }

  test("a web-only account with a subscription is warned, then deleted after the notice", async () => {
    const { services, clock } = setup();
    const accountId = services.accounts.upsert("web-only", profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    clock.now += 701 * DAY_MS;

    const sent: PushMessage[] = [];
    const push = {
      async send(_t: PushTarget, m: PushMessage) {
        sent.push(m);
        return "ok" as const;
      },
    };
    expect(await runInactivityJob(fakeApi(), services, config, noSleep, push)).toEqual({ warned: 1, undeliverable: 0, failed: 0, deleted: 0 });
    expect(sent[0]).toMatchObject({ title: "Bläkkiskili" });
    expect(sent[0]!.body).toContain("30 päivän kuluttua");

    clock.now += 30 * DAY_MS;
    expect((await runInactivityJob(fakeApi(), services, config, noSleep, push)).deleted).toBe(1);
  });

  test("a blocked Telegram chat falls back to push", async () => {
    const { services, clock } = setup();
    const accountId = services.accounts.register(tg(5), profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    clock.now += 701 * DAY_MS;

    const api = {
      sendMessage: async () => {
        throw new (await import("grammy")).GrammyError("fail", { ok: false, error_code: 403, description: "blocked" }, "sendMessage", {});
      },
    } as unknown as import("grammy").Api;
    const push = { async send() { return "ok" as const; } };
    expect(await runInactivityJob(api, services, config, noSleep, push)).toMatchObject({ warned: 1, failed: 0, undeliverable: 0 });
  });

  test("a subscription the push service ended is forgotten, and the account is undeliverable", async () => {
    const { services, clock } = setup();
    const accountId = services.accounts.upsert("web-only", profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    clock.now += 701 * DAY_MS;

    const push = { async send() { return "gone" as const; } };
    expect(await runInactivityJob(fakeApi(), services, config, noSleep, push)).toMatchObject({ warned: 0, undeliverable: 1 });
    expect(services.push.has(accountId)).toBe(false);
  });

  test("a transient push failure is retried next run", async () => {
    const { services, clock } = setup();
    const accountId = services.accounts.upsert("web-only", profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    clock.now += 701 * DAY_MS;

    const push = { async send() { return "failed" as const; } };
    expect(await runInactivityJob(fakeApi(), services, config, noSleep, push)).toMatchObject({ warned: 0, failed: 1 });
    expect(services.inactivity.dueForWarning(policy)).toHaveLength(1);
  });
});

describe("notifyAccount", () => {
  const message = { telegram: "<b>Terve</b>", push: { title: "T", body: "B" } };

  function fakeApi(fail: () => Error | null = () => null) {
    const sent: { chatId: number; text: string }[] = [];
    const api = {
      sendMessage: async (chatId: number, text: string) => {
        const err = fail();
        if (err) throw err;
        sent.push({ chatId, text });
        return { message_id: 1 };
      },
    } as unknown as Api;
    return { api, sent };
  }

  test("uses Telegram first and does not also push", async () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(7), profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    const { api, sent } = fakeApi();
    const pushes: PushMessage[] = [];
    const push = { async send(_t: PushTarget, m: PushMessage) { pushes.push(m); return "ok" as const; } };

    expect(await notifyAccount({ api, services, push }, accountId, message)).toMatchObject({ status: "ok", channel: "telegram", telegramAttempted: true });
    expect(sent).toHaveLength(1);
    expect(pushes).toHaveLength(0);
  });

  test("falls back to push when the bot is blocked", async () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(7), profile).profile.id;
    services.push.upsert(accountId, browserSubscription().target);
    const { api } = fakeApi(() => new GrammyError("fail", { ok: false, error_code: 403, description: "blocked" }, "sendMessage", {}));
    const push = { async send() { return "ok" as const; } };

    expect(await notifyAccount({ api, services, push }, accountId, message)).toMatchObject({ status: "ok", channel: "push", telegramAttempted: true });
  });

  test("a transient Telegram error with no push is retryable", async () => {
    const { services } = setup();
    const accountId = services.accounts.register(tg(7), profile).profile.id;
    const { api } = fakeApi(() => new Error("network"));

    expect(await notifyAccount({ api, services }, accountId, message)).toMatchObject({ status: "failed", telegramAttempted: true });
  });

  test("no login and no subscription is undeliverable", async () => {
    const { services } = setup();
    const accountId = services.accounts.upsert("web-only", profile).profile.id;

    expect(await notifyAccount({ api: fakeApi().api, services }, accountId, message)).toMatchObject({
      status: "undeliverable",
      telegramAttempted: false,
    });
  });
});
