import { sequentialize } from "@grammyjs/runner";
import { Bot, GrammyError, HttpError, type Transformer } from "grammy";
import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import { displayName, fullName, waitedSince, type BotContext } from "./context.ts";
import { CB_CHART, CB_CHART_DEMO, commandMenus, handleChartPage, handleDemoChartPage, registerCommands } from "./commands.ts";
import { handleMenuCallback, routeNode, searchResultsView } from "./menu.ts";
import { handleFlowText, handleImportDocument } from "./flows.ts";
import { CB_MENU, editView, sendExport, sendHtml, sendView } from "./ui.ts";
import { notifyAdmins as telegramNotifyAdmins } from "./admin.ts";
import { joinWaitingGroups } from "./moro.ts";
import { BOT_ESCALATION, RateLimiter, rateLimit } from "./ratelimit.ts";
import { SUSPENSION_EXEMPT_COMMANDS, SUSPENSION_EXEMPT_NODES, suspendedView } from "./restricted.ts";
import { registerInline, type InlineOptions } from "./inline.ts";
import { registerGroupUpdates } from "./groupmembers.ts";
import { CB_GROUP_POSTS, handleGroupPosts } from "./groupyearpost.ts";
import { barcodeFromText, defaultBarcodeIO, handleBarcodePhoto, type BarcodeIO } from "./barcode.ts";
import { S } from "../strings.ts";
import { currentLocale, DEFAULT_LOCALE, withLocale } from "../i18n.ts";
import { announcementIn, announcementKeyboard } from "../services/announcements.ts";
import { personalLocale } from "./language.ts";
import { splitAmount } from "../lib/servings.ts";
import { fmt, longDate, raw } from "../lib/format.ts";
import { describeError } from "../lib/redact.ts";
import { MINUTE_MS } from "../lib/units.ts";
import type { PersonalMenus } from "./personalmenus.ts";
import type { ErrorReporter } from "../ops/errors.ts";
import type { Load } from "../ops/load.ts";
import { miniAppLink } from "../../shared/startapp.ts";

/**
 * Update types the bot asks Telegram for. Telegram only delivers these, so every type that
 * has a handler must be listed (tests deliver updates through this filter too).
 */
// chat_member arrives only in groups where the bot is an admin (see groupmembers.ts).
export const ALLOWED_UPDATES = ["message", "callback_query", "inline_query", "chosen_inline_result", "chat_member"] as const;

export interface BotOptions extends InlineOptions {
  /** Default: 30 updates per minute per user, far above normal use, with cooldowns for repeat floods. */
  limiter?: RateLimiter;
  /** People's own "/" menus (personalmenus.ts); index.ts gives one, shared with the website. Off without. */
  menus?: PersonalMenus;
  /** Downloading and decoding barcode photos; replaced in tests. */
  barcodeIO?: BarcodeIO;
  /**
   * Messages to the admins (new product reports, limits). Default: Telegram messages to ADMIN_IDS;
   * index.ts also reaches the admins on Discord.
   */
  notifyAdmins?: (html: string) => Promise<void>;
  /** Errors no handler caught go to the admins (src/ops/errors.ts); without it they are only logged. */
  errors?: ErrorReporter;
  /** Takes how long updates and calls to Telegram take (src/ops/load.ts). */
  load?: Load;
}

/** Times the calls to Telegram, and counts those that failed for its reasons or on the way. */
export function timedCalls(load: Load): Transformer {
  return async (previous, method, payload, signal) => {
    if (method === "getUpdates") return previous(method, payload, signal); // waits for updates, up to 30 s
    try {
      const answer = await load.timedAsync("telegramApi", () => previous(method, payload, signal));
      // Not other refusals (someone has blocked the bot, a message is as it was): those are everyday.
      if (!answer.ok && (answer.error_code === 429 || answer.error_code >= 500)) load.count("telegramFailed");
      return answer;
    } catch (e) {
      load.count("telegramFailed");
      throw e;
    }
  };
}

export function createBot(config: Config, services: Services, opts: BotOptions = {}): Bot<BotContext> {
  const limiter = opts.limiter ?? new RateLimiter(30, 60_000, undefined, BOT_ESCALATION);
  const bot = new Bot<BotContext>(config.botToken);
  const notifyAdmins = opts.notifyAdmins ?? ((html: string) => telegramNotifyAdmins(bot.api, config.adminIds, html));

  const { load } = opts;
  if (load) {
    bot.use((_, next) => load.timedAsync("telegram", next));
    bot.api.config.use(timedCalls(load));
  }

  // Telegram sends an update again when it didn't hear that the first one got here (a webhook's
  // answer lost, a getUpdates answer too): handled once, or a drink would be logged twice. As the
  // Discord bot does with interactions.
  const seen = new Map<number, number>();
  bot.use(async (ctx, next) => {
    const now = services.deps.now();
    for (const [id, at] of seen) {
      if (now - at <= 15 * MINUTE_MS) break; // oldest first
      seen.delete(id);
    }
    if (seen.has(ctx.update.update_id)) {
      console.warn(`Update ${ctx.update.update_id} came again: already handled`);
      return;
    }
    seen.set(ctx.update.update_id, now);
    await next();
  });

  // Updates are handled concurrently (see polling.ts), but one user's updates in order: a typed
  // answer must not be processed before the step that asked for it has finished.
  bot.use(sequentialize((ctx) => ctx.from?.id.toString()));

  // Before touching the database, so floods are dropped early.
  bot.use(rateLimit(limiter));

  // Resolve the sender's account once per update, and keep their display name fresh. The rest of
  // the update is handled in its language (src/i18n.ts): the person's own in private, in inline
  // mode and for a press on a private message; Finnish in groups, where everyone reads the answer.
  bot.use(async (ctx, next) => {
    const from = ctx.from && !ctx.from.is_bot ? ctx.from : undefined;
    const ref = from ? ({ platform: "telegram", platformUserId: from.id } as const) : null;
    const identityId = ref ? services.identities.key(ref) : null;
    let profile = identityId ? services.accounts.byIdentity(identityId) : null;
    if (ref && from && profile) {
      services.accounts.touch(profile.id);
      services.identities.ensureContact(ref);
      const name = displayName(from);
      const full = fullName(from);
      // The login's own names; the account's follow them only if it is so set (Profile.nameFollows).
      if (name && services.identities.setNames(services.identities.key(ref), name, full)) profile = services.accounts.get(profile.id);
    }
    const inGroup = !!ctx.chat && ctx.chat.type !== "private";
    const locale = inGroup ? DEFAULT_LOCALE : personalLocale(profile, identityId, services.deps.now());
    ctx.kili = {
      identityId,
      profile,
      services,
      config,
      locale,
      sentAt: waitedSince(ctx.message?.date, services.deps.now()),
      platform: {
        ref,
        names: from ? { name: displayName(from), fullName: fullName(from) } : null,
        admin: !!from && config.adminIds.includes(from.id),
        get inlineSearch() {
          return !!ctx.me?.supports_inline_queries;
        },
        miniApp: ctx.chat?.type === "private",
        appLink: (path) => (ctx.me?.has_main_web_app ? miniAppLink(ctx.me.username ?? "", path) : null),
        notifyAdmins,
        joinWaitingGroups: (accountId) => joinWaitingGroups(ctx, accountId),
        sendLegacyExport: () => (ctx.from ? sendExport(ctx, ctx.from.id) : Promise.resolve(false)),
      },
    };
    try {
      await withLocale(locale, next);
    } finally {
      // After the handler, which may have changed the language or made the account. In the background.
      if (opts.menus && from && ctx.chat?.type === "private") {
        const now = identityId ? services.accounts.byIdentity(identityId) : null;
        void opts.menus.follow(from.id, now ? (now.locale ?? DEFAULT_LOCALE) : null, from.language_code);
      }
    }
  });

  // A suspended account (an admin's restriction "all") gets only its data, the texts and deletion.
  bot.use(async (ctx, next) => {
    const { profile } = ctx.kili;
    const restriction = profile ? services.restrictions.blocking(profile.id, "all") : null;
    if (!restriction || suspensionExempt(ctx)) return next();
    const view = suspendedView(restriction);
    if (ctx.inlineQuery) await ctx.answerInlineQuery([], { cache_time: 0, is_personal: true }).catch(() => {});
    else if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery().catch(() => {});
      if (ctx.chat?.type === "private") await editView(ctx, view);
    } else if (ctx.message && ctx.chat?.type === "private") await sendView(ctx, view);
    // In groups nothing: the group needn't know.
  });

  // Unseen announcements, once, in the user's private chat (never spammed into groups).
  bot.use(async (ctx, next) => {
    const { profile } = ctx.kili;
    if (profile && ctx.chat?.type === "private") {
      const unseen = services.announcements.unseen(profile);
      if (unseen.length > 0) {
        services.announcements.markSeen(profile.id, unseen.map((a) => a.id));
        const text = unseen
          .map((a) => fmt(S.announcement, { date: longDate(a.publishedAt), text: raw(announcementIn(a, currentLocale())) }))
          .join("\n\n");
        await sendHtml(ctx, text, announcementKeyboard(unseen, currentLocale(), ctx.kili.platform.appLink)).catch((e) => console.error("Could not send announcements:", describeError(e)));
      }
    }
    await next();
  });

  // Before commands and the text handler: messages sent "via" the bot are not typed input.
  registerInline(bot, opts);
  registerCommands(bot);
  registerGroupUpdates(bot);

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    await ctx.answerCallbackQuery().catch(() => {});
    if (data.startsWith(CB_MENU)) await handleMenuCallback(ctx, data.slice(CB_MENU.length));
    else if (data.startsWith(CB_CHART)) await handleChartPage(ctx, data.slice(CB_CHART.length));
    else if (data.startsWith(CB_GROUP_POSTS)) await handleGroupPosts(ctx, data.slice(CB_GROUP_POSTS.length));
    else if (data.startsWith(CB_CHART_DEMO)) await handleDemoChartPage(ctx, data.slice(CB_CHART_DEMO.length));
  });

  const priv = bot.chatType("private");
  const barcodeIO = opts.barcodeIO ?? defaultBarcodeIO();
  priv.on("message:document", (ctx) => handleImportDocument(ctx));
  priv.on("message:photo", (ctx) => handleBarcodePhoto(ctx, barcodeIO));
  priv.on("message:text", async (ctx) => {
    if (await handleFlowText(ctx, ctx.message.text)) return;
    if (await barcodeFromText(ctx, ctx.message.text)) return;
    if (await searchFromText(ctx, ctx.message.text)) return;
    await sendHtml(ctx, S.unknown_text);
  });

  bot.catch(async (err) => {
    const e = err.error;
    // Never the raw error of a Bot API call: its URL contains the token. Telegram being out of
    // reach, or the person having blocked the bot, is no bug, and can't be messaged on Telegram anyway.
    if (e instanceof HttpError) console.error("Could not reach Telegram:", describeError(e));
    else if (e instanceof GrammyError && e.error_code === 403) console.error("Telegram API error:", describeError(e));
    else if (opts.errors) opts.errors.report("telegram", e, updateLabel(err.ctx));
    else console.error("Error while handling update", err.ctx.update.update_id, describeError(e));
    await withLocale(err.ctx.kili?.locale ?? DEFAULT_LOCALE, () => err.ctx.reply(S.error)).catch(() => {});
  });

  return bot;
}

/**
 * What an update was, for an error report: the command, the menu node or the kind of update,
 * never what was typed or a callback's argument (which can hold ids).
 */
export function updateLabel(ctx: BotContext): string {
  const command = /^\/([A-Za-z0-9_]+)/.exec(ctx.message?.text ?? "")?.[1];
  if (command) return `/${command.toLowerCase()}`;
  const data = ctx.callbackQuery?.data;
  if (data?.startsWith(CB_MENU)) return `menu ${routeNode(data.slice(CB_MENU.length)).node}`;
  if (data?.startsWith(CB_CHART) || data?.startsWith(CB_CHART_DEMO)) return "chart page";
  const kind = Object.keys(ctx.update).find((k) => k !== "update_id") ?? "update";
  const sub = ctx.message ? ["text", "photo", "document"].find((k) => k in ctx.message!) : undefined;
  return sub ? `${kind}:${sub}${ctx.chat?.type === "private" ? "" : " (group)"}` : kind;
}

/** What a suspended account may still do on Telegram (see restricted.ts), and updates that aren't theirs to stop. */
function suspensionExempt(ctx: BotContext): boolean {
  // Membership changes and renames keep groups true (groupmembers.ts), whoever they come from.
  if (ctx.chatMember || ctx.myChatMember || ctx.message?.left_chat_member || ctx.message?.new_chat_members || ctx.message?.new_chat_title) return true;
  const command = /^\/([A-Za-z0-9_]+)(?:@\w+)?(?:\s|$)/.exec(ctx.message?.text ?? "")?.[1];
  if (command) return SUSPENSION_EXEMPT_COMMANDS.has(command.toLowerCase());
  const data = ctx.callbackQuery?.data;
  return !!data?.startsWith(CB_MENU) && SUSPENSION_EXEMPT_NODES.has(routeNode(data.slice(CB_MENU.length)).node);
}

/**
 * The "/" menus: in Finnish by default, in English for English Telegram and in Swedish for Swedish
 * Telegram, so the bot's existing (Finnish) users see no change. Telegram can't target "every
 * language but Finnish", so other languages get the Finnish menu, which is also what the bot speaks
 * to them until they pick a language.
 * The Finnish-only list an earlier version set is taken away, as it would no longer be kept up to date.
 */
export async function publishCommandMenus(bot: Bot<BotContext>, config: Config) {
  for (const [locale, language] of [["fi", {}], ["en", { language_code: "en" }], ["sv", { language_code: "sv" }]] as const) {
    const menus = commandMenus(config, locale);
    await bot.api.setMyCommands(menus.private, { scope: { type: "all_private_chats" }, ...language });
    await bot.api.setMyCommands(menus.group, { scope: { type: "all_group_chats" }, ...language });
  }
  for (const type of ["all_private_chats", "all_group_chats"] as const) {
    await bot.api.deleteMyCommands({ scope: { type }, language_code: "fi" });
  }
}

/**
 * Text typed in the private chat outside any flow is treated as a product search, e.g.
 * "karhu", or "@blakkiskili_bot karhu" sent as a message instead of picking an inline result.
 * Returns false when nothing matched, so the caller can say it didn't understand.
 */
async function searchFromText(ctx: BotContext, text: string): Promise<boolean> {
  const { profile, services } = ctx.kili;
  if (!profile || !services.products.ready) return false;
  const mention = `@${ctx.me.username}`.toLowerCase();
  let query = text.trim();
  if (query.toLowerCase().startsWith(mention)) query = query.slice(mention.length).trim();
  if (!query || query.startsWith("/") || query.length > 100) return false;
  if (services.products.search(splitAmount(query).query, 1).length === 0) return false;
  // Keep searching on: the next message refines the query.
  services.pending.set(ctx.kili.identityId!, { kind: "productSearch" });
  await sendView(ctx, searchResultsView(ctx, profile, query));
  return true;
}
