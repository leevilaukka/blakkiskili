import { afterEach, describe, expect, test } from "bun:test";
import { GrammyError, type Api } from "grammy";
import { announcementKeyboard, announcementPage } from "../src/services/announcements.ts";
import { runAnnouncementJob } from "../src/bot/announcements.ts";
import { announcementRuns, announcementText } from "../src/server/announcements.ts";
import type { PushMessage, PushSender } from "../src/server/webpush.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const T0 = Date.parse("2026-11-06T20:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const profile = { name: "n", weight: 80, height: 180, gender: "mies" as const };
const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", p256dh: "a", auth: "b" };

describe("announcement text", () => {
  test("turns the allowed tags into runs and decodes entities", () => {
    expect(announcementRuns("Uutta: <b>/kuvaaja</b> ja <a href=\"https://kili.test/help\">ohje</a> &amp; lisää")).toEqual([
      { text: "Uutta: " },
      { text: "/kuvaaja", bold: true },
      { text: " ja " },
      { text: "ohje", href: "https://kili.test/help" },
      { text: " & lisää" },
    ]);
    expect(announcementRuns("<i>vino</i> <code>3 cl</code>")).toEqual([
      { text: "vino", italic: true },
      { text: " " },
      { text: "3 cl", code: true },
    ]);
    expect(announcementRuns("<b><i>molemmat</i></b>")).toEqual([{ text: "molemmat", bold: true, italic: true }]);
    // Escaped markup is text, not a tag.
    expect(announcementRuns("&lt;b&gt;ei lihavaa&lt;/b&gt;")).toEqual([{ text: "<b>ei lihavaa</b>" }]);
  });

  test("keeps site paths and http(s) links, drops other schemes", () => {
    expect(announcementRuns("<a href=\"/settings\">asetukset</a>")[0]).toEqual({ text: "asetukset", href: "/settings" });
    expect(announcementRuns("<a href=\"javascript:alert(1)\">x</a>")[0]).toEqual({ text: "x" });
    expect(announcementRuns("<a href=\"//evil.test/\">x</a>")[0]).toEqual({ text: "x" });
  });

  test("plains the text for a push notification", () => {
    expect(announcementText("Uutta: <b>/kuvaaja</b> &amp; <a href=\"/help\">ohje</a>")).toBe("Uutta: /kuvaaja & ohje");
  });
});

describe("Announcements", () => {
  test("unseen respects the signup floor, the clock and per-announcement seen rows", () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "web" },
      { publishedAt: at(45), text: "telegram", showOnWeb: false },
      { publishedAt: at(60), text: "push", push: true },
      { publishedAt: at(120), text: "future" },
    ]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    const current = () => services.accounts.get(accountId)!;

    clock.now = T0 + 90 * 60_000;
    expect(services.announcements.unseen(current()).map((a) => a.text)).toEqual(["web", "telegram", "push"]);
    expect(services.announcements.unseen(current()).map((a) => [a.showOnWeb, a.push])).toEqual([
      [true, false],
      [false, false],
      [true, true],
    ]);

    // A website dismiss marks only what the banner showed; the Telegram-only one stays due.
    const web = services.announcements.unseen(current()).filter((a) => a.showOnWeb);
    services.announcements.markSeen(accountId, web.map((a) => a.id));
    services.announcements.markSeen(accountId, web.map((a) => a.id)); // idempotent
    expect(services.announcements.unseen(current()).map((a) => a.text)).toEqual(["telegram"]);

    // The bot sends and marks exactly what it sent.
    const telegram = services.announcements.unseen(current());
    services.announcements.markSeen(accountId, telegram.map((a) => a.id));
    expect(services.announcements.unseen(current())).toEqual([]);
  });

  test("new accounts skip the backlog, and publishedAt must be unique", () => {
    const { services } = setup(T0, [{ publishedAt: at(-30), text: "old" }]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    expect(services.announcements.unseen(services.accounts.get(accountId)!)).toEqual([]);
    expect(() => setup(T0, [{ publishedAt: at(10), text: "a" }, { publishedAt: at(10), text: "b" }])).toThrow();
  });
});

describe("announcements API", () => {
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });

  test("lists only web announcements, and dismissing marks only those seen", async () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "web <b>ensimmäinen</b>" },
      { publishedAt: at(45), text: "vain telegram", showOnWeb: false },
      {
        publishedAt: at(60),
        text: "web toinen",
        buttons: [
          { text: "Avaa", url: "https://kili.test/year", miniapp: "/year" },
          { text: "Tilastot", node: "stats" },
          { text: "Muualle", url: "https://example.test/x" },
        ],
      },
    ]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    clock.now = T0 + 90 * 60_000;

    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot" });
    apps.push(app);
    const cookie = `__Host-kili=${services.webSessions.createSession(accountId, null).sessionToken}`;
    const call = (method: string, path: string) =>
      app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1" } }));

    const list = (await (await call("GET", "/api/announcements")).json()) as { announcements: { id: number; runs: unknown }[] };
    expect(list.announcements.map((a) => a.runs)).toEqual([
      [
        { text: "web " },
        { text: "ensimmäinen", bold: true },
      ],
      [{ text: "web toinen" }],
    ]);
    // Link buttons only; a page of the site as its path.
    expect((list.announcements[1] as unknown as { links: unknown }).links).toEqual([
      { text: "Avaa", href: "/year" },
      { text: "Muualle", href: "https://example.test/x" },
    ]);

    expect((await call("POST", "/api/announcements/seen")).status).toBe(200);
    expect(await (await call("GET", "/api/announcements")).json()).toEqual({ announcements: [] });
    expect(services.announcements.unseen(services.accounts.get(accountId)!).map((a) => a.text)).toEqual(["vain telegram"]);
  });

  test("needs a signed-in account", async () => {
    const { services } = setup();
    const app = serveTestApp({ services, origin: ORIGIN, botToken: "1:x", botUsername: "kili_bot" });
    apps.push(app);
    expect((await app(new Request(`${ORIGIN}/api/announcements`))).status).toBe(401);
    expect(
      (await app(new Request(`${ORIGIN}/api/announcements/seen`, { method: "POST", headers: { origin: ORIGIN, "x-kili": "1" } }))).status,
    ).toBe(401);
  });
});

describe("announcement job", () => {
  /** Telegram refuses (blocked bot), so these fall through to Web Push. */
  const blocked = new GrammyError("Forbidden", { ok: false, error_code: 403, description: "Forbidden" }, "sendMessage", {});
  const silent = { sendMessage: () => Promise.reject(blocked) } as unknown as Api;

  function pushSender(result: "ok" | "failed" | "gone", sent: PushMessage[] = []): PushSender {
    return {
      async send(_target, message) {
        sent.push(message);
        return result;
      },
    };
  }

  test("pushes due announcements once and counts them as served", async () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "Terve <b>maailma</b>", push: true },
      { publishedAt: at(120), text: "vasta myöhemmin", push: true },
      { publishedAt: at(40), text: "ei pushia" },
    ]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    services.push.upsert(accountId, sub);
    clock.now = T0 + 40 * 60_000;

    const sent: PushMessage[] = [];
    const first = await runAnnouncementJob({ api: silent, services, push: pushSender("ok", sent) }, async () => {});
    expect(first).toEqual({ accounts: 1, sent: 1, undeliverable: 0, failed: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ title: "📣 Tiedote", body: "Terve maailma", url: "/", tag: `announcement-${T0 + 30 * 60_000}` });
    expect(services.announcements.unseen(services.accounts.get(accountId)!).map((a) => a.text)).toEqual(["ei pushia"]);

    // Nothing left to push: no second notification for the same announcement.
    const again = await runAnnouncementJob({ api: silent, services, push: pushSender("ok", sent) }, async () => {});
    expect(again).toEqual({ accounts: 0, sent: 0, undeliverable: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  test("buttons go under the pushed Telegram message, in the account's language", async () => {
    const { services, clock } = setup(T0, [
      {
        publishedAt: at(30),
        text: "Uutta",
        push: true,
        buttons: [
          { text: "Avaa", textEn: "Open", url: "https://kili.test/year" },
          { text: "Tilastot", node: "stats" },
        ],
      },
    ]);
    services.accounts.register(tg(1), profile);
    clock.now = T0 + 40 * 60_000;

    const messages: unknown[][] = [];
    const api = { sendMessage: async (...args: unknown[]) => void messages.push(args) } as unknown as Api;
    await runAnnouncementJob({ api, services }, async () => {});
    expect(messages[0]![2]).toMatchObject({
      reply_markup: { inline_keyboard: [[{ text: "Avaa", url: "https://kili.test/year" }], [{ text: "Tilastot", callback_data: "m:stats" }]] },
    });
  });

  test("a miniapp button opens in the Mini App on Telegram and keeps its url on Discord", async () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "Uutta", push: true, buttons: [{ text: "Avaa", url: "https://kili.test/year", miniapp: "/year" }] },
    ]);
    services.accounts.register(tg(1), profile);
    clock.now = T0 + 40 * 60_000;
    const messages: unknown[][] = [];
    const api = { sendMessage: async (...args: unknown[]) => void messages.push(args) } as unknown as Api;
    await runAnnouncementJob({ api, services, appLink: (path) => `https://t.me/kili_bot?startapp=${path.slice(1)}` }, async () => {});
    expect(messages[0]![2]).toMatchObject({ reply_markup: { inline_keyboard: [[{ text: "Avaa", url: "https://t.me/kili_bot?startapp=year" }]] } });
    expect(announcementKeyboard(services.announcements.reach().map((a) => a), "fi")).toEqual([[{ text: "Avaa", url: "https://kili.test/year" }]]);
    // Without a Main Mini App the link is the site's.
    expect(announcementKeyboard(services.announcements.reach(), "fi", () => null)).toEqual([[{ text: "Avaa", url: "https://kili.test/year" }]]);
  });

  test("a push opens the page of the site the first button leads to", () => {
    const page = (buttons: object[], origin?: string) => announcementPage({ buttons: buttons as never }, origin);
    expect(page([])).toBe("/");
    expect(page([{ text: "a", url: "https://kili.test/year", miniapp: "/year" }])).toBe("/year");
    expect(page([{ text: "a", node: "stats" }, { text: "b", url: "https://kili.test/help?x=1#y" }], "https://kili.test")).toBe("/help?x=1#y");
    expect(page([{ text: "a", url: "https://example.test/help" }], "https://kili.test")).toBe("/");
  });

  test("a button needs text and exactly one of url (https) or node", () => {
    const make = (button: object) => () => setup(T0, [{ publishedAt: at(1), text: "x", buttons: [button as never] }]);
    expect(make({ text: "a" })).toThrow();
    expect(make({ text: "a", url: "http://x.test", })).toThrow();
    expect(make({ text: "a", url: "https://x.test", node: "stats" })).toThrow();
    expect(make({ text: "a", node: "stats" })).not.toThrow();
    expect(make({ text: "a", url: "https://x.test", miniapp: "/year" })).not.toThrow();
    expect(make({ text: "a", url: "https://x.test", miniapp: "/nowhere" })).toThrow();
    expect(make({ text: "a", node: "stats", miniapp: "/year" })).toThrow();
  });

  test("a transient failure is retried, and a dead subscription is forgotten", async () => {
    const { services, clock } = setup(T0, [{ publishedAt: at(30), text: "Uutinen", push: true }]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    services.push.upsert(accountId, sub);
    clock.now = T0 + 40 * 60_000;

    expect(await runAnnouncementJob({ api: silent, services, push: pushSender("failed") }, async () => {})).toMatchObject({ failed: 1, sent: 0 });
    expect(services.announcements.unseen(services.accounts.get(accountId)!)).toHaveLength(1);

    expect(await runAnnouncementJob({ api: silent, services, push: pushSender("gone") }, async () => {})).toMatchObject({ undeliverable: 1 });
    expect(services.push.has(accountId)).toBe(false);
    expect(services.announcements.unseen(services.accounts.get(accountId)!)).toHaveLength(1);
  });

  test("an account that turned announcement messages off gets none, and still sees them on its next use", async () => {
    const { services, clock } = setup(T0, [{ publishedAt: at(30), text: "Uutinen", push: true }]);
    const off = services.accounts.register(tg(1), profile).profile.id;
    services.push.upsert(off, sub);
    services.accounts.setAnnouncementMessages(off, false);
    clock.now = T0 + 40 * 60_000;

    const messages: unknown[] = [];
    const api = { sendMessage: async (...args: unknown[]) => void messages.push(args) } as unknown as Api;
    const pushes: PushMessage[] = [];
    expect(await runAnnouncementJob({ api, services, push: pushSender("ok", pushes) }, async () => {})).toEqual({ accounts: 0, sent: 0, undeliverable: 0, failed: 0 });
    expect(messages).toEqual([]);
    expect(pushes).toEqual([]);
    expect(services.announcements.unseen(services.accounts.get(off)!).map((a) => a.text)).toEqual(["Uutinen"]);

    // Turned back on: the waiting one comes.
    services.accounts.setAnnouncementMessages(off, true);
    expect(await runAnnouncementJob({ api, services, push: pushSender("ok", pushes) }, async () => {})).toMatchObject({ sent: 1 });
    expect(messages).toHaveLength(1);
  });

  test("pushes an announcement hidden from the website too", async () => {
    const { services, clock } = setup(T0, [{ publishedAt: at(30), text: "Vain push", push: true, showOnWeb: false }]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    services.push.upsert(accountId, sub);
    clock.now = T0 + 40 * 60_000;

    const sent: PushMessage[] = [];
    expect(await runAnnouncementJob({ api: silent, services, push: pushSender("ok", sent) }, async () => {})).toMatchObject({ sent: 1 });
    expect(sent[0]!.body).toBe("Vain push");
  });

  test("Telegram comes before Web Push, and gets it without a subscription", async () => {
    const { services, clock } = setup(T0, [{ publishedAt: at(30), text: "<b>Uutta</b>", push: true }]);
    const both = services.accounts.register(tg(1), profile).profile.id;
    services.push.upsert(both, sub);
    services.accounts.register(tg(2), profile);
    clock.now = T0 + 40 * 60_000;

    const messages: [number, string][] = [];
    const api = { sendMessage: async (chat: number, text: string) => void messages.push([chat, text]) } as unknown as Api;
    const pushes: PushMessage[] = [];
    expect(await runAnnouncementJob({ api, services, push: pushSender("ok", pushes) }, async () => {})).toMatchObject({ sent: 2 });
    expect(messages.map(([chat]) => chat).sort()).toEqual([1, 2]);
    expect(messages[0]![1]).toContain("<b>Uutta</b>");
    expect(pushes).toHaveLength(0);
    expect(services.announcements.unseen(services.accounts.get(both)!)).toEqual([]);
  });

  test("an unreachable account keeps it unseen and isn't tried again, not even after a restart", async () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "Uutinen", push: true },
      { publishedAt: at(90), text: "Toinen", push: true },
    ]);
    const accountId = services.accounts.register(tg(1), profile).profile.id;
    clock.now = T0 + 40 * 60_000;
    expect(services.announcements.pushCandidates()).toEqual([accountId]);

    expect(await runAnnouncementJob({ api: silent, services }, async () => {})).toMatchObject({ undeliverable: 1 });
    // Stored in the database, so the next run (in this process or a restarted one) skips the account.
    expect(services.announcements.pushCandidates()).toEqual([]);
    expect(await runAnnouncementJob({ api: silent, services }, async () => {})).toMatchObject({ accounts: 0 });
    expect(services.announcements.unseen(services.accounts.get(accountId)!)).toHaveLength(1);
    const exported = services.accounts.exportGdpr(accountId)!["account.json"] as { account: Record<string, unknown> };
    expect(exported.account.announcementsUndeliverableUpTo).toBe(at(30));

    // A newer announcement gets one more try, and only that one is attempted.
    clock.now = T0 + 100 * 60_000;
    let tries = 0;
    const counting = { sendMessage: () => (tries++, Promise.reject(blocked)) } as unknown as Api;
    expect(await runAnnouncementJob({ api: counting, services }, async () => {})).toMatchObject({ accounts: 1, undeliverable: 1 });
    expect(tries).toBe(1);
    expect(await runAnnouncementJob({ api: counting, services }, async () => {})).toMatchObject({ accounts: 0 });
    expect(services.announcements.unseen(services.accounts.get(accountId)!).map((a) => a.text)).toEqual(["Uutinen", "Toinen"]);
  });

  test("no published push announcement: no candidates, and accounts without a channel or with messages off are left out", () => {
    const { services, clock } = setup(T0, [
      { publishedAt: at(30), text: "banneri" },
      { publishedAt: at(60), text: "viesti", push: true },
    ]);
    const telegram = services.accounts.register(tg(1), profile).profile.id;
    const off = services.accounts.register(tg(2), profile).profile.id;
    services.accounts.setAnnouncementMessages(off, false);
    clock.now = T0 + 40 * 60_000;
    expect(services.announcements.pushCandidates()).toEqual([]);
    clock.now = T0 + 70 * 60_000;
    expect(services.announcements.pushCandidates()).toEqual([telegram]);
    services.announcements.markSeen(telegram, [Date.parse(at(60))]);
    expect(services.announcements.pushCandidates()).toEqual([]);
  });
});

test("reach counts, per published announcement, the accounts that existed then and those served it", () => {
  const { services, clock } = setup(Date.parse("2026-11-01T12:00:00Z"), [
    { publishedAt: "2026-11-02T12:00:00Z", text: "<b>Ensimmäinen</b>" },
    { publishedAt: "2026-11-04T12:00:00Z", text: "Toinen", push: true },
    { publishedAt: "2026-12-01T12:00:00Z", text: "Tuleva" },
  ]);
  const register = (id: number) => services.accounts.register(tg(id), profile).profile.id;
  const early = register(1);
  register(2);
  clock.now = Date.parse("2026-11-03T12:00:00Z");
  const late = register(3);
  clock.now = Date.parse("2026-11-05T12:00:00Z");
  services.announcements.markSeen(early, [Date.parse("2026-11-02T12:00:00Z")]);
  services.announcements.markSeen(late, [Date.parse("2026-11-04T12:00:00Z")]);

  expect(services.announcements.reach().map((a) => [a.text, a.eligible, a.seen])).toEqual([
    ["Toinen", 3, 1],
    ["<b>Ensimmäinen</b>", 2, 1],
  ]);
});

test("the personal-data export lists push subscriptions and seen announcements, not the push keys", () => {
  const { services, clock } = setup(T0, [{ publishedAt: at(30), text: "Uutinen" }]);
  const accountId = services.accounts.register(tg(1), profile).profile.id;
  services.push.upsert(accountId, { endpoint: "https://fcm.googleapis.com/fcm/send/secret-path", p256dh: "pubkey", auth: "authsecret" });
  clock.now = T0 + 40 * 60_000;
  services.announcements.markSeen(accountId, [T0 + 30 * 60_000]);

  const exported = services.accounts.exportGdpr(accountId)!;
  const gdpr = exported["notifications.json"] as any;
  const json = JSON.stringify(exported);
  expect(gdpr.pushSubscriptions).toEqual([{ pushService: "fcm.googleapis.com", createdAt: expect.any(String), lastSubscribedAt: expect.any(String) }]);
  expect(gdpr.announcementsSeen).toEqual([{ announcementPublishedAt: at(30), seenAt: at(40) }]);
  for (const secret of ["secret-path", "pubkey", "authsecret"]) expect(json).not.toContain(secret);
});
