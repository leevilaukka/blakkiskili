// A slow handler must not stop the bot from answering other users. This drives the real bot
// through a polling loop (fake Telegram API) with /data's upload held back, like a slow upload.

import { afterEach, describe, expect, test } from "bun:test";
import type { Update } from "grammy/types";
import { ALLOWED_UPDATES, createBot } from "../src/bot/index.ts";
import { startPolling } from "../src/bot/polling.ts";
import { RateLimiter } from "../src/bot/ratelimit.ts";
import type { Config } from "../src/config.ts";
import { setup, tg, TEST_SECRET } from "./helpers.ts";

const config: Config = {
  botToken: "123:TEST",
  appSecret: TEST_SECRET,
  dbPath: ":memory:",
  adminIds: [],
  mode: "polling",
  port: 0,
  inactivity: { deleteAfterDays: 730, warnDaysBefore: 30 },
  backup: { everyMinutes: 60 },
  accountLinking: false,
  web: { enabled: false, origin: "", port: 0, distDir: "./web/build" },
  auth: { passkeys: false, local: false },
};

const command = (id: number, from: number, text: string): Update =>
  ({
    update_id: id,
    message: {
      message_id: id, date: 0, text,
      from: { id: from, is_bot: false, first_name: `u${from}` },
      chat: { id: from, type: "private", first_name: `u${from}` },
      entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }],
    },
  }) as Update;

function pollingBot(updates: Update[]) {
  const env = setup();
  const bot = createBot(config, env.services, { limiter: new RateLimiter(10_000, 60_000) });
  bot.botInfo = {
    id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot",
    can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: false,
  } as typeof bot.botInfo;

  const sent: { method: string; chat: number }[] = [];
  let releaseUpload!: () => void;
  const uploadGate = new Promise<void>((resolve) => (releaseUpload = resolve));
  let delivered = false;

  bot.api.config.use(async (_prev, method, payload) => {
    const p = payload as Record<string, any>;
    if (method === "getUpdates") {
      if (!delivered) {
        delivered = true;
        return { ok: true, result: updates } as any;
      }
      await Bun.sleep(20); // like long polling with nothing new
      return { ok: true, result: [] } as any;
    }
    if (method === "sendDocument") await uploadGate; // a slow upload to Telegram
    if (method.startsWith("send")) sent.push({ method, chat: p.chat_id });
    const result = method.startsWith("send") ? { message_id: 1, date: 0, chat: { id: p.chat_id, type: "private" }, text: "" } : true;
    return { ok: true, result } as any;
  });
  return { env, bot, sent, releaseUpload };
}

const until = async (condition: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!condition() && Date.now() < end) await Bun.sleep(5);
  return condition();
};

describe("concurrent updates", () => {
  let stop: (() => Promise<unknown>) | undefined;
  afterEach(async () => {
    await stop?.();
    stop = undefined;
  });

  test("another user is answered while /data is still uploading", async () => {
    const { env, bot, sent, releaseUpload } = pollingBot([command(1, 111, "/data"), command(2, 222, "/help")]);
    env.services.accounts.register(tg(111), { name: "u111", fullName: "u111", weight: 80, height: 180, gender: "mies" });

    const runner = startPolling(bot, ALLOWED_UPDATES);
    stop = async () => {
      releaseUpload();
      await runner.stop();
    };

    // The other user's help text arrives although the first user's document is still stuck
    expect(await until(() => sent.some((m) => m.chat === 222))).toBe(true);
    expect(sent.some((m) => m.method === "sendDocument")).toBe(false);

    releaseUpload();
    expect(await until(() => sent.some((m) => m.method === "sendDocument" && m.chat === 111))).toBe(true);
  });

  test("one user's updates are still handled in order", async () => {
    const { env, bot, sent, releaseUpload } = pollingBot([command(1, 333, "/data"), command(2, 333, "/help")]);
    env.services.accounts.register(tg(333), { name: "u333", fullName: "u333", weight: 80, height: 180, gender: "mies" });
    const runner = startPolling(bot, ALLOWED_UPDATES);
    stop = async () => {
      releaseUpload();
      await runner.stop();
    };

    // /data announced the export and is stuck uploading; /help must wait for it
    expect(await until(() => sent.length >= 1)).toBe(true);
    await Bun.sleep(100);
    expect(sent.map((m) => m.method)).toEqual(["sendMessage"]);

    releaseUpload();
    expect(await until(() => sent[sent.length - 1]?.method === "sendMessage" && sent.length > 2)).toBe(true);
    const methods = sent.map((m) => m.method);
    expect(methods.indexOf("sendDocument")).toBeGreaterThan(0);
    expect(methods[methods.length - 1]).toBe("sendMessage"); // /help, after the documents
  });
});

/** A Telegram that gives the same updates until it is asked for later ones, as the real one does. */
function telegram(updates: Update[]) {
  return {
    left: updates,
    /** `heard`: whether a long poll after the first reaches Telegram; `answers`: when the bot's messages are through. */
    bot(env: ReturnType<typeof setup>, { heard = true, answers = Promise.resolve() }: { heard?: boolean; answers?: Promise<void> } = {}) {
      const bot = createBot(config, env.services, { limiter: new RateLimiter(10_000, 60_000) });
      bot.botInfo = { id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot" } as typeof bot.botInfo;
      bot.api.config.use(async (_prev, method, payload, signal) => {
        if (method !== "getUpdates") {
          await answers;
          return { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: "private" }, text: "" } } as any;
        }
        const { offset = 0, timeout = 0 } = payload as { offset?: number; timeout?: number };
        const gone = new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
        if (offset > 0 && timeout > 0 && !heard) return gone;
        this.left = this.left.filter((u) => u.update_id >= offset);
        return this.left.length || timeout === 0 ? ({ ok: true, result: [...this.left] } as any) : gone;
      });
      return bot;
    },
  };
}

describe("updates sent again", () => {
  function drinker() {
    const env = setup();
    const { id } = env.services.accounts.register(tg(1), { name: "u1", weight: 80, height: 180, gender: "mies" }).profile;
    return { env, drinks: () => env.services.drinks.since(id, 0).length };
  }

  test("the same update twice is one drink", async () => {
    const { env, drinks } = drinker();
    const bot = telegram([]).bot(env);
    await bot.handleUpdate(command(7, 1, "/kalja033"));
    env.clock.now += 5_000;
    await bot.handleUpdate(command(7, 1, "/kalja033"));
    expect(drinks()).toBe(1);
    await bot.handleUpdate(command(8, 1, "/kalja033"));
    expect(drinks()).toBe(2);
  });

  test("stopped before Telegram heard that an update was taken: the next process doesn't get it again", async () => {
    const { env, drinks } = drinker();
    const server = telegram([command(7, 1, "/kalja033")]);
    const old = startPolling(server.bot(env, { heard: false }), ALLOWED_UPDATES);
    expect(await until(() => drinks() === 1)).toBe(true);
    server.left.push(command(8, 1, "/kalja033")); // sent while it is stopping: the next one's to handle
    await old.stop();
    const fresh = startPolling(server.bot(env), ALLOWED_UPDATES);
    expect(await until(() => drinks() > 1 && server.left.length === 0)).toBe(true);
    await fresh.stop();
    expect(drinks()).toBe(2);
  });

  test("stopping waits for the updates being handled: the database closes next", async () => {
    const { env, drinks } = drinker();
    const answers = Promise.withResolvers<void>();
    const runner = startPolling(telegram([command(7, 1, "/kalja033")]).bot(env, { answers: answers.promise }), ALLOWED_UPDATES);
    expect(await until(() => drinks() === 1)).toBe(true);
    let stopped = false;
    const stopping = runner.stop().then(() => (stopped = true));
    await Bun.sleep(60);
    expect(stopped).toBe(false);
    answers.resolve();
    await stopping;
    expect(runner.size()).toBe(0);
  });
});
