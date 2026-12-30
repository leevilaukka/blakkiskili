// End-to-end: real bot + services, fake Telegram API. Every outgoing message is checked to
// be HTML that Telegram would accept (only <b>/<code>, balanced, no stray "<" or "&").

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { HOUR_MS } from "../src/lib/units.ts";
import type { Update } from "grammy/types";
import { ALLOWED_UPDATES, createBot } from "../src/bot/index.ts";
import { privacyHtml } from "../src/bot/context.ts";
import { productReportNotice } from "../src/bot/admin.ts";
import { RateLimiter } from "../src/bot/ratelimit.ts";
import { PersonalMenus } from "../src/bot/personalmenus.ts";
import { commandMenus } from "../src/bot/commands.ts";
import type { Announcement } from "../src/announcements.ts";
import { Products } from "../src/services/products.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import type { BarcodeIO } from "../src/bot/barcode.ts";
import { catalogJson } from "./fixtures.ts";
import type { Config } from "../src/config.ts";
import { toCsv } from "../src/lib/csv.ts";
import { legacyHash } from "../src/lib/ids.ts";
import { setup, TEST_SECRET } from "./helpers.ts";
import { PRODUCTS_PER_ACCOUNT } from "../src/services/customproducts.ts";
import { E, STRINGS } from "../src/strings.ts";
import { startPath } from "../shared/startapp.ts";
import { AREAS } from "../web/src/lib/i18n/index.ts";
import { drinksBefore, estimateWith } from "../src/lib/bac.ts";

const config: Config = {
  botToken: "123:TEST",
  appSecret: TEST_SECRET,
  dbPath: ":memory:",
  adminIds: [1],
  mode: "polling",
  port: 0,
  inactivity: { deleteAfterDays: 730, warnDaysBefore: 30 },
  backup: { everyMinutes: 60 },
  accountLinking: false,
  web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "./web/build" },
  auth: { passkeys: false, local: false },
};

interface Call {
  method: string;
  payload: Record<string, any>;
}

function assertTelegramHtml(text: string) {
  const stack: string[] = [];
  const stripped = text.replace(/<(\/?)(b|code|a)(?: href="[^"<>]*")?>/g, (_m, close: string, tag: string) => {
    if (close) expect(stack.pop()).toBe(tag);
    else stack.push(tag);
    return "";
  });
  expect(stack).toEqual([]);
  expect(stripped).not.toMatch(/[<>]/);
  expect(stripped).not.toMatch(/&(?!(amp|lt|gt);)/);
}

function harness(
  limiter = new RateLimiter(10_000, 60_000),
  announcements: Announcement[] = [],
  products?: Products,
  overrides: Partial<Config> = {},
  barcodes?: { service: Barcodes; io: BarcodeIO },
  /** People's own "/" menus on (personalmenus.ts); off by default, as their calls would show in every test. */
  withMenus = false,
) {
  const env = setup(undefined, announcements, products, barcodes?.service);
  const menus = withMenus ? new PersonalMenus(() => bot.api, { ...config, ...overrides }) : undefined;
  const bot: ReturnType<typeof createBot> = createBot({ ...config, ...overrides }, env.services, { limiter, feedbackGraceMs: 20, barcodeIO: barcodes?.io, menus });
  bot.botInfo = {
    id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot",
    can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false,
    can_connect_to_business: false, has_main_web_app: false,
  } as typeof bot.botInfo;

  const calls: Call[] = [];
  let messageId = 100;
  // Who Telegram says is in which chat ("chat:user"), for getChatMember. "down" makes it fail.
  const chatMembers = new Set<string>();
  let telegramDown = false;
  bot.api.config.use(async (_prev, method, payload) => {
    const p = payload as Record<string, any>;
    calls.push({ method, payload: p });
    if (typeof p.text === "string" && p.parse_mode === "HTML") assertTelegramHtml(p.text);
    if (method === "getChatMember" && telegramDown) return { ok: false, error_code: 502, description: "Bad Gateway" } as any;
    const result: unknown =
      method === "getFile" ? { file_id: p.file_id, file_unique_id: "u", file_path: `docs/${p.file_id}` }
      : method === "getChatMember"
        ? { status: chatMembers.has(`${p.chat_id}:${p.user_id}`) ? "member" : "left", user: { id: p.user_id, is_bot: false, first_name: "x" } }
      : method.startsWith("send") || method === "editMessageText"
        ? { message_id: ++messageId, date: 0, chat: { id: p.chat_id ?? 0, type: "private" }, text: p.text ?? "" }
        : true;
    return { ok: true, result } as any;
  });

  // Like Telegram: update types the bot didn't ask for (allowed_updates) are never delivered.
  const realHandle = bot.handleUpdate.bind(bot);
  bot.handleUpdate = async (update: Update) => {
    const type = Object.keys(update).find((k) => k !== "update_id")!;
    if (!(ALLOWED_UPDATES as readonly string[]).includes(type)) return;
    return realHandle(update);
  };

  let updateId = 0;
  // Telegram's language of each user (language_code); none by default.
  const languages = new Map<number, string>();
  const user = (id: number, username: string) => ({ id, is_bot: false, first_name: username, username, language_code: languages.get(id) });
  const chatOf = (id: number, group?: string) =>
    group ? { id, type: "supergroup" as const, title: group } : { id, type: "private" as const, first_name: "x" };

  const send = async (from: number, text: string, group?: { id: number; title: string }, date = 0) => {
    const isCmd = text.startsWith("/");
    const update = {
      update_id: ++updateId,
      message: {
        message_id: ++messageId, date, text,
        from: user(from, `user${from}`),
        chat: group ? chatOf(group.id, group.title) : chatOf(from),
        entities: isCmd ? [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] : undefined,
      },
    } as Update;
    const before = calls.length;
    await bot.handleUpdate(update);
    return calls.slice(before);
  };

  const press = async (from: number, data: string, group?: { id: number; title: string }, keyboard?: { text: string; url?: string; callback_data?: string }[][]) => {
    const update = {
      update_id: ++updateId,
      callback_query: {
        id: String(updateId), chat_instance: "c", data,
        from: user(from, `user${from}`),
        message: { message_id: 1, date: 0, chat: group ? chatOf(group.id, group.title) : chatOf(from), text: "menu", ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}) },
      },
    } as Update;
    const before = calls.length;
    await bot.handleUpdate(update);
    return calls.slice(before);
  };

  const sendDocument = async (from: number, fileId: string) => {
    const update = {
      update_id: ++updateId,
      message: {
        message_id: ++messageId, date: 0, from: user(from, `user${from}`), chat: chatOf(from),
        document: { file_id: fileId, file_unique_id: fileId, file_name: fileId, file_size: 100 },
      },
    } as Update;
    const before = calls.length;
    await bot.handleUpdate(update);
    return calls.slice(before);
  };

  const sendPhoto = async (from: number, fileId: string) => {
    const update = {
      update_id: ++updateId,
      message: {
        message_id: ++messageId, date: 0, from: user(from, `user${from}`), chat: chatOf(from),
        photo: [
          { file_id: `${fileId}-small`, file_unique_id: "s", width: 90, height: 90 },
          { file_id: fileId, file_unique_id: fileId, width: 1280, height: 960 },
        ],
      },
    } as Update;
    const before = calls.length;
    await bot.handleUpdate(update);
    return calls.slice(before);
  };

  const inlineQuery = async (from: number, query: string, chatType = "sender") => {
    const before = calls.length;
    await bot.handleUpdate({
      update_id: ++updateId,
      inline_query: { id: `iq${updateId}`, from: user(from, `user${from}`), query, offset: "", chat_type: chatType },
    } as Update);
    return calls.slice(before);
  };

  const chooseInline = async (from: number, resultId: string) => {
    const before = calls.length;
    await bot.handleUpdate({
      update_id: ++updateId,
      chosen_inline_result: { result_id: resultId, from: user(from, `user${from}`), query: "x" },
    } as Update);
    return calls.slice(before);
  };

  /** The message Telegram posts into the chat when an inline result is picked. */
  const sendViaBot = async (from: number, text: string) => {
    const before = calls.length;
    await bot.handleUpdate({
      update_id: ++updateId,
      message: { message_id: ++messageId, date: 0, text, from: user(from, `user${from}`), chat: chatOf(from), via_bot: bot.botInfo },
    } as Update);
    return calls.slice(before);
  };

  /** A service message: someone left the chat or was removed from it. */
  const leaveChat = async (left: number, group: { id: number; title: string }, by = left) => {
    const before = calls.length;
    await bot.handleUpdate({
      update_id: ++updateId,
      message: { message_id: ++messageId, date: 0, from: user(by, `user${by}`), chat: chatOf(group.id, group.title), left_chat_member: user(left, `user${left}`) },
    } as Update);
    return calls.slice(before);
  };

  /** A service message: the chat was renamed (`group.title` is the new title). */
  const renameChat = async (by: number, group: { id: number; title: string }) => {
    const before = calls.length;
    await bot.handleUpdate({
      update_id: ++updateId,
      message: { message_id: ++messageId, date: 0, from: user(by, `user${by}`), chat: chatOf(group.id, group.title), new_chat_title: group.title },
    } as Update);
    return calls.slice(before);
  };

  /** A chat_member update (sent when the bot is an admin of the chat). */
  const memberChange = async (who: number, group: { id: number; title: string }, from: string, to: string) => {
    const before = calls.length;
    const member = (status: string) => ({ status, user: user(who, `user${who}`), ...(status === "kicked" ? { until_date: 0 } : {}) });
    await bot.handleUpdate({
      update_id: ++updateId,
      chat_member: { chat: chatOf(group.id, group.title), from: user(1, "admin"), date: 0, old_chat_member: member(from), new_chat_member: member(to) },
    } as Update);
    return calls.slice(before);
  };

  /** Account id of a Telegram user (accounts have random ids; logins point at them). */
  const account = (telegramId: number) =>
    env.services.accounts.byIdentity(env.crypto.identityKey("telegram", telegramId))?.id ?? "none";

  return {
    ...env, bot, calls, send, press, sendDocument, sendPhoto, inlineQuery, chooseInline, sendViaBot, account, leaveChat, renameChat, memberChange, chatMembers,
    setTelegramDown: (down: boolean) => (telegramDown = down),
    setLanguage: (id: number, code: string) => languages.set(id, code),
  };
}

const textOf = (calls: Call[]) => calls.filter((c) => typeof c.payload.text === "string").map((c) => c.payload.text as string).join("\n---\n");
const buttonsOf = (calls: Call[]) =>
  calls.flatMap((c) => (c.payload.reply_markup?.inline_keyboard ?? []).flat()) as { text: string; callback_data: string; web_app?: { url: string } }[];
const urlButtonsOf = (calls: Call[]) =>
  calls.flatMap((c) => (c.payload.reply_markup?.inline_keyboard ?? []).flat()).filter(
    (b): b is { text: string; url: string } => typeof b.url === "string",
  );

// Files served by the fake Telegram file endpoint.
const files = new Map<string, string | Uint8Array<ArrayBuffer>>();
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    const id = url.split("/docs/")[1];
    if (url.startsWith("https://api.telegram.org/file/") && id && files.has(id)) return new Response(files.get(id));
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

describe("bot end-to-end", () => {
  test("tracks command totals without storing who sent them or their arguments", async () => {
    const h = harness();
    await h.send(1001, "/start");
    await h.send(1002, "/start");
    await h.send(1001, "/stats 7");
    await h.send(1001, "not a command");
    await h.press(1001, "m:r");

    expect(h.services.stats.commandUsage()).toEqual([
      { name: "start", count: 2 },
      { name: "stats", count: 1 },
    ]);
    expect(privacyHtml(config)).toContain("Komennoista tilastoidaan vain nimi ja käyttökertojen määrä");
  });

  test("using the bot doesn't rename an account with a typed name, until it asks for Telegram's", async () => {
    const h = harness();
    const { id } = h.services.accounts.register({ platform: "google", platformUserId: "g" }, { name: "Oma Nimi", typedName: true, weight: 80, height: 180, gender: "mies" }).profile;
    h.services.identities.link(id, { platform: "telegram", platformUserId: 1003 });
    await h.send(1003, "/start");
    expect(h.services.accounts.get(id)).toMatchObject({ name: "Oma Nimi", fullName: null, nameFollows: null });
    expect(h.services.identities.names(id, "telegram")?.name).toBe("user1003");
    expect(buttonsOf(await h.press(1003, "m:amn")).map((b) => b.text)).toEqual(expect.arrayContaining(["Telegram: user1003", "✓ Oma nimi"]));
    expect(textOf(await h.press(1003, "m:amn:telegram"))).toContain("user1003");
    expect(h.services.accounts.get(id)).toMatchObject({ name: "user1003", nameFollows: "telegram" });
    await h.press(1003, "m:amo");
    expect(textOf(await h.send(1003, "@joku"))).toContain("2–32");
    expect(textOf(await h.send(1003, "Uusi <b>"))).toContain("Uusi &lt;b&gt;");
    expect(h.services.accounts.get(id)).toMatchObject({ name: "Uusi <b>", fullName: null, nameFollows: null });
  });

  test("counts catalogue searches and barcode lookups anonymously", async () => {
    const h = harness();
    const stats = h.services.stats;
    stats.recordFeature("search", "telegram", "found");
    stats.recordFeature("search", "telegram", "found");
    stats.recordFeature("barcode", "web", "unknown");
    const usage = stats.featureUsage();
    expect(usage.rows).toEqual([
      { feature: "search", surface: "telegram", outcome: "found", total: 2, last30: 2, last7: 2 },
      { feature: "barcode", surface: "web", outcome: "unknown", total: 1, last30: 1, last7: 1 },
    ]);
    const { counts } = stats.trends(h.services.deps.now() - 24 * 3600_000).daily;
    expect([counts.search.at(-1), counts.barcode.at(-1)]).toEqual([2, 1]);
  });

  test("registration, drinking, menus, groups, export, delete", async () => {
    const h = harness();
    const A = 1001;

    const start = await h.send(A, "/start");
    expect(textOf(start)).toContain("Luo tunnus");
    expect(urlButtonsOf(start)).toEqual([]);
    expect(textOf(await h.send(A, "/juoma"))).toContain("Rekisteröidy");

    // Registration flow
    await h.press(A, "m:r");
    expect(textOf(await h.send(A, "kymmenen"))).toContain("Syötä paino uudelleen");
    expect(textOf(await h.send(A, "80"))).toContain("pituus");
    const genderStep = await h.send(A, "180");
    expect(buttonsOf(genderStep).map((b) => b.callback_data)).toContain("m:r:g:m");
    expect(textOf(await h.press(A, "m:r:g:m"))).toContain("Käyttöehdot");
    expect(textOf(await h.press(A, "m:r:t:y"))).toContain("Moikka user1001");
    // In a private chat "Web" opens the site as the Mini App, signed in, not as a link.
    const menu = await h.send(A, "/start");
    expect(buttonsOf(menu)).toContainEqual({ text: E.web + " Web", callback_data: "m:w" });
    expect(buttonsOf(await h.press(A, "m:w"))).toContainEqual({ text: E.web + " Avaa sivusto", web_app: { url: "https://kili.test/tg" } } as never);
    expect(urlButtonsOf(menu)).toEqual([]);
    const uid = h.account(A);
    expect(h.services.accounts.get(uid)).toMatchObject({ weight: 80, height: 180, gender: "mies" });
    // Registration stores the Telegram id (encrypted) for inactivity warnings
    expect(h.services.identities.contacts(uid)).toEqual([{ platform: "telegram", address: String(A) }]);
    // The terms shown include the retention rule
    expect(textOf(await h.send(A, "/terms"))).toContain("24 kuukauteen");

    // Preset drink from the menu
    const juo = await h.press(A, "m:j");
    expect(buttonsOf(juo).map((b) => b.callback_data)).toContain("m:jc:miedot");
    const drank = await h.press(A, "m:d:b50");
    // Presets have a typical energy (50 cl × 40 kcal / 100 ml)
    expect(textOf(drank)).toContain("Juoma tallennettu: 🍺 50cl 4.7%\nTämän illan juomissa on noin <b>200</b> kcal.");
    // Quick button for the latest drink appears
    const quick = buttonsOf(drank).find((b) => b.callback_data.startsWith("m:jl:"));
    expect(quick?.text).toContain("50cl");
    await h.press(A, quick!.callback_data);
    expect(h.services.drinks.since(uid, 0).map((d) => d.kcal)).toEqual([200, 200]);

    // Custom drink
    await h.press(A, "m:jo");
    expect(textOf(await h.send(A, "abc"))).toContain("Liian paljon tai vähän sanoja");
    // Custom drinks have no energy data, and the total says so
    expect(textOf(await h.send(A, "33cl 5,1%"))).toContain("Oma juoma - 33cl 5.1%\nTämän illan juomissa on noin <b>400</b> kcal. Energiatieto puuttuu 1 juomalta.");
    expect(textOf(await h.send(A, "4 40"))).toContain("Oma juoma - 4cl 40%"); // stays in flow

    // Late logging
    await h.press(A, "m:jk");
    expect(textOf(await h.send(A, "30"))).toContain("Tunnit väärin");
    await h.send(A, "2");
    const entered = await h.send(A, "33 4.7\n4 40");
    expect(textOf(entered)).toContain("2 juoma(a) syötetty");
    expect(buttonsOf(entered).map((b) => b.callback_data)).toContain("m:jks");
    expect(textOf(await h.press(A, "m:jks"))).toContain("2 juomaa jälkikellotettu");
    expect(h.services.drinks.since(uid, 0)).toHaveLength(6);

    // Navigating away cancels a flow: text is no longer treated as a drink
    await h.press(A, "m:jo");
    await h.press(A, "m:s");
    expect(textOf(await h.send(A, "33 5"))).toContain("Mitä?");

    // Undo (/laatta) asks for confirmation of the exact drink
    const confirm = await h.send(A, "/laatta");
    const yes = buttonsOf(confirm).find((b) => b.callback_data.startsWith("m:juy:"))!;
    expect(textOf(await h.press(A, yes.callback_data))).toContain("Kumoaminen onnistui");
    expect(h.services.drinks.since(uid, 0)).toHaveLength(5);
    // Pressing the same confirmation twice doesn't undo a second drink
    await h.press(A, yes.callback_data);
    expect(h.services.drinks.since(uid, 0)).toHaveLength(5);

    // Personal summaries and stats
    expect(textOf(await h.send(A, "/promillet"))).toMatch(/Nyt:<\/b> \d/);
    expect(textOf(await h.send(A, "/stats 7"))).toContain("Olet 7 päivän aikana");
    expect(textOf(await h.press(A, "m:to"))).toContain("Oma juoma");
    const kulutus = textOf(await h.press(A, "m:tk:30"));
    expect(kulutus).toContain("<b>30</b> päivän");
    // The undo above removed one of the beers: 200 kcal known, the custom and late drinks unknown
    expect(kulutus).toContain("Juomissa oli energiaa noin <b>200</b> kcal. Energiatieto puuttuu 4 juomalta.");
    expect(textOf(await h.press(A, "m:s"))).toContain("Tämän illan juomissa on noin <b>200</b> kcal.");
    // /kalja033 counts too (200 + 132); a 6 h pause starts a new evening
    expect(textOf(await h.send(A, "/kalja033"))).toContain("Tämän illan juomissa on noin <b>330</b> kcal.");
    await h.send(A, "/laatta").then((c) => h.press(A, buttonsOf(c).find((b) => b.callback_data.startsWith("m:juy:"))!.callback_data));
    h.clock.now += 7 * 3_600_000;
    expect(textOf(await h.send(A, "/kalja033"))).toContain("Tämän illan juomissa on noin <b>130</b> kcal.");
    expect(textOf(await h.send(A, "/laatta").then((c) => h.press(A, buttonsOf(c).find((b) => b.callback_data.startsWith("m:juy:"))!.callback_data)))).toContain("Kumoaminen onnistui");
    h.clock.now -= 7 * 3_600_000;

    // Settings
    await h.press(A, "m:amw");
    expect(textOf(await h.send(A, "300"))).toContain("20kg ja 250kg");
    expect(textOf(await h.send(A, "85"))).toContain("Paino muutettu");
    expect(h.services.accounts.get(uid)!.weight).toBe(85);
    // Tiedotteet viesteinä: on by default, a press turns it off and back on
    expect(buttonsOf(await h.press(A, "m:a")).map((b) => b.callback_data)).toContain("m:ai");
    const announcements = await h.press(A, "m:ai");
    expect(textOf(announcements)).toContain("Tiedotteet viesteinä: <b>päällä</b>");
    expect(buttonsOf(announcements).map((b) => b.callback_data)).toContain("m:ai:0");
    expect(textOf(await h.press(A, "m:ai:0"))).toContain("Tiedotteet viesteinä: <b>pois</b>");
    expect(h.services.accounts.get(uid)!.announcementMessages).toBe(false);
    await h.press(A, "m:ai:1");
    expect(h.services.accounts.get(uid)!.announcementMessages).toBe(true);
    // Vanhat juomat: an age is asked about before anything goes; a bad one changes nothing
    const oldBeer = h.services.drinks.add(uid, 12_000, "Vanha olut", { at: h.clock.now - 800 * 86_400_000 });
    const old = await h.press(A, "m:ao");
    expect(textOf(old)).toContain("Vanhojen juomien poisto: <b>pois</b>");
    expect(buttonsOf(old).map((b) => b.callback_data)).toEqual(["m:ao:14", "m:ao:24", "m:ao:36", "m:ao:60", "m:a"]);
    const sure = await h.press(A, "m:ao:24");
    expect(textOf(sure)).toContain("yli 2 vuotta vanhat");
    expect(textOf(sure)).toContain("juomia 1, mittauksia 0");
    expect(buttonsOf(sure).map((b) => b.callback_data)).toEqual(["m:aoy:24", "m:ao"]);
    await h.press(A, "m:aoy:1");
    expect(h.services.oldDrinks.get(uid)).toBeNull();
    expect(h.services.drinks.get(uid, oldBeer.id)).not.toBeNull();
    expect(textOf(await h.press(A, "m:aoy:24"))).toContain("Poistettiin: juomia 1");
    expect(h.services.drinks.get(uid, oldBeer.id)).toBeNull();
    expect(h.services.oldDrinks.get(uid)).toBe(24);
    expect(textOf(await h.press(A, "m:ao:0"))).toContain("ei enää poisteta");
    expect(h.services.oldDrinks.get(uid)).toBeNull();

    // Groups (let the drinks absorb for a while first)
    h.clock.now += 45 * 60_000;
    const G = { id: -100777, title: "Kilta <3 & co" };
    expect(textOf(await h.send(A, "/moro", G))).toContain("Kilta &lt;3 &amp; co");
    expect(h.services.groups.listFor(h.account(A))[0]).toMatchObject({ name: "Kilta <3 & co", kind: "telegram" }); // the website shows it
    expect(textOf(await h.send(A, "/moro"))).toContain("vain ryhmissä");
    // The chat id (for the group's photo on event screens) is recorded on /moro, and by any
    // command for groups from before it was kept
    const gid = h.services.groups.listFor(h.account(A))[0]!.id;
    expect(h.services.groups.telegramChatId(gid)).toBe(G.id);
    // the evening is noted as one when the group was used, for the first /moro too
    expect(h.services.deps.db.query("SELECT group_id AS id FROM group_use_nights").all()).toEqual([{ id: gid }]);
    // the yearly post's button: anyone in the group turns them off and on; the link stays
    const postsOff = () => (h.services.deps.db.query("SELECT posts_off AS off FROM groups WHERE id = ?").get(gid) as { off: number }).off;
    const post = [[{ text: "Avaa", url: "https://kili.test/x" }], [{ text: "Pois", callback_data: "gp:off" }]];
    const off = (await h.press(999, "gp:off", G, post)).find((c) => c.method === "editMessageReplyMarkup")!.payload.reply_markup.inline_keyboard;
    expect(postsOff()).toBe(1);
    expect(off[0]).toEqual(post[0]);
    expect(off[1][0].callback_data).toBe("gp:on");
    await h.press(A, "gp:on", G, off);
    expect(postsOff()).toBe(0);
    h.services.deps.db.query("UPDATE groups SET chat_enc = NULL").run();

    // /nimeton: in private, so choosing it isn't announced to the group
    const hidden = () => h.services.groups.listFor(h.account(A)).find((g) => g.id === gid)!.screen;
    expect(textOf(await h.send(A, "/nimeton", G))).toContain("privaviestinä");
    const page = await h.send(A, "/nimeton");
    expect(textOf(page)).toContain("Nimetön 1, 2");
    const toggle = buttonsOf(page).find((b) => b.text.includes("Kilta <3 & co"))!;
    expect(toggle.text).toContain("nimellä");
    expect(toggle.callback_data).toBe(`m:ant:${gid.slice(0, 16)}`);
    // a press moves to the next choice: by name → anonymous → not at all → by name
    const pressed = await h.press(A, toggle.callback_data);
    expect(hidden()).toBe("anonymous");
    expect(buttonsOf(pressed).find((b) => b.text.includes("Kilta"))!.text).toContain("nimettömänä");
    const again = await h.press(A, toggle.callback_data);
    expect(hidden()).toBe("absent");
    expect(buttonsOf(again).find((b) => b.text.includes("Kilta"))!.text).toContain("ei näytöillä");
    await h.press(A, toggle.callback_data);
    expect(hidden()).toBe("name");
    await h.press(A, "m:ant:0123456789abcdef"); // not one of A's groups: nothing changes
    await h.press(A, "m:ant:../../x");
    expect(hidden()).toBe("name");
    expect(buttonsOf(await h.press(A, "m:a")).some((b) => b.callback_data === "m:an")).toBe(true); // also under Asetukset
    expect(textOf(await h.send(A, "/help"))).toContain("/nimeton"); // and the help mentions it
    expect(textOf(await h.press(A, "m:hfr"))).toContain("/nimeton");
    const listing = textOf(await h.send(2002, "/promillet@kili_test_bot", G));
    expect(h.services.groups.telegramChatId(gid)).toBe(G.id);
    expect(listing).toContain("user1001...");
    expect(textOf(await h.send(A, "/annokset", G))).toMatch(/user1001\.\.\. [\d.]+kpl/);
    expect(textOf(await h.send(A, "/stats2", G))).toContain("Top10 tilastot <b>annoksina</b>");

    // Chart: a PNG photo in the group, and for yourself in private
    const photo = (await h.send(A, "/kuvaaja", G)).find((c) => c.method === "sendPhoto");
    expect(photo?.payload.caption).toContain("Kilta &lt;3 &amp; co");
    expect(textOf(await h.send(2002, "/kuvaaja", { id: -999, title: "Tyhjä" }))).toContain("Ei piirrettävää");
    expect((await h.send(A, "/kuvaaja")).some((c) => c.method === "sendPhoto")).toBe(true);
    expect((await h.press(A, "kg:0")).some((c) => c.method === "editMessageMedia")).toBe(true); // page buttons swap the photo
    expect(textOf(await h.send(2002, "/moro", G))).toContain("Rekisteröidy");

    // Export
    // (a link to the website: "/tiedot and /data" below)
    for (const command of ["/data", "/tiedot"]) expect(textOf(await h.send(A, command))).toContain("/login#t=");

    // Admin only
    expect(textOf(await h.send(2002, "/admin_stats"))).toContain("Ei käyttöoikeutta");
    // Chart paging demo (admin only): overview + groups, buttons swap the photo
    expect(textOf(await h.send(2002, "/admin_kuvaaja"))).toContain("Ei käyttöoikeutta");
    const demo = await h.send(1, "/admin_kuvaaja");
    expect(demo.some((c) => c.method === "sendPhoto")).toBe(true);
    expect(buttonsOf(demo).map((b) => [b.text, b.callback_data])).toEqual([["‹ Edellinen", "kd:2"], ["Kaikki", "kd:0"], ["Seuraava ›", "kd:1"]]);
    expect((await h.press(1, "kd:2")).some((c) => c.method === "editMessageMedia")).toBe(true);

    // Delete account
    await h.press(A, "m:ad");
    await h.press(A, "m:ad1");
    expect(textOf(await h.press(A, "m:ad2"))).toContain("Kaikki tietosi on nyt poistettu");
    expect(h.services.accounts.get(uid)).toBeNull();
    expect(h.services.groups.memberStatuses(G.id)).toEqual([]);
  });

  test("/tuo takes a zip of the files, and imports what was sent before it", async () => {
    const h = harness();
    const C = 3004;
    const old = legacyHash(C);
    const drinks = (at: string) => toCsv(["userid", "alcohol", "created"], [{ userid: old, alcohol: 12241, created: new Date(at) }]);
    const user = toCsv(["userid", "nick", "weight", "gender", "height"], [{ userid: old, nick: "x", weight: 70, gender: "mies", height: 170 }]);
    files.set("loose-c", drinks("2023-02-01T20:00:00Z"));
    files.set("zip-c", await new Bun.Archive({ "drinks.csv": drinks("2023-01-01T20:00:00Z"), "user.csv": user }, { format: "zip" }).bytes());

    await h.send(C, "/tuo");
    await h.press(C, "m:i:y");
    expect(textOf(await h.sendDocument(C, "loose-c"))).toContain("tarvitsen ensin user.csv");
    const reply = textOf(await h.sendDocument(C, "zip-c"));
    expect(reply).toContain("Tunnus luotu");
    expect(reply.match(/1 juomaa lisätty/g)).toHaveLength(2);
  });

  test("importing the original bot's /data files, drinks.csv first", async () => {
    const h = harness();
    const B = 3003;
    const old = legacyHash(B);
    files.set("drinks-b", toCsv(["id", "userid", "alcohol", "description", "created"], [
      { id: 1, userid: old, alcohol: 12241, description: "🍺 33cl 4.7%", created: new Date(h.clock.now - 3600_000) },
      { id: 2, userid: old, alcohol: 12241, description: "🍺 33cl 4.7%", created: new Date("2023-01-01T20:00:00Z") },
    ]));
    files.set("user-b", toCsv(["userid", "nick", "weight", "gender", "height", "read_terms", "read_announcements", "created"], [
      { userid: old, nick: "vanha", weight: 70, gender: "nainen", height: 165, read_terms: true, read_announcements: 3, created: new Date("2019-02-02T00:00:00Z") },
    ]));
    files.set("groups-b", toCsv(["userid", "groupid"], [{ userid: old, groupid: legacyHash(-100555) }]));
    files.set("user-other", toCsv(["userid", "nick", "weight", "gender", "height"], [
      { userid: legacyHash(1), nick: "x", weight: 70, gender: "mies", height: 170 },
    ]));

    expect(textOf(await h.sendDocument(B, "user-b"))).toContain("/tuo");
    expect(textOf(await h.send(B, "/tuo"))).toContain("Käyttöehdot");
    expect(textOf(await h.press(B, "m:i:y"))).toContain("Lähetä nyt tiedostot");

    expect(textOf(await h.sendDocument(B, "user-other"))).toContain("ei ole sinun");
    expect(textOf(await h.sendDocument(B, "drinks-b"))).toContain("tarvitsen ensin user.csv");
    const afterUser = textOf(await h.sendDocument(B, "user-b"));
    expect(afterUser).toContain("Tunnus luotu");
    expect(afterUser).toContain("2 juomaa lisätty");
    expect(textOf(await h.sendDocument(B, "groups-b"))).toContain("1 ryhmäjäsenyyttä");

    const uid = h.account(B);
    expect(h.services.accounts.get(uid)).toMatchObject({ weight: 70, gender: "nainen", name: "user3003" });

    // The old group starts using the new bot: the imported member shows up without /moro,
    // once Telegram confirms they are in the chat
    h.chatMembers.add(`-100555:${B}`);
    const listing = await h.send(9, "/promillet", { id: -100555, title: "Vanha ryhmä" });
    expect(textOf(listing)).toContain("Toin 1 vanhan");
    expect(textOf(listing)).toContain("user3003...");
  });

  test("an imported group membership is adopted only for people Telegram says are in the chat", async () => {
    const h = harness();
    const G = { id: -100777, title: "Yksityinen" };
    // Anyone can write a chat's hash into groups.csv: the file proves only who uploaded it
    const importGroups = async (id: number) => {
      const old = legacyHash(id);
      files.set(`user-${id}`, toCsv(["userid", "nick", "weight", "gender", "height"], [{ userid: old, nick: "x", weight: 70, gender: "mies", height: 170 }]));
      files.set(`groups-${id}`, toCsv(["userid", "groupid"], [{ userid: old, groupid: legacyHash(G.id) }]));
      await h.send(id, "/tuo");
      await h.press(id, "m:i:y");
      expect(textOf(await h.sendDocument(id, `user-${id}`))).toContain("Tunnus luotu");
      expect(textOf(await h.sendDocument(id, `groups-${id}`))).toContain("1 ryhmäjäsenyyttä");
    };
    const OUTSIDER = 4001, MEMBER = 4002, SPEAKER = 4003;
    for (const id of [OUTSIDER, MEMBER, SPEAKER]) await importGroups(id);
    h.chatMembers.add(`${G.id}:${MEMBER}`);
    const isMember = (id: number) => h.services.groups.isMember(h.account(id), G.id);

    // Telegram can't be asked: nobody is adopted or forgotten yet
    h.setTelegramDown(true);
    expect(textOf(await h.send(9, "/promillet", G))).not.toContain("Toin");
    expect(h.services.groups.legacyMembers(G.id)).toHaveLength(3);

    // Writing in the chat proves you're in it; the others are asked from Telegram
    h.setTelegramDown(false);
    const listing = await h.send(SPEAKER, "/promillet", G);
    expect(textOf(listing)).toContain("Toin 2 vanhan");
    expect(listing.filter((c) => c.method === "getChatMember").map((c) => c.payload.user_id).sort()).toEqual([OUTSIDER, MEMBER]);
    expect([isMember(OUTSIDER), isMember(MEMBER), isMember(SPEAKER)]).toEqual([false, true, true]);
    expect(h.services.groups.legacyMembers(G.id)).toEqual([]); // the outsider's row is forgotten
    expect(textOf(await h.send(9, "/promillet", G))).not.toContain("Toin");
  });

  test("a renamed Telegram group gets its new name without /moro", async () => {
    const h = harness();
    const G = { id: -100889, title: "Porukka" };
    await registerUser(h, 5101);
    await h.send(5101, "/moro", G);
    const stored = () => h.services.deps.db.query("SELECT name_enc FROM groups").all() as { name_enc: string | null }[];
    const name = () => h.services.groups.listFor(h.account(5101))[0]!.name;

    // Telegram tells of the new title, whoever changed it; nothing is said in the chat
    expect(await h.renameChat(777, { ...G, title: "Uusi porukka" })).toEqual([]);
    expect(name()).toBe("Uusi porukka");

    // The message was missed: any command brings the title along, also from someone without an account
    await h.send(778, "/promillet", { ...G, title: "Kolmas nimi" });
    expect(name()).toBe("Kolmas nimi");
    h.services.deps.db.query("UPDATE groups SET name_enc = NULL").run();
    await h.send(5101, "/promillet", { ...G, title: "Kolmas nimi" });
    expect(name()).toBe("Kolmas nimi");

    // The same title isn't written again, and a chat nobody has joined doesn't become a group
    const before = stored();
    await h.send(5101, "/promillet", { ...G, title: "Kolmas nimi" });
    await h.renameChat(5101, { id: -100890, title: "Muu" });
    await h.send(5101, "/promillet", { id: -100890, title: "Muu" });
    expect(stored()).toEqual(before);

    // A suspended account's rename counts too: the title is the group's
    h.services.restrictions.set(h.account(5101), "all", null);
    await h.renameChat(5101, { ...G, title: "Neljäs" });
    expect(name()).toBe("Neljäs");
  });

  test("leaving or being removed from the Telegram group takes you off its listings", async () => {
    const h = harness();
    const G = { id: -100888, title: "Porukka" };
    const [A, B] = [5001, 5002];
    for (const id of [A, B]) {
      await registerUser(h, id);
      await h.send(id, "/moro", G);
    }
    const isMember = (id: number) => h.services.groups.isMember(h.account(id), G.id);
    expect([isMember(A), isMember(B)]).toEqual([true, true]);

    // "A left the group": quietly, nothing is said in the chat
    expect(await h.leaveChat(A, G)).toEqual([]);
    expect([isMember(A), isMember(B)]).toEqual([false, true]);

    // chat_member updates (the bot is an admin): a promotion keeps you, a ban removes you
    await h.memberChange(B, G, "member", "administrator");
    expect(isMember(B)).toBe(true);
    await h.memberChange(B, G, "administrator", "kicked");
    expect(isMember(B)).toBe(false);

    // Someone without an account, and the bot itself, leaving changes nothing
    await h.send(A, "/moro", G);
    await h.leaveChat(777, G);
    await h.memberChange(42, G, "member", "left");
    expect(isMember(A)).toBe(true);
  });

  test("/moro without an account offers registration, which then joins the chat", async () => {
    const h = harness();
    const G = { id: -555, title: "Kilta <3" };
    const OTHER = { id: -556, title: "Lähdetty" };
    const asked = await h.send(3001, "/moro", G);
    expect(textOf(asked)).toContain("Kilta &lt;3");
    expect(asked.at(-1)!.payload.reply_markup.inline_keyboard[0][0].url).toBe("https://t.me/kili_test_bot?start=tunnus");
    await h.send(3001, "/moro", OTHER); // and then left that one before registering
    h.chatMembers.add("-555:3001");

    await h.send(3001, "/start tunnus");
    await h.send(3001, "80");
    await h.send(3001, "180");
    await h.press(3001, "m:r:g:m");
    const done = textOf(await h.press(3001, "m:r:t:y"));
    expect(done).toContain("Lisäsin sinut ryhmään Kilta &lt;3.");
    expect(done).not.toContain("Lähdetty");
    // In the chat they're still in, and not in the one they left.
    expect(h.services.groups.listFor(h.account(3001)).map((g) => g.name)).toEqual(["Kilta <3"]);
  });

  test("an account made through the site's link to the bot is counted for where the person came from", async () => {
    const h = harness();
    const finish = async (id: number) => {
      await h.send(id, "80");
      await h.send(id, "180");
      await h.press(id, "m:r:g:m");
      await h.press(id, "m:r:t:y");
    };
    expect(textOf(await h.send(3101, "/start tunnus_alkometriikka"))).toContain("Aloita syöttämällä painosi");
    await h.press(3101, "m:r:l:sv"); // picking the language starts over, and keeps it
    await finish(3101);
    const counted = { source: "alkometriikka", visits: { last30: 0, total: 0 }, accounts: { last30: 1, total: 1 }, local: { last30: 0, total: 0 }, methods: [{ method: "bot", last30: 1, total: 1 }] };
    expect(h.services.stats.signupSources()).toEqual([counted]);

    // With an account already it is only the menu; an unknown source and a plain link count nothing.
    expect(textOf(await h.send(3101, "/start tunnus_alkometriikka"))).not.toContain("Aloita syöttämällä painosi");
    await h.press(3101, "m:r");
    await finish(3101);
    await h.send(3102, "/start tunnus_muualta");
    await h.send(3102, "/start tunnus");
    await finish(3102);
    expect(h.services.accounts.byIdentity(h.services.identities.key({ platform: "telegram", platformUserId: 3102 }))).not.toBeNull();
    expect(h.services.stats.signupSources()).toEqual([counted]);
  });

  test("flooding is rate limited per user", async () => {
    const h = harness(new RateLimiter(5, 60_000));
    for (let i = 0; i < 5; i++) expect(textOf(await h.send(7, "/help"))).toContain("Bläkkiskili");
    expect(textOf(await h.send(7, "/help"))).toContain("Hidasta vähän");
    expect(await h.send(7, "/help")).toEqual([]); // silently dropped
    expect(textOf(await h.send(8, "/help"))).toContain("Bläkkiskili"); // other users unaffected
  });

  test("announcements: shown once in private to existing users, never in groups or to newcomers", async () => {
    const publishedAt = "2026-11-06T21:00:00Z"; // the clock starts at 20:00Z
    const h = harness(undefined, [{ publishedAt, text: "Uutta: <b>/kuvaaja</b> on täällä!" }]);
    const register = async (id: number) => {
      await h.press(id, "m:r");
      await h.send(id, "80");
      await h.send(id, "180");
      await h.press(id, "m:r:g:m");
      await h.press(id, "m:r:t:y");
    };
    await register(1); // registered before the announcement
    expect(textOf(await h.send(1, "/help"))).not.toContain("Tiedote"); // not published yet

    h.clock.now = Date.parse(publishedAt) + 60_000;
    expect(textOf(await h.send(1, "/promillet", { id: -5, title: "G" }))).not.toContain("Tiedote"); // not in groups
    const first = textOf(await h.send(1, "/help"));
    expect(first).toContain("📣 <b>Tiedote 6.11.2026</b>");
    expect(first).toContain("Uutta: <b>/kuvaaja</b> on täällä!");
    expect(textOf(await h.send(1, "/help"))).not.toContain("Tiedote"); // only once

    await register(2); // registered after it
    expect(textOf(await h.send(2, "/help"))).not.toContain("Tiedote");
  });

  test("Alko product search: typed search in the menu, inline mode, and the inline-feedback guard", async () => {
    const products = new Products();
    products.load(catalogJson());
    const h = harness(undefined, [], products);
    const A = 4004;

    // Unregistered: inline search points to registration
    const anon = (await h.inlineQuery(A, "karhu")).find((c) => c.method === "answerInlineQuery")!;
    expect(anon.payload.results).toEqual([]);
    expect(anon.payload.button).toEqual({ text: "Luo ensin tunnus", start_parameter: "tunnus" });
    expect(textOf(await h.send(A, "/start tunnus"))).toContain("Aloita syöttämällä painosi");
    await h.send(A, "80");
    await h.send(A, "180");
    await h.press(A, "m:r:g:m");
    await h.press(A, "m:r:t:y");
    const uid = h.account(A);

    // Juo menu has the search button (typed search, since inline mode is off for this bot)
    const juo = await h.press(A, "m:j");
    expect(buttonsOf(juo).find((b) => b.text === "🔎 Hae Alkosta")?.callback_data).toBe("m:jh");

    await h.press(A, "m:jh");
    const results = await h.send(A, "karhu");
    const resultButtons = buttonsOf(results).map((b) => b.text);
    expect(resultButtons).toContain("🍺 Karhu 5,3 · 33 cl"); // package words dropped
    expect(textOf(await h.send(A, "xyzzy"))).toContain("Ei osumia"); // still in the search flow

    // Product view: amounts only, plus a custom amount
    await h.send(A, "karjala");
    const karjala = await h.press(A, "m:p:700004");
    expect(buttonsOf(karjala).map((b) => b.text)).toEqual(["50 cl · 2.6 annosta · 350 kcal", "✏️ Muu määrä", "🔎 Hae lisää", "« Takaisin"]);
    const karjalaSaved = textOf(await h.press(A, "m:ps:700004:c50"));
    expect(karjalaSaved).toContain("Juoma tallennettu: 🍺 Karjala (50 cl)\nTämän illan juomissa on noin <b>350</b> kcal.");
    expect(h.services.drinks.last(uid)).toMatchObject({ description: "🍺 Karjala (50 cl)", productId: "700004", kcal: 350 });

    // Wine: choose a glass, buttons show standard drinks
    const wine = await h.press(A, "m:p:700010");
    // Maker, country, ABV; energy, the 75 cl bottle's price and the price of one standard drink
    expect(textOf(wine)).toContain("Château Testi · Ranska · 13 %\n80 kcal / 100 ml · Alkossa 14,90 € / 75 cl · 2,32 € / annos");
    expect(textOf(wine)).not.toContain("Alkometriikassa"); // no Alkometriikka URL configured in this test
    expect(textOf(wine)).toContain('<a href="https://www.alko.fi/tuotteet/700010/">Alkon sivulla</a>'); // plain link, no tracking
    expect(buttonsOf(wine).map((b) => b.text)).toEqual(expect.arrayContaining(["37.5 cl · 3.2 annosta · 300 kcal", "75 cl · 6.4 annosta · 600 kcal"]));
    const glass = buttonsOf(wine).find((b) => b.text.startsWith("16 cl"))!;
    expect(glass.text).toBe("16 cl · 1.4 annosta · 128 kcal");
    // The evening's energy adds up across drinks (350 + 128, rounded to 10)
    expect(textOf(await h.press(A, glass.callback_data))).toContain("Château Testi 2022 (16 cl)\nTämän illan juomissa on noin <b>480</b> kcal.");
    expect(h.services.drinks.last(uid)).toMatchObject({ productId: "700010", kcal: 128 });
    // A product without energy data shows no kcal
    expect(buttonsOf(await h.press(A, "m:p:700013")).map((b) => b.text)[0]).toBe("12 cl · 1.3 annosta");

    // Quick-repeat buttons keep the product id
    const quick = buttonsOf(await h.press(A, "m:j")).find((b) => b.text.includes("Château"))!;
    await h.press(A, quick.callback_data);
    expect(h.services.drinks.last(uid)).toMatchObject({ productId: "700010", kcal: 128 });

    // Inline mode: results per serving, only in the private chat with the bot
    const answer = (await h.inlineQuery(A, "jallu")).find((c) => c.method === "answerInlineQuery")!;
    // One result per product (all four Jaloviina *** packages are one drink), no per-serving results
    expect(answer.payload.results.map((r: { id: string }) => r.id)).toEqual(["700022", "700025"]);
    expect(answer.payload.results[0]).toMatchObject({
      title: "🥃 Jaloviina ***",
      description: "38 % · 2 cl, 4 cl, 6 cl",
      thumbnail_url: "https://images.alko.fi/images/cs_srgb,f_auto,t_products/cdn/700022/kuva.jpg",
      thumbnail_width: 160,
      thumbnail_height: 192,
    });
    expect(answer.payload.is_personal).toBe(true);
    const inGroup = (await h.inlineQuery(A, "jallu", "supergroup")).find((c) => c.method === "answerInlineQuery")!;
    expect(inGroup.payload.results).toEqual([]);
    expect(inGroup.payload.button.start_parameter).toBe("juo");
    // Empty query: your recent products
    const recentAnswer = (await h.inlineQuery(A, "")).find((c) => c.method === "answerInlineQuery")!;
    expect(recentAnswer.payload.results[0].id).toBe("700010");

    // A pikakutsu card shared from the Mini App also arrives as a chosen result: the bot says nothing.
    expect(await h.chooseInline(A, "share-0123456789abcdef")).toEqual([]);

    // Picking a product opens it in the private chat to choose the serving; nothing is logged yet
    h.clock.now += 60_000;
    const opened = await h.chooseInline(A, "700022");
    expect(buttonsOf(opened).map((b) => b.callback_data)).toContain("m:ps:700022:4");
    expect(h.services.drinks.last(uid)).toMatchObject({ productId: "700010" });
    const picked = await h.press(A, "m:ps:700022:4");
    expect(textOf(picked)).toContain("Juoma tallennettu: 🥃 Jaloviina *** (4 cl)");
    expect(h.services.drinks.last(uid)).toMatchObject({ productId: "700022", alcoholMg: Math.round(0.38 * 789.24 * 0.04 * 1000) });
    expect(await h.sendViaBot(A, "🥃 Jaloviina *** (4 cl)")).toEqual([]);
    await Bun.sleep(40);
    expect(textOf(h.calls.slice(-1))).not.toContain("inline-palaute");

    // If BotFather inline feedback is off, no chosen_inline_result comes: tell the user once
    h.clock.now += 60_000; // well past the pick above
    await h.sendViaBot(A, "🍺 Karjala (50 cl)");
    for (let i = 0; i < 100 && !textOf(h.calls.slice(-1)).includes("inline-palaute"); i++) await Bun.sleep(20);
    expect(textOf(h.calls.slice(-1))).toContain("inline-palaute on pois päältä");
  });

  test("typing a drink name in the private chat searches the catalogue", async () => {
    const products = new Products();
    products.load(catalogJson());
    const h = harness(undefined, [], products);
    const A = 5005;
    expect(textOf(await h.send(A, "karhu"))).toContain("Mitä?"); // no account yet
    await h.press(A, "m:r");
    await h.send(A, "80");
    await h.send(A, "180");
    await h.press(A, "m:r:g:m");
    await h.press(A, "m:r:t:y");

    const plain = await h.send(A, "karhu");
    expect(textOf(plain)).toContain("Osumat haulle <b>karhu</b>");
    expect(buttonsOf(plain).some((b) => b.callback_data.startsWith("m:p:"))).toBe(true);
    // The next message refines the search
    expect(textOf(await h.send(A, "karjala"))).toContain("Osumat haulle <b>karjala</b>");
    // "@bot query" sent as a message (instead of picking an inline result) works too
    await h.press(A, "m:s");
    expect(textOf(await h.send(A, "@kili_test_bot jallu"))).toContain("Osumat haulle <b>jallu</b>");
    await h.press(A, "m:s");
    expect(textOf(await h.send(A, "moi mitä kuuluu"))).toContain("Mitä?"); // no matches → not understood
  });

  test("custom amounts: Muu määrä in the menu, amount in a typed search, amount in an inline query", async () => {
    const products = new Products();
    products.load(catalogJson());
    const h = harness(undefined, [], products);
    const A = 6006;
    await h.press(A, "m:r");
    await h.send(A, "80");
    await h.send(A, "180");
    await h.press(A, "m:r:g:m");
    await h.press(A, "m:r:t:y");
    const uid = h.account(A);
    const mg = (abv: number, litres: number) => Math.round((abv / 100) * 789.24 * litres * 1000);

    // ✏️ Muu määrä
    const prompt = await h.press(A, "m:pc:700022");
    expect(textOf(prompt)).toContain("Kirjoita juomasi määrä");
    expect(textOf(await h.send(A, "paljon"))).toContain("En ymmärtänyt määrää");
    expect(textOf(await h.send(A, "1 l"))).toContain("liian suuri");
    expect(textOf(await h.send(A, "3"))).toContain("Juoma tallennettu: 🥃 Jaloviina *** (3 cl)");
    expect(h.services.drinks.last(uid)).toMatchObject({ alcoholMg: mg(38, 0.03), productId: "700022" });
    expect(textOf(await h.send(A, "3"))).toContain("Mitä?"); // the flow ended

    // Amount in a typed search: one tap logs exactly that
    h.clock.now += 60_000;
    await h.press(A, "m:jh");
    const results = await h.send(A, "jallu 2,5 cl");
    expect(textOf(results)).toContain("Osumat haulle <b>jallu (2.5 cl)</b>");
    const hit = buttonsOf(results).find((b) => b.text === "🥃 Jaloviina *** · 2.5 cl")!;
    expect(textOf(await h.press(A, hit.callback_data))).toContain("(2.5 cl)");
    expect(h.services.drinks.last(uid)!.alcoholMg).toBe(mg(38, 0.025));
    expect(textOf(await h.send(A, "jallu 2 l"))).toContain("liian suuri");

    // Amount in an inline query
    h.clock.now += 60_000;
    const answer = (await h.inlineQuery(A, "karhu 4,6 40cl")).find((c) => c.method === "answerInlineQuery")!;
    expect(answer.payload.results[0]).toMatchObject({
      id: "700002:x40",
      title: "🍺 Karhu 4,6",
      description: "40 cl · 4.6 % · 1.2 annosta\n160 kcal · Alkossa 2,78 €",
    });
    expect(textOf(await h.chooseInline(A, "700002:x40"))).toContain("🍺 Karhu 4,6 (40 cl)");
    expect(h.services.drinks.last(uid)).toMatchObject({ alcoholMg: mg(4.6, 0.4), kcal: 160 });
  });

  test("account linking: hidden by default; /yhdista links an account made on another platform", async () => {
    const off = harness();
    await off.press(1, "m:r");
    await off.send(1, "80");
    await off.send(1, "180");
    await off.press(1, "m:r:g:m");
    await off.press(1, "m:r:t:y");
    expect(buttonsOf(await off.press(1, "m:a")).map((b) => b.callback_data)).not.toContain("m:al");
    expect(textOf(await off.send(1, "/yhdista ABCD-EFGH"))).toContain("Mitä?");
    expect(textOf(await off.send(1, "/komennot"))).not.toContain("/yhdista");

    const h = harness(undefined, [], undefined, { accountLinking: true });
    const A = 7007;
    // Someone registered on Discord (no bot yet: straight through the services) and made a code
    const discordAccount = h.services.accounts.register(
      { platform: "discord", platformUserId: "1234567890123456789" },
      { name: "kili_fani", weight: 70, height: 170, gender: "nainen" },
    ).profile;
    h.services.drinks.add(discordAccount.id, 12000, "olut discordissa");
    expect(textOf(await h.send(A, "/yhdista"))).toContain("/yhdista KOODI");
    expect(textOf(await h.send(A, "/yhdista WRONG123"))).toContain("väärä tai vanhentunut");
    const { code } = h.services.identities.createLinkCode(discordAccount.id);

    expect(textOf(await h.send(A, `/yhdista ${code.slice(0, 4)}-${code.slice(4)}`))).toContain("Yhdistetty! Voit nyt käyttää tunnustasi kili_fani");
    expect(h.account(A)).toBe(discordAccount.id);
    // Same account from Telegram: the Discord drink is there, and Telegram drinks go to it
    expect(textOf(await h.send(A, "/promillet"))).toContain("olut discordissa");
    await h.press(A, "m:d:b50");
    expect(h.services.drinks.since(discordAccount.id, 0)).toHaveLength(2);

    // Settings → Yhdistetyt palvelut: lists both, offers to unlink only the other platform
    expect(buttonsOf(await h.press(A, "m:a")).map((b) => b.callback_data)).toContain("m:al");
    const links = await h.press(A, "m:al");
    expect(textOf(links)).toContain("- Discord\n- Telegram (tämä)");
    expect(buttonsOf(links).map((b) => b.callback_data)).toEqual(["m:alc", "m:alu:discord", "m:a"]);
    expect(textOf(await h.press(A, "m:alc"))).toMatch(/<code>\/yhdista [A-Z2-9]{4}-[A-Z2-9]{4}<\/code>/);
    // This login can't be unlinked from here, even with crafted callback data
    await h.press(A, "m:aluy:telegram");
    expect(h.services.identities.list(discordAccount.id)).toHaveLength(2);
    expect(textOf(await h.press(A, "m:alu:discord"))).toContain("Irrotetaanko Discord");
    expect(textOf(await h.press(A, "m:aluy:discord"))).toContain("Discord irrotettu.");
    expect(h.services.identities.list(discordAccount.id).map((i) => i.platform)).toEqual(["telegram"]);

    // A Telegram user with an account of their own can't join another account
    const B = 8008;
    await h.press(B, "m:r");
    await h.send(B, "80");
    await h.send(B, "180");
    await h.press(B, "m:r:g:m");
    await h.press(B, "m:r:t:y");
    const other = h.services.identities.createLinkCode(discordAccount.id).code;
    expect(textOf(await h.send(B, `/yhdista ${other}`))).toContain("on jo oma tunnus");
  });
});

// ---------- Barcodes ----------

const BEER_EAN = "4006381333931"; // Karjala, in the catalogue's EAN column
const WORKER_EAN = "96385074"; // not in the catalogue: the API Worker knows it (Karjala again)
const ALCOHOL_FREE_EAN = "4006381334013"; // Karhu 0,0 (700040), which the bot can't log
const UNKNOWN_EAN = "4006381333948"; // Alko doesn't know it

/** A tiny stand-in for the API Worker's GET /gtin/{ean}. */
function fakeWorker() {
  const requests: { path: string; headers: Headers }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ path: url.pathname, headers: new Headers(init?.headers) });
    const ean = url.pathname.split("/").pop()!;
    if (ean === ALCOHOL_FREE_EAN) return new Response(JSON.stringify({ id: "700040" }));
    if (ean === WORKER_EAN) return new Response(JSON.stringify({ id: "700004" }));
    if (ean === "4006381333955") return new Response("{}", { status: 429 });
    if (ean === "4006381333962") return new Response("{}", { status: 502 });
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }) as typeof fetch;
  return { fetchFn, requests };
}

function barcodeHarness(photos: Record<string, string | null> = {}) {
  const products = new Products();
  products.load(catalogJson());
  const worker = fakeWorker();
  const service = new Barcodes({ url: "https://api.test", fetch: worker.fetchFn });
  const io: BarcodeIO = {
    download: async (_ctx, fileId) => new TextEncoder().encode(fileId),
    decode: async (bytes) => photos[new TextDecoder().decode(bytes)] ?? null,
  };
  return { h: harness(undefined, [], products, {}, { service, io }), worker };
}

/** Every page of the privacy text (one with the website on: the summary), following the » buttons. */
async function privacyPages(h: ReturnType<typeof harness>, id: number) {
  const pages: string[] = [];
  let calls = await h.press(id, "m:hp");
  for (;;) {
    pages.push(textOf(calls));
    const next = buttonsOf(calls).find((b) => b.text === "Seuraava »");
    if (!next || pages.length > 10) return pages;
    calls = await h.press(id, next.callback_data);
  }
}

async function registerUser(h: ReturnType<typeof harness>, id: number) {
  await h.press(id, "m:r");
  await h.send(id, "80");
  await h.send(id, "180");
  await h.press(id, "m:r:g:m");
  await h.press(id, "m:r:t:y");
}

describe("barcodes", () => {
  test("a barcode in the catalogue opens its product without asking the Worker", async () => {
    const { h, worker } = barcodeHarness();
    await registerUser(h, 6001);
    const hit = await h.send(6001, BEER_EAN);
    expect(textOf(hit)).toContain("kuuluu tälle tuotteelle");
    expect(textOf(hit)).toContain("Karjala");
    expect(buttonsOf(hit).some((b) => b.callback_data.startsWith("m:ps:700004"))).toBe(true);
    expect(worker.requests).toEqual([]);
  });

  test("crafted add-product buttons can't give a code Alko knows a product of its own", async () => {
    const { h } = barcodeHarness();
    await registerUser(h, 6003);
    for (const data of [`m:bn:${WORKER_EAN}`, `m:bk:${WORKER_EAN}:olut`]) {
      const shown = textOf(await h.press(6003, data));
      expect(shown).toContain("Karjala"); // Alko's product instead of the add flow
      expect(shown).not.toContain("Mikä juoma");
    }
    expect(h.services.pending.get(h.crypto.identityKey("telegram", 6003))).toBeNull();
    expect(textOf(await h.press(6003, "m:bn:4006381333962"))).toContain("ei onnistunut"); // Worker down: not now
  });

  test("someone at the product limit is told so, and the admins hear about it once", async () => {
    const { h } = barcodeHarness();
    const U = 6004;
    await registerUser(h, U);
    for (let i = 0; i < PRODUCTS_PER_ACCOUNT; i++) {
      const body = `400638${String(2_000_000 + i).slice(1)}`;
      const sum = [...body].reduce((s, d, k) => s + Number(d) * (k % 2 ? 3 : 1), 0);
      expect(h.services.customProducts.save({ ean: body + ((10 - (sum % 10)) % 10), kind: "olut", name: `Olut ${i}`, sizeL: 0.33, abv: 4.7, kcal100: null }, h.account(U), false).ok).toBe(true);
    }
    const tryToAdd = async () => {
      await h.press(U, `m:bk:${UNKNOWN_EAN}:olut`);
      await h.send(U, "Liikaa olutta");
      await h.send(U, "0,5l 4.7%");
      return h.press(U, "m:bs");
    };
    const first = await tryToAdd();
    expect(textOf(first.filter((c) => c.payload.chat_id === U || c.method === "editMessageText"))).toContain(`Olet lisännyt jo ${PRODUCTS_PER_ACCOUNT} tuotetta`);
    const toAdmin = first.filter((c) => c.method === "sendMessage" && c.payload.chat_id === 1);
    expect(toAdmin).toHaveLength(1);
    expect(toAdmin[0]!.payload.text).toContain("<b>user6004</b> yritti lisätä viivakoodituotteen");
    expect(toAdmin[0]!.payload.text).toContain("https://kili.test/admin");
    // Trying again the same day doesn't message the admins again
    expect((await tryToAdd()).filter((c) => c.method === "sendMessage" && c.payload.chat_id === 1)).toEqual([]);
    expect(h.services.customProducts.get(UNKNOWN_EAN)).toBeNull();
  });

  test("other barcodes are asked from the Worker, which gets only the number", async () => {
    const { h, worker } = barcodeHarness();
    await registerUser(h, 6002);
    const hit = await h.send(6002, WORKER_EAN);
    expect(textOf(hit)).toContain("Karjala");
    expect(worker.requests.map((r) => r.path)).toEqual([`/gtin/${WORKER_EAN}`]);
    expect(worker.requests[0]!.headers.get("authorization")).toBeNull();
    expect(worker.requests[0]!.headers.get("x-voter")).toBeNull();
    // answered from memory the second time
    await h.send(6002, WORKER_EAN);
    expect(worker.requests.length).toBe(1);
  });

  test("an alcohol-free product is named, not reported as missing", async () => {
    const { h } = barcodeHarness();
    await registerUser(h, 6006);
    expect(textOf(await h.send(6006, ALCOHOL_FREE_EAN))).toContain("alkoholiton");
    expect(textOf(await h.send(6006, ALCOHOL_FREE_EAN))).toContain("Karhu 0,0");
  });

  test("unknown barcodes, Worker errors and bad numbers get their own messages", async () => {
    const { h } = barcodeHarness();
    await registerUser(h, 6003);
    expect(textOf(await h.send(6003, UNKNOWN_EAN))).toContain("Alko ei tunne viivakoodia");
    expect(textOf(await h.send(6003, "4006381333955"))).toContain("haettu juuri paljon");
    expect(textOf(await h.send(6003, "4006381333962"))).toContain("haku ei onnistunut");
    expect(textOf(await h.send(6003, "12345"))).toContain("Mitä?");
  });

  test("a photo of a barcode is read and looked up (UPC-A is normalised to 13 digits)", async () => {
    const { h } = barcodeHarness({ photoA: BEER_EAN, photoB: "036000291452", blank: null });
    await registerUser(h, 6004);
    expect(textOf(await h.sendPhoto(6004, "blank"))).toContain("En löytänyt kuvasta viivakoodia");
    expect(textOf(await h.sendPhoto(6004, "photoA"))).toContain("Karjala");
    expect(textOf(await h.sendPhoto(6004, "photoB"))).toContain("Alko ei tunne viivakoodia");
  });

  test("a barcode Alko doesn't know can be given a product, which then opens for everyone", async () => {
    const { h, worker } = barcodeHarness();
    await registerUser(h, 6101);
    await registerUser(h, 6102);

    const unknown = await h.send(6101, UNKNOWN_EAN);
    expect(buttonsOf(unknown).map((b) => b.callback_data)).toContain(`m:bn:${UNKNOWN_EAN}`);
    expect(textOf(await h.press(6101, `m:bn:${UNKNOWN_EAN}`))).toContain("Mikä juoma");
    expect(textOf(await h.press(6101, `m:bk:${UNKNOWN_EAN}:olut`))).toContain("tuotteen nimi");
    expect(textOf(await h.send(6101, "   "))).toContain("1–60 merkkiä");
    expect(textOf(await h.send(6101, "Kauppakalja <IVA> & co"))).toContain("koko ja alkoholiprosentti");
    expect(textOf(await h.send(6101, "33cl"))).toContain("En ymmärtänyt");
    expect(textOf(await h.send(6101, "33cl 0.5%"))).toContain("1–99 %");
    expect(textOf(await h.send(6101, "10l 5%"))).toContain("1 cl – 5 l");
    expect(textOf(await h.send(6101, "0,5l 4.7%"))).toContain("energiamäärä");
    expect(textOf(await h.send(6101, "paljon"))).toContain("0–999");
    const saved = await h.send(6101, "43 kcal");
    expect(textOf(saved)).toContain("avaa sen nyt kaikille");
    expect(textOf(saved)).toContain("Kauppakalja &lt;IVA&gt; &amp; co");
    expect(textOf(saved)).toContain("43 kcal / 100 ml");
    expect(h.services.pending.get(h.crypto.identityKey("telegram", 6101))).toBeNull();

    // Another user scans it: the product opens without asking the Worker, with no edit buttons.
    const before = worker.requests.length;
    const scan = await h.send(6102, UNKNOWN_EAN);
    expect(textOf(scan)).toContain("käyttäjien lisäämälle tuotteelle");
    expect(worker.requests.length).toBe(before);
    const id = `e${UNKNOWN_EAN}`;
    const serving = buttonsOf(scan).find((b) => b.callback_data.startsWith(`m:ps:${id}:`))!;
    expect(serving.text).toContain("50 cl");
    expect(buttonsOf(scan).some((b) => b.callback_data.startsWith("m:bn:"))).toBe(false);

    await h.press(6102, serving.callback_data);
    const drink = h.services.drinks.last(h.account(6102))!;
    expect(drink.description).toBe("🍺 Kauppakalja <IVA> & co (50 cl)");
    expect(drink.productId).toBeNull();
    expect(drink.kcal).toBe(215);

    // A custom amount works too.
    await h.press(6102, `m:pc:${id}`);
    await h.send(6102, "33 cl");
    expect(h.services.drinks.last(h.account(6102))!.description).toBe("🍺 Kauppakalja <IVA> & co (33 cl)");
  });

  test("only the one who added a product, or an admin, can change or delete it", async () => {
    const { h } = barcodeHarness();
    const ADMIN = 1;
    for (const id of [6201, 6202, ADMIN]) await registerUser(h, id);
    await h.press(6201, `m:bk:${UNKNOWN_EAN}:viini`);
    await h.send(6201, "Kotiviini");
    await h.send(6201, "75cl 12%");
    const saved = await h.press(6201, "m:bs");
    expect(textOf(saved)).toContain("Kotiviini");
    expect(buttonsOf(saved).map((b) => b.text)).toEqual(expect.arrayContaining(["12 cl · 0.9 annosta", "16 cl · 1.3 annosta", "75 cl · 5.9 annosta"]));
    expect(buttonsOf(saved).map((b) => b.callback_data)).toContain(`m:bn:${UNKNOWN_EAN}`);

    // Someone else can't, whether by button or by typing the steps.
    expect(textOf(await h.press(6202, `m:bn:${UNKNOWN_EAN}`))).toContain("Vain tuotteen lisääjä");
    expect(textOf(await h.press(6202, `m:bk:${UNKNOWN_EAN}:olut`))).toContain("Vain tuotteen lisääjä");
    expect(textOf(await h.press(6202, `m:bdy:${UNKNOWN_EAN}`))).toContain("Vain tuotteen lisääjä");
    expect(h.services.customProducts.get(UNKNOWN_EAN)?.name).toBe("Kotiviini");

    // The adder edits; skipping energy keeps the old value.
    await h.press(6201, `m:bn:${UNKNOWN_EAN}`);
    await h.press(6201, `m:bk:${UNKNOWN_EAN}:kuohu`);
    expect(textOf(await h.send(6201, "Kotikuohu"))).toContain("Nyt: <b>75 cl 12 %</b>");
    await h.send(6201, "75cl 11%");
    expect(textOf(await h.press(6201, "m:bs"))).toContain("Tuote päivitetty");
    const p = h.services.customProducts.get(UNKNOWN_EAN)!;
    expect([p.name, p.kind, p.abv, p.kcal100, p.addedBy]).toEqual(["Kotikuohu", "kuohu", 11, null, h.account(6201)]);

    // /data lists it; sending the file back to /tuo explains it needn't be imported.
    const files = h.services.accounts.exportCsv(h.account(6201), 6201)!;
    const csv = files.find((f) => f.filename === "barcodes.csv")!.csv;
    expect(csv).toContain(`${UNKNOWN_EAN},kuohu,Kotikuohu,75,11,,`);
    expect(await h.services.importer.import(csv, 6201, "x")).toEqual({ ok: false, reason: "barcodes" });
    expect(h.services.accounts.exportCsv(h.account(6202), 6202)!.some((f) => f.filename === "barcodes.csv")).toBe(false);

    // When the adder's account goes, the product stays; an admin can still delete it.
    h.services.accounts.delete(h.account(6201));
    expect(h.services.customProducts.get(UNKNOWN_EAN)?.addedBy).toBeNull();
    expect(textOf(await h.press(ADMIN, `m:bd:${UNKNOWN_EAN}`))).toContain("Poistetaanko");
    expect(textOf(await h.press(ADMIN, `m:bdy:${UNKNOWN_EAN}`))).toContain("Tuote poistettu");
    expect(h.services.customProducts.get(UNKNOWN_EAN)).toBeNull();
    expect(textOf(await h.send(6202, UNKNOWN_EAN))).toContain("Alko ei tunne viivakoodia");
  });

  test("others can report an error in a user-added product to the admins", async () => {
    const { h } = barcodeHarness();
    const ADMIN = 1;
    for (const id of [6401, 6402, ADMIN]) await registerUser(h, id);
    await h.press(6401, `m:bk:${UNKNOWN_EAN}:olut`);
    await h.send(6401, "Kauppakalja");
    await h.send(6401, "33cl 4.5%");
    const own = await h.press(6401, "m:bs");
    // The adder and admins can fix it themselves: no report button for them.
    expect(buttonsOf(own).some((b) => b.callback_data.startsWith("m:br:"))).toBe(false);
    expect(buttonsOf(await h.send(ADMIN, UNKNOWN_EAN)).some((b) => b.callback_data.startsWith("m:br:"))).toBe(false);

    const scan = await h.send(6402, UNKNOWN_EAN);
    expect(buttonsOf(scan).map((b) => b.callback_data)).toContain(`m:br:${UNKNOWN_EAN}`);
    expect(textOf(await h.press(6402, `m:br:${UNKNOWN_EAN}`))).toContain("Mikä tuotteessa <b>Kauppakalja</b>");
    expect(textOf(await h.send(6402, "x".repeat(301)))).toContain("enintään 300 merkkiä");
    const before = h.calls.length;
    const sent = await h.send(6402, "Prosentti on <5,5> eikä 4,5");
    expect(textOf(sent)).toContain("Ilmoitus lähetettiin ylläpitäjille");
    expect(h.services.pending.get(h.crypto.identityKey("telegram", 6402))).toBeNull();
    await Bun.sleep(0);
    const toAdmin = h.calls.slice(before).filter((c) => c.method === "sendMessage" && c.payload.chat_id === ADMIN);
    expect(toAdmin.length).toBe(1);
    // What they wrote is read on the admin page: it would stay in this chat.
    expect(toAdmin[0]!.payload.text).toContain("https://kili.test/admin");
    expect(toAdmin[0]!.payload.text).not.toContain("5,5");
    expect(toAdmin[0]!.payload.text).toContain(UNKNOWN_EAN);
    expect(toAdmin[0]!.payload.text).not.toContain("user6402");

    // Reporting again replaces the message without bothering the admins again.
    await h.press(6402, `m:br:${UNKNOWN_EAN}`);
    const again = h.calls.length;
    await h.send(6402, "Ja koko on 50 cl");
    await Bun.sleep(0);
    expect(h.calls.slice(again).some((c) => c.payload.chat_id === ADMIN)).toBe(false);
    expect(h.services.customProducts.reported()[0]!.reports.map((r) => r.message)).toEqual(["Ja koko on 50 cl"]);

    // /data lists it, and it goes with the account.
    const csv = h.services.accounts.exportCsv(h.account(6402), 6402)!.find((f) => f.filename === "product_reports.csv")!.csv;
    expect(csv).toContain(`${UNKNOWN_EAN},Ja koko on 50 cl,`);
    expect(await h.services.importer.import(csv, 6402, "x")).toEqual({ ok: false, reason: "reports" });
    h.services.accounts.delete(h.account(6402));
    expect(h.services.customProducts.reported()).toEqual([]);
  });

  test("without the website, which has the admin page, a report's message is in the notice", () => {
    const product = { ean: UNKNOWN_EAN, kind: "olut", name: "Kauppa & kalja", sizeL: 0.33, abv: 4.5, kcal100: null } as Parameters<typeof productReportNotice>[0];
    const notice = productReportNotice(product, "Prosentti on <5,5> eikä 4,5");
    expect(notice).toContain("Prosentti on &lt;5,5&gt; eikä 4,5");
    expect(notice).toContain("Kauppa &amp; kalja");
    expect(notice).not.toContain("/admin");
  });

  test("barcodes Alko knows can't be given a custom product", async () => {
    const { h } = barcodeHarness();
    await registerUser(h, 6301);
    expect(buttonsOf(await h.send(6301, BEER_EAN)).some((b) => b.callback_data.startsWith("m:bn:"))).toBe(false);
    expect(textOf(await h.press(6301, `m:bk:${BEER_EAN}:olut`))).toContain("löytyy Alkon valikoimasta");
    expect(h.services.pending.get(h.crypto.identityKey("telegram", 6301))).toBeNull();
    expect(buttonsOf(await h.send(6301, ALCOHOL_FREE_EAN)).some((b) => b.callback_data.startsWith("m:bn:"))).toBe(false);
  });

  test("barcodes only work with the catalogue or the Worker", async () => {
    const h = harness();
    await registerUser(h, 6005);
    expect(textOf(await h.send(6005, BEER_EAN))).toContain("Mitä?");
    expect(textOf(await h.sendPhoto(6005, "x"))).toContain("eivät ole käytössä");
  });
});

describe("/tiedot and /data", () => {
  const web = (origin: string) => ({ web: { enabled: origin !== "", origin, port: 0, distDir: "" } });

  test("with the website on, a link that opens its downloads, and no file in the chat", async () => {
    const h = harness(undefined, [], undefined, web("https://kili.test"));
    expect(textOf(await h.send(7101, "/tiedot"))).toContain("ei ole tallennettu"); // no account
    await registerUser(h, 7101);

    const ways = [
      [() => h.send(7101, "/tiedot"), "Täydellinen tietovienti"],
      [() => h.send(7101, "/data"), "CSV-tiedostot"],
      [() => h.press(7101, "m:ax"), "CSV-tiedostot"],
    ] as const;
    for (const [ask, where] of ways) {
      const calls = await ask();
      expect(textOf(calls)).toContain(where);
      expect(calls.some((c) => c.method === "sendDocument")).toBe(false);
      const [, token, to] = /href="https:\/\/kili\.test\/login#t=([\w-]+)&amp;to=(\w+)"/.exec(textOf(calls))!;
      expect(startPath(to!)).toBe("/settings#tietosi");
      expect(h.services.webSessions.loginLinkAccount(token!)).toBe(h.account(7101));
      const button = buttonsOf(calls).find((b) => b.web_app)!;
      expect(button.web_app).toEqual({ url: `https://kili.test/tg?tgWebAppStartParam=${to}` }); // no token in it
    }
  });

  test("the names the answers point to are the ones on the page", () => {
    const strip = (s: string) => [...s.matchAll(/<b>(.*?)<\/b>/g)].map((m) => m[1]);
    for (const l of ["fi", "en", "sv"] as const) {
      const t = AREAS.settings[l];
      expect(strip(STRINGS[l].commands.data_link_all).sort()).toEqual([t.export_all, t.download_short].sort());
      expect(strip(STRINGS[l].commands.data_link_csv)).toEqual([t.legacy, t.download]);
    }
  });

  test("on plain http (development) no button, which Telegram would refuse", async () => {
    const h = harness(undefined, [], undefined, web("http://localhost:8081"));
    await registerUser(h, 7102);
    const calls = await h.send(7102, "/tiedot");
    expect(textOf(calls)).toMatch(/<code>http:\/\/localhost:8081\/login#t=[\w-]+&amp;to=data<\/code>/);
    expect(buttonsOf(calls)).toEqual([]);
  });

  test("without the website, the files", async () => {
    const h = harness(undefined, [], undefined, web(""));
    await registerUser(h, 7103);
    for (const command of ["/data", "/tiedot"]) expect((await h.send(7103, command)).filter((c) => c.method === "sendDocument")).toHaveLength(1);
  });
});

describe("/web", () => {
  test("gives a login link that signs the account in, once", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "" } });
    expect(textOf(await h.send(7001, "/web"))).toContain("Luo tunnus"); // needs an account
    await registerUser(h, 7001);

    const reply = textOf(await h.send(7001, "/web"));
    const url = /href="(https:\/\/kili\.test\/login#t=[\w-]+)"/.exec(reply)?.[1];
    expect(url).toBeDefined();
    expect(reply).toContain("vanhenee 10 minuutissa");
    const token = url!.split("#t=")[1]!;
    const session = h.services.webSessions.redeemLoginLink(token);
    expect(session).not.toBeNull();
    expect(h.services.webSessions.authenticate(session!.session!.sessionToken)?.accountId).toBe(h.account(7001));
    expect(h.services.webSessions.redeemLoginLink(token)).toBeNull();
  });

  test("on plain http (development) the URL is shown as text, because Telegram drops localhost links", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: true, origin: "http://localhost:8081", port: 0, distDir: "" } });
    await registerUser(h, 7002);
    const reply = textOf(await h.send(7002, "/web"));
    expect(reply).toMatch(/<code>http:\/\/localhost:8081\/login#t=[\w-]+<\/code>/);
    expect(reply).not.toContain("<a ");
  });

  test("in a group, links to the group's page and tells how to sign in", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "" } });
    const G = { id: -100888, title: "Sauna & co" };
    expect(textOf(await h.send(7004, "/web", G))).toContain("/start"); // needs an account
    await registerUser(h, 7004);

    const groupId = h.services.deps.crypto.groupKey(G.id);
    const before = textOf(await h.send(7004, "/web", G));
    expect(before).toContain(`href="https://kili.test/groups/${groupId}"`);
    expect(before).toContain("Sauna &amp; co");
    expect(before).toContain("/moro"); // not a member yet
    expect(before).toContain("privaviestinä /web");
    expect(before).not.toContain("login#t="); // never a login link in a group

    await h.send(7004, "/moro", G);
    const after = textOf(await h.send(7004, "/web", G));
    expect(after).toContain(`/groups/${groupId}`);
    expect(after).not.toContain("/moro");
    expect(h.services.groups.get(groupId)).toBeDefined(); // the link leads to a group that exists
  });

  test("in a group, with a Main Mini App the link opens the group's page in it", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "" } });
    h.bot.botInfo = { ...h.bot.botInfo, has_main_web_app: true };
    const G = { id: -100889, title: "Mökki" };
    await registerUser(h, 7005);
    const groupId = h.services.deps.crypto.groupKey(G.id);
    const reply = textOf(await h.send(7005, "/web", G));
    expect(reply).toContain(`href="https://t.me/kili_test_bot?startapp=g_${groupId}"`);
    expect(reply).toContain("aukeaa Telegramissa");
    // The browser's way is still offered beside it.
    expect(reply).toContain(`href="https://kili.test/groups/${groupId}"`);
    expect(reply).toContain("privaviestinä /web");
  });

  test("/start in a group, as sent when the bot is added with ?startgroup, points to /moro", async () => {
    const h = harness();
    const reply = textOf(await h.send(7006, "/start@kili_test_bot true", { id: -100889, title: "Mökki" }));
    expect(reply).toContain("/moro");
    expect(reply).not.toContain("vain");
  });

  test("/start omits the Web button for a localhost origin Telegram rejects", async () => {
    const h = harness(undefined, [], undefined, {
      web: { enabled: true, origin: "http://localhost:8081", port: 0, distDir: "" },
    });
    await registerUser(h, 7005);
    expect(urlButtonsOf(await h.send(7005, "/start"))).toEqual([]);
  });

  test("the privacy text: a summary and a link with the website, the whole text in pages without it", async () => {
    const web = { enabled: true, origin: "https://kili.test", port: 0, distDir: "" };
    const on = harness(undefined, [], undefined, { web });
    const summary = await privacyPages(on, 7010);
    expect(summary).toHaveLength(1);
    expect(summary[0]).toEndWith("<b>Koko tietosuojaseloste</b>\nhttps://kili.test/privacy");
    expect(summary[0]).not.toContain("Verkkosivu"); // that is on the page
    const full = privacyHtml({ ...config, web });
    expect(full).toContain("Verkkosivu");
    expect(full).toContain("näyttölinkin");

    const off = harness(undefined, [], undefined, { web: { enabled: false, origin: "", port: 0, distDir: "" } });
    const pages = await privacyPages(off, 7011);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.length).toBeLessThanOrEqual(4000);
    expect(buttonsOf(await off.press(7011, "m:hp:1")).map((b) => b.callback_data)).toContain("m:hp:0"); // and back
    const all = pages.join("\n");
    expect(all).not.toContain("Verkkosivu");
    expect(all).not.toContain("näyttölinkin");
    expect(all).not.toContain("Koko tietosuojaseloste");
    expect(all).toContain("ryhmien nimet salattuna"); // stored whenever someone says /moro, website or not
    expect(all).toContain("Varmuuskopiot"); // the whole text
    expect(all).not.toContain("…"); // nothing clipped
  });

  test("does not exist while the website is off", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: false, origin: "", port: 0, distDir: "" } });
    expect(urlButtonsOf(await h.send(7003, "/start"))).toEqual([]);
    await registerUser(h, 7003);
    expect(textOf(await h.send(7003, "/web"))).not.toContain("login#t=");
    expect(textOf(await h.send(7003, "/komennot"))).not.toContain("/web");
    expect(textOf(await h.send(7003, "/komennot"))).not.toContain("/nimeton");
    expect(textOf(await h.send(7003, "/help"))).not.toContain("/nimeton");
    expect(textOf(await h.press(7003, "m:hfr"))).not.toContain("/nimeton");
    expect(textOf(await h.send(7003, "/help"))).not.toContain("{web}");

    // Nor is a group's chat id kept for its photo
    const G = { id: -100999, title: "Ilman sivua" };
    await h.send(7003, "/moro", G);
    await h.send(7003, "/promillet", G);
    expect(h.services.groups.telegramChatId(h.services.groups.listFor(h.account(7003))[0]!.id)).toBeNull();
  });
});

describe("favourites", () => {
  test("pin the latest drink, log it from the Juo menu, remove it", async () => {
    const h = harness();
    await registerUser(h, 6201);
    const uid = h.account(6201);

    expect(textOf(await h.send(6201, "/kalja033"))).toContain("kcal");
    expect(textOf(await h.press(6201, "m:jf"))).toContain("ei ole vielä suosikkeja");
    expect(textOf(await h.press(6201, "m:jfa"))).toContain("Lisätty suosikkeihin");
    expect(textOf(await h.press(6201, "m:jfa"))).toContain("on jo suosikeissa");
    const [fav] = h.services.favorites.list(uid);
    expect(fav!.kcal).toBeGreaterThan(0);

    // The favourite is a quick button in the Juo menu, and logging it keeps amount and energy
    const juo = await h.press(6201, "m:j");
    const quick = buttonsOf(juo).find((b) => b.callback_data === `m:jfl:${fav!.id}`);
    expect(quick).toBeDefined();
    expect(buttonsOf(juo).filter((b) => b.text === quick!.text)).toHaveLength(1); // not repeated as a recent
    await h.press(6201, quick!.callback_data);
    expect(h.services.drinks.since(uid, 0).map((d) => [d.alcoholMg, d.kcal])).toEqual([
      [fav!.alcoholMg, fav!.kcal],
      [fav!.alcoholMg, fav!.kcal],
    ]);

    // Another user can't use or remove it
    await registerUser(h, 6202);
    await h.press(6202, `m:jfl:${fav!.id}`);
    await h.press(6202, `m:jfr:${fav!.id}`);
    expect(h.services.drinks.since(h.account(6202), 0)).toHaveLength(0);
    expect(h.services.favorites.list(uid)).toHaveLength(1);

    // Choosing it in the list opens its page, where it can be logged or removed
    const page = await h.press(6201, `m:jfv:${fav!.id}`);
    expect(buttonsOf(page).map((b) => b.callback_data)).toEqual([`m:jfl:${fav!.id}`, `m:jfr:${fav!.id}`, "m:jf"]);
    expect(textOf(await h.press(6201, `m:jfr:${fav!.id}`))).toContain("Suosikki poistettu");
    expect(h.services.favorites.list(uid)).toEqual([]);
    expect(textOf(await h.press(6201, `m:jfl:${fav!.id}`))).toContain("Suosikkia ei löytynyt");
  });

  test("at most eight, and deleting the account removes them", async () => {
    const h = harness();
    await registerUser(h, 6203);
    const uid = h.account(6203);
    for (let i = 1; i <= 8; i++) h.services.favorites.add(uid, { description: `Juoma ${i}`, alcoholMg: i * 1000, productId: null, kcal: null });
    h.services.drinks.add(uid, 5000, "Yhdeksäs", {});
    expect(textOf(await h.press(6203, "m:jfa"))).toContain("enintään 8");
    h.services.accounts.delete(uid);
    expect(h.services.favorites.list(uid)).toEqual([]);
  });
});

describe("/mittaus", () => {
  test("saves a breathalyzer reading and compares it with the estimate at that moment", async () => {
    const h = harness();
    const A = 7101;
    expect(textOf(await h.send(A, "/mittaus 0,4"))).toContain("Rekisteröidy");
    await registerUser(h, A);
    const empty = textOf(await h.send(A, "/mittaus"));
    expect(empty).toContain("Ei vielä mittauksia");
    expect(empty).toContain("/mittaus 0,45 klo 23.10");
    expect(empty).toContain("ajokunnossa");

    // Nothing drunk: nothing to compare against, said so.
    const lonely = textOf(await h.send(A, "/mittaus 0,3"));
    expect(lonely).toContain("Tallennettu: <b>0.3‰</b>");
    expect(lonely).toContain("Ei vertailua");

    // The clock is 22:00 in Helsinki. Drinks at 20:00 and 21:00, a reading at 21:30 in %, a drink after it.
    const id = h.account(A);
    h.services.drinks.add(id, 12000, "Olut", { at: h.clock.now - 2 * 3_600_000 });
    h.services.drinks.add(id, 12000, "Olut", { at: h.clock.now - 3_600_000 });
    h.services.drinks.add(id, 30000, "Viini", { at: h.clock.now - 20 * 60_000 });
    const reply = textOf(await h.send(A, "/mittaus 0,045 % klo 21.30"));
    expect(reply).toContain("<b>0.045 %</b> (≈ 0.45‰) klo 21:30");
    expect(reply).toMatch(/Arvio silloin: <b>[\d.]+‰<\/b>, ero \(arvio − mittaus\) [+-]?[\d.]+‰/);
    const saved = h.services.calibration.list(id).find((o) => o.unit === "percent")!;
    expect(saved).toMatchObject({ measuredAt: h.clock.now - 30 * 60_000, value: 0.045, unit: "percent", permille: 0.45 });
    expect(h.services.calibration.evaluate(id, saved).comparisons[0]!.drinks).toBe(2); // not the wine after it

    const summary = textOf(await h.send(A, "/mittaus"));
    // The drinks logged later were had before the first reading too, so it now has a comparison.
    expect(summary).toContain("Mittauksia 2, vertailukelpoisia 2.");
    expect(summary).toContain("Tilastot näytetään 3 vertailukelpoisesta mittauksesta alkaen");
    expect(summary).toMatch(/6\.11\. 22:00 mittaus 0\.3‰, arvio [\d.]+‰ \(\+[\d.]+\)\n6\.11\. 21:30 mittaus 0\.45‰, arvio/);
  });

  test("/mittaus oma and /mittaus oletus choose the model the estimates use from then on", async () => {
    const h = harness();
    const A = 7104;
    await registerUser(h, A);
    const id = h.account(A);
    expect(textOf(await h.send(A, "/mittaus oma"))).toContain("sopivia mittauksia 0/5, juomakertoja 0/2");
    expect(h.services.accounts.get(id)!.bacModel).toBe("default");
    expect(textOf(await h.send(A, "/mittaus kokeile"))).toContain("sopivia mittauksia 0/5"); // nothing to try yet

    // Three evenings, three beers each; readings from someone whose drinks act a quarter stronger and who burns a little slower.
    const H = 3_600_000;
    const body = h.services.accounts.get(id)!;
    for (const back of [4 * 24 * H, 2 * 24 * H, 0]) for (const t of [3, 2.5, 2]) h.services.drinks.add(id, 12000, "Olut", { at: h.clock.now - back - t * H });
    const drinks = h.services.drinks.since(id, h.clock.now - 5 * 24 * H);
    for (const back of [4 * 24 * H, 2 * 24 * H, 0]) {
      for (const ago of [H, H / 2]) {
        const at = h.clock.now - back - ago;
        const value = Math.round(estimateWith(body, drinksBefore(drinks, at, 3 * 24 * H), at, { doseFactor: 1.25, eliminationRate: 0.15 }).permilles * 1000) / 1000;
        h.services.calibration.add(id, body, { measuredAt: at, value, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
      }
    }
    const ready = textOf(await h.send(A, "/mittaus"));
    expect(ready).toContain("<b>Oma malli valmis:</b> alkoholi ×");
    expect(ready).toMatch(/Itseisvirhe: oletus [\d.]+‰, oma [\d.]+‰/);
    const before = textOf(await h.send(A, "/promillet"));
    expect(before).not.toContain("Oma malli");

    const on = textOf(await h.send(A, "/mittaus oma"));
    expect(on).toContain("Oma malli on käytössä tästä eteenpäin (alkoholi ×");
    expect(on).toContain("Aiemmat arviot eivät muutu");
    expect(on).toContain("Malli toistaa alkometrisi virheet");
    expect(h.services.accounts.get(id)!.model).toHaveLength(1);
    expect(textOf(await h.send(A, "/promillet"))).toMatch(/Oma malli: alkoholi ×[\d.]+, palaminen [\d.]+‰\/h\./);
    expect(textOf(await h.send(A, "/mittaus"))).toMatch(/Oma malli käytössä<\/b> 6\.11\. 22:00 alkaen/);

    expect(textOf(await h.send(A, "/mittaus oletus"))).toContain("Oletusmalli (Bläkkisvuohi v1) on käytössä tästä eteenpäin");
    expect(h.services.accounts.get(id)!.bacModel).toBe("default");
    expect(textOf(await h.send(A, "/promillet"))).toBe(before);
  });

  test("/mittaus kokeile tries the model before it is ready", async () => {
    const h = harness();
    const A = 7105;
    await registerUser(h, A);
    const id = h.account(A);
    const H = 3_600_000;
    const body = h.services.accounts.get(id)!;
    for (const t of [3, 2.5, 2]) h.services.drinks.add(id, 12000, "Olut", { at: h.clock.now - t * H });
    const drinks = h.services.drinks.since(id, h.clock.now - 24 * H);
    for (const ago of [H, H / 2]) {
      const at = h.clock.now - ago;
      const value = Math.round(estimateWith(body, drinksBefore(drinks, at, 3 * 24 * H), at, { doseFactor: 1.25, eliminationRate: 0.15 }).permilles * 1000) / 1000;
      h.services.calibration.add(id, body, { measuredAt: at, value, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
    }
    expect(textOf(await h.send(A, "/mittaus"))).toContain("Kokeile silti: /mittaus kokeile");
    expect(textOf(await h.send(A, "/mittaus oma"))).toContain("sopivia mittauksia 2/5");
    const tried = textOf(await h.send(A, "/mittaus kokeile"));
    expect(tried).toContain("Oma malli on kokeilussa tästä eteenpäin (alkoholi ×");
    expect(tried).toContain("Sitä ei ole vielä varmistettu");
    expect(textOf(await h.send(A, "/mittaus"))).toContain("<b>Oma malli kokeilussa</b>");
    expect(textOf(await h.send(A, "/promillet"))).toContain("Oma malli: alkoholi ×");
  });

  test("bad readings and future times are refused; never in groups", async () => {
    const h = harness();
    const A = 7102;
    await registerUser(h, A);
    expect(textOf(await h.send(A, "/mittaus paljon"))).toContain("En ymmärtänyt");
    expect(textOf(await h.send(A, "/mittaus 7"))).toContain("Lukema ei kelpaa");
    expect(textOf(await h.send(A, "/mittaus 0,3 klo 25.00"))).toContain("En ymmärtänyt");
    expect(textOf(await h.send(A, "/mittaus 0,3", { id: -100777, title: "G" }))).toContain("privaviestinä");
    expect(h.services.calibration.list(h.account(A))).toEqual([]);
  });

  test("the privacy text covers the readings with or without the website", async () => {
    const h = harness(undefined, [], undefined, { web: { enabled: false, origin: "", port: 0, distDir: "" } });
    for (const text of [(await privacyPages(h, 7103)).join("\n"), privacyHtml({ ...config, web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "" } })]) {
      expect(text).toContain("Alkometrimittaukset");
      expect(text).toContain("Tällä hetkellä tutkimusaineistoa ei kerätä");
    }
  });

  test("the privacy text names the controller, the legal basis and where to complain, inside what Telegram shows", async () => {
    for (const enabled of [true, false]) {
      // A long name, a handle and an email.
      const h = harness(undefined, [], undefined, {
        maintainer: "Etunimi Pitkäsukunimi-Toinensukunimi",
        maintainerTelegram: "pitka_kayttajanimi",
        maintainerEmail: "tietosuoja@blakkiskili.party",
        web: { enabled, origin: enabled ? "https://kili.test" : "", port: 0, distDir: "" },
      });
      const pages = await privacyPages(h, 7104);
      for (const p of pages) expect(p.length).toBeLessThanOrEqual(4000);
      const text = pages[0]!; // up front, in the summary or on the first page
      expect(text).toContain("Bläkkiskilin rekisterinpitäjä on sen ylläpitäjä Etunimi Pitkäsukunimi-Toinensukunimi. Tietosuoja-asioissa voit ottaa yhteyttä sähköpostitse tietosuoja@blakkiskili.party tai Telegramissa @pitka_kayttajanimi.");
      expect(text).toContain("nimenomaiseen suostumukseesi");
      expect(text).toContain("tietosuojavaltuutetun toimistolle");
      expect(text).not.toContain("        <b>"); // no stray indentation
      if (!enabled) expect(pages.join("\n")).toContain("Komennoista tilastoidaan");
    }
  });
});

describe("/yhteenveto", () => {
  test("posts the group's night: chart, totals, busiest hour and the drinks at least two had", async () => {
    const h = harness();
    const G = { id: -777, title: "Kilta <3" };
    const [A, B, OUTSIDER, C] = [8001, 8002, 8003, 8004];
    for (const id of [A, B, OUTSIDER, C]) await registerUser(h, id);
    for (const id of [A, B, C]) await h.send(id, "/moro", G);
    // The clock starts on Friday 6.11. at 22:00 in Helsinki.
    const fri = (time: string) => Date.parse(`2026-11-06T${time}:00+02:00`);
    const add = (who: number, description: string, at: number) => h.services.drinks.add(h.account(who), 14_000, description, { at });
    add(A, "Aamukahvi ja konjakki", fri("11:00")); // before the night started
    add(A, "🍺 Karhu 4,6 (33 cl)", fri("21:10"));
    add(B, "🍺 Karhu 4,6 (50 cl)", fri("21:40"));
    add(A, "🍺 Karhu 4,6 (33 cl)", fri("22:05"));
    add(B, "Lonkero <3", fri("22:20"));
    add(A, "Lonkero <3", fri("22:50"));
    add(C, "🍸 Gin (4 cl)", fri("23:30"));
    add(C, "🍸 Gin (4 cl)", fri("23:40"));
    add(OUTSIDER, "🍺 Karhu 4,6 (33 cl)", fri("22:30")); // not in the group

    h.clock.now = Date.parse("2026-11-07T10:00:00+02:00");
    const sent = await h.send(B, "/yhteenveto", G);
    const photo = sent.find((c) => c.method === "sendPhoto")!;
    const caption: string = photo.payload.caption;
    assertTelegramHtml(caption);
    expect(photo.payload.parse_mode).toBe("HTML");
    expect(caption).toContain("<b>Perjantai-illan yhteenveto</b>\nKilta &lt;3 · 6.11. klo 12 alkaen");
    expect(caption).toContain("7 juomaa, 8.2 annosta, 3 juojaa");
    expect(caption).toContain("Vilkkain tunti: klo 22–23, 3 juomaa");
    expect(caption).toContain("Näitä joi useimpi:\n• 🍺 Karhu 4,6: 2 juojaa\n• Lonkero &lt;3: 2 juojaa");
    expect(caption).not.toContain("Gin"); // had twice, but by one
    expect(caption).not.toContain("konjakki");

    // A hair-of-the-dog beer on Saturday afternoon: until 18:00 the recap is still Friday's.
    add(A, "🍺 Karhu 4,6 (33 cl)", Date.parse("2026-11-07T13:00:00+02:00"));
    h.clock.now = Date.parse("2026-11-07T14:00:00+02:00");
    expect((await h.send(A, "/yhteenveto", G)).find((c) => c.method === "sendPhoto")!.payload.caption).toContain("7 juomaa");
    h.clock.now = Date.parse("2026-11-07T19:00:00+02:00");
    const saturday: string = (await h.send(A, "/yhteenveto", G)).find((c) => c.method === "sendPhoto")!.payload.caption;
    expect(saturday).toContain("Lauantai-illan yhteenveto");
    expect(saturday).toContain("1 juoma, 1.2 annosta, 1 juoja");
    expect(saturday).not.toContain("Näitä joi useimpi");

    // Nobody drank, nobody has joined, or not in a group
    expect(textOf(await h.send(A, "/yhteenveto", { id: -778, title: "Tyhjä" }))).toContain("Lauantai-iltana (7.11.) ryhmässä Tyhjä ei kellotettu juomia.");
    expect(textOf(await h.send(A, "/yhteenveto"))).toContain("vain ryhmissä");
  });
});

describe("restrictions", () => {
  test("a suspended account gets only its data, the texts and deletion; groups hear nothing", async () => {
    const h = harness();
    const A = 7301;
    const group = { id: -100930, title: "Porukka" };
    await registerUser(h, A);
    await h.send(A, "/moro", group);
    const id = h.account(A);
    h.services.restrictions.set(id, "all", h.clock.now + 3_600_000);

    const start = await h.send(A, "/start");
    expect(textOf(start)).toContain("estänyt tunnuksesi käytön");
    expect(buttonsOf(start).map((b) => b.callback_data)).toEqual(["m:h", "m:ad"]);
    expect(textOf(await h.press(A, "m:j"))).toContain("estänyt tunnuksesi käytön");
    expect(textOf(await h.send(A, "/kalja05"))).toContain("estänyt tunnuksesi käytön");
    expect(h.services.drinks.last(id)).toBeNull();
    const inline = await h.inlineQuery(A, "karhu");
    expect(inline.map((c) => [c.method, c.payload.results])).toEqual([["answerInlineQuery", []]]);
    expect(await h.send(A, "/promillet", group)).toEqual([]);

    // What still works
    expect(textOf(await h.send(A, "/whoami"))).not.toContain("estänyt");
    expect(textOf(await h.send(A, "/tiedot"))).toContain("/login#t=");
    expect(textOf(await h.press(A, "m:hp"))).toContain("Rekisterinpitäjä");
    expect(textOf(await h.press(A, "m:hu"))).toContain("Mitä uutta");
    expect(textOf(await h.send(A, "/poistu", group))).not.toContain("estänyt");

    // Lifted: back to normal
    h.services.restrictions.lift(id, "all");
    expect(textOf(await h.send(A, "/kalja05"))).not.toContain("estänyt");
    expect(h.services.drinks.last(id)).not.toBeNull();

    // And deleting the account works while suspended
    h.services.restrictions.set(id, "all", null);
    await h.press(A, "m:ad");
    await h.press(A, "m:ad1");
    expect(textOf(await h.press(A, "m:ad2"))).not.toContain("estänyt");
    expect(h.account(A)).toBe("none");
  });

  test("restricting products or reports stops only those", async () => {
    const { h } = barcodeHarness();
    const A = 7311;
    const B = 7312;
    await registerUser(h, A);
    await registerUser(h, B);
    h.services.restrictions.set(h.account(A), "products", null);
    expect(textOf(await h.press(A, `m:bn:${UNKNOWN_EAN}`))).toContain("tuotteiden lisäämisen ja muokkaamisen toistaiseksi");
    expect(textOf(await h.press(A, `m:bk:${UNKNOWN_EAN}:olut`))).toContain("tuotteiden lisäämisen");
    expect(h.services.pending.get(h.services.identities.key({ platform: "telegram", platformUserId: A }))).toBeNull();

    expect(h.services.customProducts.save({ ean: UNKNOWN_EAN, kind: "olut", name: "Bebin olut", sizeL: 0.33, abv: 4.7, kcal100: null }, h.account(B), false).ok).toBe(true);
    h.services.restrictions.set(h.account(A), "reports", null);
    expect(textOf(await h.press(A, `m:br:${UNKNOWN_EAN}`))).toContain("virheilmoitusten lähettämisen");

    // A report typed before the restriction came isn't sent either
    await h.press(B, `m:br:${UNKNOWN_EAN}`);
    h.services.restrictions.set(h.account(B), "reports", null);
    expect(textOf(await h.send(B, "väärä prosentti"))).toContain("virheilmoitusten lähettämisen");
    expect(h.services.customProducts.reported()).toEqual([]);

    // Everything else works
    expect(textOf(await h.send(A, "/kalja05"))).not.toContain("estänyt");
    expect(h.services.drinks.last(h.account(A))).not.toBeNull();
  });

  test("flooding again and again earns a cooldown, said once", async () => {
    let t = 0;
    const h = harness(new RateLimiter(3, 60_000, () => t, { strikes: 1, withinMs: 600_000, firstMs: 600_000, maxMs: 600_000, resetMs: 86_400_000 }));
    const A = 7321;
    const replies = [];
    for (let i = 0; i < 6; i++) replies.push(textOf(await h.send(A, "/help")));
    expect(replies.slice(0, 3).every((r) => r.includes("/start"))).toBe(true);
    expect(replies[3]).toContain("vastaan taas noin 10 min päästä");
    expect(replies.slice(4)).toEqual(["", ""]);
    t += 600_000;
    expect(textOf(await h.send(A, "/help"))).toContain("/start");
  });
});

describe("English", () => {
  test("Finnish until English is picked in registration, and always Finnish in groups", async () => {
    const h = harness();
    const A = 9001;
    h.setLanguage(A, "en-GB");
    const group = { id: -900, title: "Crew" };

    // Telegram's language doesn't decide.
    expect(textOf(await h.send(A, "/start"))).toContain("Bläkkiskili auttaa sinua");

    // Picked on registration's first screen, and the account keeps the language.
    const first = await h.press(A, "m:r");
    expect(textOf(first)).toContain("Aloita syöttämällä painosi");
    expect(buttonsOf(first).map((b) => b.text)).toEqual(["✅ 🇫🇮 Suomi", "🇬🇧 English", "🇸🇪 Svenska", "« Takaisin"]);
    expect(textOf(await h.press(A, "m:r:l:en"))).toContain("Start by entering your weight");
    expect(textOf(await h.send(A, "eighty"))).toContain("Enter your weight again");
    await h.send(A, "80");
    const sex = await h.send(A, "180");
    expect(buttonsOf(sex).map((b) => b.text)).toEqual(["Male", "Female", "« Back"]);
    expect(textOf(await h.press(A, "m:r:g:m"))).toContain("<b>Terms of use</b>");
    expect(textOf(await h.press(A, "m:r:t:y"))).toContain("Hi user9001! Your account was created");
    const uid = h.account(A);
    expect(h.services.accounts.get(uid)!.locale).toBe("en");

    const ciders = await h.press(A, "m:jc:miedot");
    expect(buttonsOf(ciders)).toContainEqual({ text: "Long drink 33cl 5.3%", callback_data: "m:d:lonk" });
    expect(buttonsOf(ciders)).toContainEqual({ text: "Cider 33cl 4.7%", callback_data: "m:d:sid" });
    expect(textOf(await h.press(A, "m:d:sid"))).toContain("Drink saved: Cider 33cl 4.7%");
    expect(h.services.drinks.last(uid)?.description).toBe("Cider 33cl 4.7%");
    const drank = await h.press(A, "m:d:b50");
    expect(textOf(drank)).toContain("Drink saved: 🍺 50cl 4.7%\nTonight's drinks have about <b>370</b> kcal.");
    expect(textOf(await h.send(A, "/komennot"))).toContain("<b>Commands</b>\n\n/start - Bläkkiskili menu");
    expect(textOf(await h.send(A, "/promillet"))).toContain("You'll be sober in");

    // In a group everyone reads the answer: Finnish.
    expect(textOf(await h.send(A, "/moro", group))).toContain("Rippaa rauhassa kera Crew -kavereiden.");
    expect(textOf(await h.send(A, "/promillet", group))).toContain("-käyttäjien rippitaso");

    // The account's choice wins over Telegram's language, both ways.
    h.setLanguage(A, "fi");
    expect(textOf(await h.send(A, "/start"))).toContain("alcohol in your blood");
    const settings = await h.press(A, "m:a");
    expect(buttonsOf(settings)).toContainEqual({ text: "🌐 Kieli · Language · Språk", callback_data: "m:kl" });
    const picker = await h.press(A, "m:kl");
    expect(buttonsOf(picker).map((b) => b.text)).toEqual(["🇫🇮 Suomi", "✅ 🇬🇧 English", "🇸🇪 Svenska", "« Back"]);
    const switched = await h.press(A, "m:kl:fi");
    expect(textOf(switched)).toContain("Kieli vaihdettu: suomi.\n\nAsetuksista voit");
    expect(h.services.accounts.get(uid)!.locale).toBe("fi");
    h.setLanguage(A, "en");
    expect(textOf(await h.send(A, "/start"))).toContain("Veressäsi on");
  });

  test("the chat's own command menu follows a language that differs from Telegram's", async () => {
    const h = harness(undefined, [], undefined, {}, undefined, true);
    const A = 9003;
    h.setLanguage(A, "en");
    const menuCalls = async (run: () => Promise<unknown>) => {
      const before = h.calls.length;
      await run();
      await Bun.sleep(0); // set in the background after the update
      return h.calls.slice(before).filter((c) => c.method.endsWith("MyCommands"));
    };
    const chat = { scope: { type: "chat", chat_id: A } };

    // No account yet: any list of the chat's own is taken away, once this run.
    expect(await menuCalls(() => h.send(A, "/start"))).toEqual([{ method: "deleteMyCommands", payload: chat }]);
    expect(await menuCalls(() => h.send(A, "/start"))).toEqual([]);
    await h.press(A, "m:r");
    await h.press(A, "m:r:l:en");
    await h.send(A, "80");
    await h.send(A, "180");
    await h.press(A, "m:r:g:m");
    // Registered in English on English Telegram: the language list is right, nothing to do.
    expect(await menuCalls(() => h.press(A, "m:r:t:y"))).toEqual([]);

    // Finnish chosen with Telegram in English: the chat gets the Finnish list, once.
    const fi = await menuCalls(() => h.press(A, "m:kl:fi"));
    expect(fi).toHaveLength(1);
    expect(fi[0]).toMatchObject({ method: "setMyCommands", payload: chat });
    expect(fi[0]!.payload.commands).toEqual(commandMenus(config, "fi").private);
    expect(await menuCalls(() => h.send(A, "/start"))).toEqual([]);

    // Back to English: the chat's own list goes, and the language list shows again.
    expect(await menuCalls(() => h.press(A, "m:kl:en"))).toEqual([{ method: "deleteMyCommands", payload: chat }]);
  });

  test("before registering, the language can be picked on the start screen, and the account keeps it", async () => {
    const h = harness();
    const A = 9002; // no language from Telegram: Finnish
    const start = await h.send(A, "/start");
    expect(textOf(start)).toContain("Luo tunnus");
    expect(buttonsOf(start)).toContainEqual({ text: "🌐 Kieli · Language · Språk", callback_data: "m:kl" });
    const picked = await h.press(A, "m:kl:en");
    expect(textOf(picked)).toContain("Language changed: English.");
    expect(textOf(picked)).toContain("Create account");
    expect(textOf(await h.send(A, "/start"))).toContain("Create account"); // remembered
    await registerUser(h, A);
    expect(h.services.accounts.get(h.account(A))!.locale).toBe("en");
  });

  test("a restriction notice comes in the account's language", async () => {
    const h = harness();
    const A = 9003;
    h.setLanguage(A, "en");
    await h.press(A, "m:kl:en");
    await registerUser(h, A);
    const uid = h.account(A);
    h.services.restrictions.set(uid, "products", null);
    await h.press(A, "m:j");
    const blocked = await h.press(A, "m:bn:4006381333931");
    expect(textOf(blocked)).toContain("An admin has blocked you from adding and editing products until further notice.");
  });

  test("the English chart: its words, and the caption", async () => {
    const h = harness();
    const A = 9004;
    h.setLanguage(A, "en");
    await h.press(A, "m:kl:en");
    await registerUser(h, A);
    await h.press(A, "m:d:b50");
    const chart = await h.send(A, "/kuvaaja");
    const photo = chart.find((c) => c.method === "sendPhoto")!;
    expect(photo.payload.caption).toBe("Permille chart feat. user9004");
  });
});

describe("mixed drinks", () => {
  test("made on the website, logged from the Juo menu's Omat drinkit", async () => {
    const h = harness();
    await registerUser(h, 6301);
    const uid = h.account(6301);

    // No button until there is a mix
    expect(buttonsOf(await h.press(6301, "m:j")).some((b) => b.callback_data === "m:jm")).toBe(false);
    const saved = h.services.mixes.save(uid, {
      name: "Gin tonic",
      parts: [
        { name: "Gin", cl: 4, percent: 37.5, kcal100: 220, productId: "123456" },
        { name: "Tonic", cl: 16, percent: 0, kcal100: 35, productId: null },
      ],
    });
    if (saved.result !== "saved") throw new Error(saved.result);
    expect(buttonsOf(await h.press(6301, "m:j")).some((b) => b.callback_data === "m:jm")).toBe(true);

    const list = await h.press(6301, "m:jm");
    expect(textOf(list)).toContain("verkkosivulla");
    const button = buttonsOf(list).find((b) => b.callback_data === `m:jml:${saved.mix.id}`);
    expect(button?.text).toBe("Gin tonic · 1.0 annosta");

    expect(textOf(await h.press(6301, button!.callback_data))).toContain("Gin tonic");
    expect(h.services.drinks.since(uid, 0).map((d) => [d.description, d.alcoholMg, d.kcal, d.productId])).toEqual([["Gin tonic", saved.mix.alcoholMg, 144, null]]);

    // Someone else's mix can't be logged
    await registerUser(h, 6302);
    expect(textOf(await h.press(6302, `m:jml:${saved.mix.id}`))).toContain("Drinkkiä ei löytynyt");
    expect(h.services.drinks.since(h.account(6302), 0)).toHaveLength(0);
  });
});

describe("Ryhmät: web groups in the menu", () => {
  const made = (h: ReturnType<typeof harness>, owner: number, name: string) => {
    const g = h.services.groups.createWeb(h.account(owner), name);
    if (g === "limit") throw new Error("limit");
    return g;
  };
  const hasButton = (calls: Call[]) => buttonsOf(calls).some((b) => b.callback_data === "m:g");

  test("one group opens at once, several as a list, and only one's own", async () => {
    const h = harness();
    for (const id of [6401, 6402, 6403]) await registerUser(h, id);
    // Under Web, not in the start view.
    expect(hasButton(await h.press(6401, "m:s"))).toBe(false);
    expect(hasButton(await h.press(6401, "m:w"))).toBe(true);
    // A Telegram group isn't listed.
    await h.send(6401, "/moro", { id: -6400, title: "Chatti" });
    expect(textOf(await h.press(6401, "m:g"))).toContain("Et ole missään verkkoryhmässä");

    const first = made(h, 6401, "Sauna <3 & kalja");
    h.services.groups.redeemInvite(h.services.groups.createInvite(first.id, h.account(6401)).code, h.account(6402));
    await h.send(6402, "/kalja05");
    h.clock.now += 30 * 60_000;

    const only = await h.press(6401, "m:g");
    expect(textOf(only)).toContain("Sauna &lt;3 &amp; kalja");
    expect(textOf(only)).toContain("user6402...");
    expect(urlButtonsOf(only)[0]!.url).toBe(`https://kili.test/groups/${first.id}`);
    expect(buttonsOf(only).at(-1)!.callback_data).toBe("m:w");

    const second = made(h, 6401, "Mökki");
    const list = await h.press(6401, "m:g");
    expect(buttonsOf(list).map((b) => b.text)).toEqual(expect.arrayContaining(["Mökki", "Sauna <3 & kalja"]));
    expect(buttonsOf(list)).toHaveLength(3); // no Chatti
    const opened = await h.press(6401, `m:g:${second.id.slice(0, 16)}`);
    expect(textOf(opened)).toContain("Mökki");
    expect(textOf(opened)).toContain("Kukaan ei ole juonut");
    expect(buttonsOf(opened).at(-1)!.callback_data).toBe("m:g");

    // An outsider's press shows nothing of the group.
    const outsider = textOf(await h.press(6403, `m:g:${first.id.slice(0, 16)}`));
    expect(outsider).not.toContain("Sauna");
    expect(outsider).not.toContain("user6402");
  });

  test("not there without the website", async () => {
    const h = harness(undefined, [], undefined, { web: { ...config.web, enabled: false } });
    await registerUser(h, 6411);
    made(h, 6411, "Piilossa");
    expect(hasButton(await h.press(6411, "m:w"))).toBe(false);
    expect(textOf(await h.press(6411, "m:g"))).not.toContain("Piilossa");
  });
});

describe("messages that waited while the bot was down", () => {
  const A = 6501;
  const drinksOf = (h: ReturnType<typeof harness>) => h.services.drinks.since(h.account(A), 0).map((d) => d.createdAt);

  test("a typed drink is dated when its message reached Telegram", async () => {
    const h = harness();
    await registerUser(h, A);
    const sent = Math.floor(h.clock.now / 1000) * 1000 - 3 * HOUR_MS;
    await h.send(A, "/kalja05", undefined, sent / 1000);
    await h.press(A, "m:jo");
    await h.send(A, "33 5.1", undefined, sent / 1000 + 600);
    expect(drinksOf(h)).toEqual([sent, sent + 600_000]);
  });

  test("one that didn't wait, or can't have, is dated now", async () => {
    for (const ago of [2_000, -5_000, 26 * HOUR_MS]) {
      const h = harness();
      await registerUser(h, A);
      await h.send(A, "/kalja05", undefined, Math.floor((h.clock.now - ago) / 1000));
      expect(drinksOf(h)).toEqual([h.clock.now]);
    }
  });

  test("the help points to the website for logging without a connection, where there is one", async () => {
    const web = { enabled: true, origin: "https://kili.test", port: 0, distDir: "" };
    const on = textOf(await harness(undefined, [], undefined, { web }).press(A, "m:hfj"));
    expect(on).toContain("Entä jos minulla ei ole yhteyttä?");
    expect(on.length).toBeLessThan(4096);
    expect(textOf(await harness(undefined, [], undefined, { web: { ...web, enabled: false } }).press(A, "m:hfj"))).not.toContain("Entä jos minulla ei ole yhteyttä?");
  });
});
