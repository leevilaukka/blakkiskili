import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { InteractionType } from "discord-api-types/v10";
import { createBot, timedCalls, updateLabel } from "../src/bot/index.ts";
import { Load } from "../src/ops/load.ts";
import type { BotContext } from "../src/bot/context.ts";
import { interactionLabel } from "../src/discord/bot.ts";
import { CrashLog } from "../src/ops/crashes.ts";
import { ErrorReporter, fingerprint, relativePath, stackFrames } from "../src/ops/errors.ts";
import { parseClientError, scrubMessage } from "../src/server/api/errors.ts";
import { SourceMaps } from "../src/server/sourcemaps.ts";
import { StaticSite } from "../src/server/static.ts";
import { serveTestApp, setup, testConfig, tg } from "./helpers.ts";

// The reporter logs every occurrence; keep the test output clean.
const origError = console.error;
beforeAll(() => {
  console.error = () => {};
});
afterAll(() => {
  console.error = origError;
});

function reporter(over: Partial<ConstructorParameters<typeof ErrorReporter>[0]> = {}) {
  const sent: string[] = [];
  const clock = { now: Date.parse("2026-12-16T20:00:00Z") };
  const r = new ErrorReporter({ send: async (html) => void sent.push(html), now: () => clock.now, version: "abc1234", ...over });
  return { r, sent, clock };
}

const boom = (message = "boom") => {
  const e = new TypeError(message);
  e.stack = `TypeError: ${message}\n    at pressNode (/app/src/bot/menu.ts:120:11)\n    at async run (/app/node_modules/grammy/out/composer.js:10:2)`;
  return e;
};

describe("error reporter", () => {
  test("messages the admins once per bug, then with the count after the cooldown", async () => {
    const { r, sent, clock } = reporter({ cooldownMs: 3600_000 });
    r.report("telegram", boom(), "menu s");
    r.report("telegram", boom(), "menu s");
    r.report("telegram", boom(), "menu s");
    await r.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Telegram bot");
    expect(sent[0]).toContain("<code>menu s</code>");
    expect(sent[0]).toContain("TypeError: boom");
    expect(sent[0]).toContain("src/bot/menu.ts:120:11");
    expect(sent[0]).not.toContain("/app/");
    expect(sent[0]).toContain("Version abc1234");

    clock.now += 3600_000;
    r.report("telegram", boom(), "menu s");
    await r.flush();
    expect(sent).toHaveLength(2);
    // The two after the first message and this one.
    expect(sent[1]).toContain("3 times since 2026-12-16 20:00 UTC");
  });

  test("numbers in the message don't make a new bug; another place does", async () => {
    const { r, sent } = reporter();
    r.report("web", boom("no drink 17"), "GET /api/drinks");
    r.report("web", boom("no drink 4242"), "GET /api/drinks");
    r.report("web", boom("no drink 17"), "GET /api/dashboard");
    await r.flush();
    expect(sent).toHaveLength(2);
  });

  test("masks secrets and interaction tokens", async () => {
    const { r, sent } = reporter({ secrets: ["123456:SECRET-TOKEN"] });
    r.report("discord", new Error("failed https://api.telegram.org/bot123456:SECRET-TOKEN/x and aW50ZXJhY3Rpb246MTIzOmFiYw"), "/promillet");
    await r.flush();
    expect(sent[0]).not.toContain("SECRET-TOKEN");
    expect(sent[0]).not.toContain("aW50ZXJhY3Rpb246");
    expect(sent[0]).toContain("&lt;redacted&gt;");
  });

  test("holds messages to a budget an hour, browsers to their own", async () => {
    const { r, sent, clock } = reporter({ perHour: { server: 2, browser: 1 } });
    for (let n = 0; n < 4; n++) r.report("web", boom(`kind ${"abcd"[n]}`), "GET /api/x");
    for (let n = 0; n < 3; n++) r.reportBrowser({ name: "Error", message: `forged ${"abc"[n]}`, frames: [], route: "/" });
    await r.flush();
    expect(sent).toHaveLength(3);
    expect(sent.filter((s) => s.includes("unverified"))).toHaveLength(1);
    // A held one goes out when it happens again in a later hour.
    clock.now += 3600_000;
    r.report("web", boom("kind c"), "GET /api/x");
    await r.flush();
    expect(sent).toHaveLength(4);
    expect(sent[3]).toContain("kind c");
  });

  test("a browser's report is escaped and marked unverified", async () => {
    const { r, sent } = reporter();
    r.reportBrowser({ name: "Error", message: "<b>click</b>", frames: ["/_app/immutable/nodes/3.js:1:2"], route: "/groups/[id]" });
    await r.flush();
    expect(sent[0]).toContain("unverified");
    expect(sent[0]).toContain("&lt;b&gt;click&lt;/b&gt;");
    expect(sent[0]).toContain("Page: <code>/groups/[id]</code>");
  });

  test("stack frames are repository paths without the message line", () => {
    expect(stackFrames(boom())).toEqual(["pressNode (src/bot/menu.ts:120:11)", "async run (node_modules/grammy/out/composer.js:10:2)"]);
    expect(relativePath("f (file:///home/x/vuohiv2/src/a.ts:1:2)")).toBe("f (src/a.ts:1:2)");
    expect(stackFrames("not an error")).toEqual([]);
    // The first frame of our own code, without its column.
    expect(fingerprint("web", null, "E: x", stackFrames(boom()))).toBe("web||E: x|pressNode (src/bot/menu.ts:120");
  });
});

describe("crash log", () => {
  let dir: string;
  let file: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "kili-crash-"));
  });
  afterEach(() => rmSync(file, { force: true }));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const log = (clock: { now: number }, detectKills = true) => {
    file = join(dir, "crashes.json");
    return new CrashLog(file, { now: () => clock.now, detectKills, secrets: ["SECRET-TOKEN-123"] });
  };

  test("a crash is told at the next start, once", () => {
    const clock = { now: Date.parse("2026-12-16T20:00:00Z") };
    expect(log(clock).start()).toBeNull();
    log(clock).crashed("uncaughtException", boom("bad SECRET-TOKEN-123"));
    expect(readFileSync(file, "utf8")).not.toContain("SECRET-TOKEN-123");
    const html = log(clock).start();
    expect(html).toContain("restarted after a crash");
    expect(html).toContain("TypeError: bad &lt;redacted&gt;");
    expect(html).toContain("src/bot/menu.ts:120:11");
    expect(html).not.toContain("without a clean shutdown");
    log(clock).stopped();
    expect(log(clock).start()).toBeNull();
  });

  test("a crash loop is one message an hour, with the count", () => {
    const clock = { now: Date.parse("2026-12-16T20:00:00Z") };
    log(clock).start();
    log(clock).crashed("unhandledRejection", boom());
    expect(log(clock).start()).toContain("a crash");
    for (let n = 0; n < 3; n++) {
      clock.now += 60_000;
      log(clock).crashed("unhandledRejection", boom());
      expect(log(clock).start()).toBeNull();
    }
    clock.now += 3600_000;
    log(clock).crashed("unhandledRejection", boom());
    expect(log(clock).start()).toContain("after 4 crashes");
  });

  test("a run that neither stopped nor crashed was killed", () => {
    const clock = { now: Date.parse("2026-12-16T20:00:00Z") };
    expect(log(clock).start()).toBeNull();
    expect(log(clock).start()).toContain("a stop without a clean shutdown");
    log(clock).stopped();
    expect(log(clock).start()).toBeNull();
    // In development (bun --watch restarts without a signal) it isn't counted.
    clock.now += 2 * 3600_000;
    expect(log(clock, false).start()).toBeNull();
  });

  test("without a file nothing is kept", () => {
    const l = new CrashLog(undefined);
    l.crashed("uncaughtException", boom());
    expect(l.start()).toBeNull();
  });
});

describe("browser reports", () => {
  test("are checked, trimmed and scrubbed", () => {
    expect(parseClientError({ message: "" })).toBeNull();
    expect(parseClientError({ message: 5 })).toBeNull();
    expect(
      parseClientError({
        name: "<script>",
        message: "x",
        frames: ["/_app/immutable/chunks/a.js:1:20", "chrome-extension://abc/x.js:1:2", "https://evil.test/_app/a.js:1:2", 7],
        route: "javascript:alert(1)",
      }),
    ).toEqual({ name: "Error", message: "x", frames: ["/_app/immutable/chunks/a.js:1:20"], route: null });
    expect(scrubMessage("bad https://blakkiskili.party/login#tgAuthResult=eyJpZCI6MX0 and /liity/Ab3dE9 and /api/x?q=karhu")).toBe(
      "bad https://blakkiskili.party/login… and /liity/… and /api/x…",
    );
    expect(scrubMessage(`token ${"a".repeat(40)} end`)).toBe("token … end");
    // what browsers quote from a JSON text: Chrome, Safari
    expect(scrubMessage(`Unexpected token 's', "secretnote" is not valid JSON`)).toBe("Unexpected token … is not valid JSON");
    expect(scrubMessage(`JSON Parse error: Unexpected identifier "secretnote"`)).toBe("JSON Parse error: Unexpected identifier …");
    expect(scrubMessage(`can't read "x"`)).toBe(`can't read "x"`);
    expect(scrubMessage("x y ".repeat(250))).toHaveLength(300);
  });
});

describe("website", () => {
  const ORIGIN = "https://kili.test";
  const apps: ReturnType<typeof serveTestApp>[] = [];
  afterEach(() => {
    for (const a of apps.splice(0)) a.close();
  });
  const world = () => {
    const w = setup();
    const { r, sent } = reporter();
    const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN, errors: r });
    apps.push(app);
    const post = (body: unknown, headers: Record<string, string> = { origin: ORIGIN, "x-kili": "1" }, ip = "1.2.3.4") =>
      app(new Request(`${ORIGIN}/api/client-errors`, { method: "POST", headers, body: JSON.stringify(body) }), ip);
    return { ...w, r, sent, app, post };
  };

  test("a browser's report reaches the admins, signed out too", async () => {
    const { post, r, sent } = world();
    const res = await post({ name: "TypeError", message: "x is undefined", frames: ["/_app/immutable/nodes/2.js:1:99"], route: "/log" });
    expect(res.status).toBe(204);
    await r.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("TypeError: x is undefined");
    expect(sent[0]).toContain("/_app/immutable/nodes/2.js:1:99");
    expect(sent[0]).toContain("<code>/log</code>");
  });

  test("needs our origin and header, a report and stays within the rate limit", async () => {
    const { post } = world();
    expect((await post({ message: "x" }, { origin: "https://evil.test", "x-kili": "1" })).status).toBe(403);
    expect((await post({ message: "x" }, { origin: ORIGIN })).status).toBe(403);
    expect((await post({ nothing: true })).status).toBe(400);
    const statuses: number[] = [];
    for (let n = 0; n < 11; n++) statuses.push((await post({ message: `m${n}` }, undefined, "5.6.7.8")).status);
    expect(statuses.slice(0, 10).every((s) => s === 204)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  test("a handler that throws is reported by its route's pattern and answers 500", async () => {
    const { app, services, r, sent } = world();
    services.webSessions.authenticate = () => {
      throw boom("sessions broke");
    };
    const res = await app(new Request(`${ORIGIN}/api/groups/zq9x`, { headers: { cookie: "__Host-kili=abc" } }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    await r.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("website API");
    expect(sent[0]).toContain("GET /api/groups/:group");
    expect(sent[0]).not.toContain("zq9x");
  });
});

describe("bots", () => {
  test("an error in a Telegram handler is reported with the menu node, not its argument", async () => {
    const w = setup();
    w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" });
    const { r, sent } = reporter();
    const bot = createBot(testConfig(), w.services, { errors: r });
    bot.botInfo = { id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot" } as typeof bot.botInfo;
    bot.api.config.use(async () => ({ ok: true, result: true }) as never);
    w.services.pending.clear = () => {
      throw boom("pending broke");
    };
    const from = { id: 1, is_bot: false, first_name: "alice" };
    // As the runner does (polling.ts): handleUpdate throws, and the error goes to bot.catch's handler.
    await bot.handleUpdate({
      update_id: 1,
      callback_query: { id: "q", from, chat_instance: "c", data: "m:gm:987654", message: { message_id: 5, date: 0, chat: { id: 1, type: "private", first_name: "a" } } },
    } as never).catch((e) => bot.errorHandler(e));
    await r.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("TypeError: pending broke");
    expect(sent[0]).toMatch(/menu gm/);
    expect(sent[0]).not.toContain("987654");
  });

  test("how long updates and calls to Telegram take is measured, a failing one too, but not waiting for updates", async () => {
    const w = setup();
    w.services.accounts.register(tg(1), { name: "alice", weight: 70, height: 170, gender: "nainen" });
    const load = new Load();
    const bot = createBot(testConfig(), w.services, { load });
    bot.botInfo = { id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot" } as typeof bot.botInfo;
    bot.api.config.use(async () => (await Bun.sleep(20), { ok: true, result: true }) as never);
    const from = { id: 1, is_bot: false, first_name: "alice" };
    await bot.handleUpdate({ update_id: 1, message: { message_id: 5, date: 0, from, chat: { id: 1, type: "private", first_name: "a" }, text: "/kalja033", entities: [{ type: "bot_command", offset: 0, length: 9 }] } } as never);
    const { workMs } = load.take();
    expect(workMs.telegram!.n).toBe(1);
    expect(workMs.telegram!.max).toBeGreaterThan(18);

    const call = (answer: unknown, method = "sendMessage") => timedCalls(load)((async () => { if (answer instanceof Error) throw answer; return answer; }) as never, method as never, {} as never);
    await call({ ok: true, result: true });
    await call({ ok: false, error_code: 403, description: "blocked" });
    await call({ ok: false, error_code: 429, description: "slow down" });
    await call({ ok: false, error_code: 502, description: "Bad Gateway" });
    await expect(call(new Error("no network"))).rejects.toThrow("no network");
    await call({ ok: true, result: [] }, "getUpdates");
    expect(load.take()).toMatchObject({ workMs: { telegramApi: { n: 5 } }, counts: { telegramFailed: 3 } });
  });

  test("Telegram updates are labelled by command or kind", () => {
    const ctx = (update: Record<string, unknown>) => {
      const message = update.message as Record<string, unknown> | undefined;
      return { update: { update_id: 1, ...update }, message, chat: message?.chat, callbackQuery: update.callback_query } as unknown as BotContext;
    };
    expect(updateLabel(ctx({ message: { text: "/Kalja033 extra", chat: { type: "private" } } }))).toBe("/kalja033");
    expect(updateLabel(ctx({ message: { text: "karhu 0.5", chat: { type: "private" } } }))).toBe("message:text");
    expect(updateLabel(ctx({ message: { photo: [], chat: { type: "group" } } }))).toBe("message:photo (group)");
    expect(updateLabel(ctx({ callback_query: { data: "kg:3" } }))).toBe("chart page");
    expect(updateLabel(ctx({ inline_query: { query: "karhu" } }))).toBe("inline_query");
  });

  test("Discord interactions are labelled by command, node or form", () => {
    const i = (type: InteractionType, data: Record<string, unknown>) => ({ type, data }) as unknown as Parameters<typeof interactionLabel>[0];
    expect(interactionLabel(i(InteractionType.ApplicationCommand, { name: "juoma", options: [{ name: "nimi", value: "karhu" }] }))).toBe("/juoma");
    expect(interactionLabel(i(InteractionType.MessageComponent, { custom_id: "m:gm:987654" }))).toMatch(/^menu gm/);
    expect(interactionLabel(i(InteractionType.MessageComponent, { custom_id: "sel", values: ["m:s"] }))).toBe("menu s");
    expect(interactionLabel(i(InteractionType.ModalSubmit, { custom_id: "f:tw" }))).toMatch(/^form tw/);
  });
});

describe("source maps", () => {
  let root: string;
  beforeAll(() => {
    // A build with one script whose map says: line 2, column 11 is line 2, column 11 of
    // web/src/lib/components/layout/JuoTab.svelte (sources are relative to the map's folder, as Vite writes them).
    root = mkdtempSync(join(tmpdir(), "kili-build-"));
    mkdirSync(join(root, "_app/immutable/nodes"), { recursive: true });
    writeFileSync(join(root, "index.html"), "<!doctype html>");
    writeFileSync(join(root, "_app/immutable/nodes/3.abc.js"), "x\ny");
    writeFileSync(
      join(root, "_app/immutable/nodes/3.abc.js.map"),
      JSON.stringify({ version: 3, sources: ["../../../../src/lib/components/layout/JuoTab.svelte", "../../../../../src/lib/alcomath.ts"], names: [], mappings: "AAAA;AACA,UAAU,UCAV" }),
    );
    writeFileSync(join(root, "secret.js.map"), JSON.stringify({ version: 3, sources: ["x"], names: [], mappings: "AAAA" }));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("map the build's places back to repository paths", async () => {
    const maps = new SourceMaps(root);
    expect(await maps.map("/_app/immutable/nodes/3.abc.js:2:11")).toBe("web/src/lib/components/layout/JuoTab.svelte:2:11");
    // The bot's own code, which the site imports from outside web/.
    expect(await maps.map("/_app/immutable/nodes/3.abc.js:2:21")).toBe("src/lib/alcomath.ts:2:1");
  });

  test("leave alone what they can't map, and read nothing outside the build's scripts", async () => {
    const maps = new SourceMaps(root);
    // A chunk an older build had (a page opened before a deploy).
    expect(await maps.map("/_app/immutable/nodes/gone.js:1:5")).toBe("/_app/immutable/nodes/gone.js:1:5");
    expect(await maps.map("/_app/../secret.js:1:1")).toBe("/_app/../secret.js:1:1");
    expect(await maps.map("not a frame")).toBe("not a frame");
    expect(parseClientError({ message: "x", frames: ["/_app/../secret.js:1:1"] })?.frames).toEqual([]);
  });

  test("are never served", async () => {
    const site = new StaticSite(root);
    expect((await site.serve("/_app/immutable/nodes/3.abc.js")).status).toBe(200);
    expect((await site.serve("/_app/immutable/nodes/3.abc.js.map")).status).toBe(404);
    expect((await site.serve("/secret.js.map")).status).toBe(404);
  });

  test("a browser's report reaches the admins in source lines", async () => {
    const w = setup();
    const { r, sent } = reporter();
    const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: "https://kili.test", errors: r, sourceMaps: new SourceMaps(root) });
    try {
      const res = await app(
        new Request("https://kili.test/api/client-errors", {
          method: "POST",
          headers: { origin: "https://kili.test", "x-kili": "1" },
          body: JSON.stringify({ name: "TypeError", message: "x is undefined", frames: ["/_app/immutable/nodes/3.abc.js:2:11", "/_app/immutable/nodes/gone.js:1:5"], route: "/log" }),
        }),
      );
      expect(res.status).toBe(204);
      await r.flush();
      expect(sent[0]).toContain("web/src/lib/components/layout/JuoTab.svelte:2:11\n/_app/immutable/nodes/gone.js:1:5");
    } finally {
      app.close();
    }
  });
});
