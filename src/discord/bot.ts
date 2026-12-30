// The Discord bot: answers Discord's HTTP interactions (POST /api/discord/interactions, see
// src/server/api/discord.ts). No gateway connection and no privileged intents.
//
// Discord wants an answer within 3 seconds. Everything that reads or writes data is answered
// "deferred" at once and done after, in a queue per user (one user's interactions in order, as
// the Telegram bot's sequentialize), then the answer is filled in through the interaction's
// webhook. Only what needs no waiting is answered directly: PING, autocomplete (in-memory
// catalogue search) and modals (which can't follow a deferred answer).
//
// Webhook events (POST /api/discord/events, handleEvent) are signed the same way: an app added to
// a server or an account is counted, and when someone removes it from their account (Discord's
// "Authorized Apps"), the website sessions they signed in with that Discord login end.

import { ApplicationCommandType, ApplicationIntegrationType, InteractionContextType, InteractionResponseType, InteractionType, MessageFlags } from "discord-api-types/v10";
import { verifyKey } from "discord-interactions";
import { defaultBarcodeIO } from "../bot/barcode.ts";
import { findDrink, pressNode, routeNode, servingButtonText } from "../bot/menu.ts";
import { BOT_ESCALATION, cooldownText, RateLimiter } from "../bot/ratelimit.ts";
import { SUSPENSION_EXEMPT_COMMANDS, SUSPENSION_EXEMPT_NODES, suspendedView } from "../bot/restricted.ts";
import { CB_MENU } from "../bot/ui.ts";
import type { Config } from "../config.ts";
import { fmt, longDate, raw } from "../lib/format.ts";
import { readText } from "../lib/readbody.ts";
import { describeError } from "../lib/redact.ts";
import type { ErrorReporter } from "../ops/errors.ts";
import type { Load } from "../ops/load.ts";
import { customServing, emojiFor, splitAmount } from "../lib/servings.ts";
import type { Services } from "../services/index.ts";
import { D, DISCORD_STRINGS, S } from "../strings.ts";
import { currentLocale, DEFAULT_LOCALE, withLocale, type Locale } from "../i18n.ts";
import { personalLocale } from "../bot/language.ts";
import { announcementIn, announcementKeyboard } from "../services/announcements.ts";
import type { DiscordApi } from "./api.ts";
import {
  ACTIVITY_BUTTON,
  chartFor,
  chartReply,
  CHART_PREFIX,
  DEMO_CHART_PREFIX,
  DISCORD_COMMANDS,
  memberPermillesText,
  type Attachment,
  type CommandInput,
  type OptionValue,
  type Reply,
} from "./commands.ts";
import { demoChartSource } from "../bot/commands.ts";
import { htmlMessage, SELECT_ID, V2, viewMessage } from "./components.ts";
import { discordContext, type DiscordBarcodeIO, type DiscordCtx, type DiscordDeps, type DiscordUser } from "./context.ts";
import { FORM_PREFIX, formFor, formModal, submitForm } from "./forms.ts";
import { GuildMembers } from "./groups.ts";
import { notifyDiscordAdmins } from "./notify.ts";

/** The user command's name (src/discord/commands.ts MEMBER_COMMAND). */
const MEMBER_COMMAND_NAME = DISCORD_STRINGS.fi.member.command;

/** Interactions older (or newer) than this are refused: a captured request can't be replayed later. */
const MAX_CLOCK_SKEW_S = 5 * 60;
// Discord's payloads are small: a bigger body is not from Discord.
const MAX_INTERACTION_BYTES = 256 * 1024;
const MAX_EVENT_BYTES = 64 * 1024;
const EPHEMERAL = MessageFlags.Ephemeral;
/**
 * An answer only for the person: ephemeral on a server and in a group DM. The bot's DM is theirs
 * alone, so there it is an ordinary message that stays in the chat, as the Telegram bot's private
 * replies do.
 */
const privately = (i: { guild_id?: string; context?: number }) =>
  (i.context !== undefined ? i.context === InteractionContextType.BotDM : !i.guild_id) ? 0 : EPHEMERAL;

/**
 * The server, when the app is on it. A person who installed the app to their own account can use
 * it on servers without it (and in group DMs): there no group exists or can be made, so it is
 * like a DM, only for them. `authorizing_integration_owners` names the server when the server
 * installed the app.
 */
const guildOf = (i: { guild_id?: string; authorizing_integration_owners?: Record<string, string> }) => {
  if (!i.guild_id) return null;
  const owners = i.authorizing_integration_owners;
  if (owners && owners[ApplicationIntegrationType.GuildInstall] !== i.guild_id) return null;
  return i.guild_id;
};

/**
 * A message sent before Components V2 keeps its embed form when its buttons update it (Discord
 * doesn't document turning a message into Components V2 by editing it).
 */
const legacyOf = (i: { message?: { flags?: number } }) => !!i.message && ((i.message.flags ?? 0) & V2) === 0;

export interface DiscordBotOptions {
  api: DiscordApi;
  /** Default: 30 interactions per minute per user, with cooldowns for repeat floods, as the Telegram bot. */
  limiter?: RateLimiter;
  /** Downloading and decoding barcode photos; replaced in tests. */
  barcodeIO?: DiscordBarcodeIO;
  /** Messages to the admins; default: DMs to ADMIN_IDS' discord:<id> entries. index.ts reaches Telegram's too. */
  notifyAdmins?: (html: string) => Promise<void>;
  /** Interactions that failed go to the admins (src/ops/errors.ts); without it they are only logged. */
  errors?: ErrorReporter;
  /** Takes how long Discord waits for its answer, and how long the rest takes (src/ops/load.ts). */
  load?: Load;
}

interface Option {
  name: string;
  type: number;
  value?: OptionValue;
  focused?: boolean;
  options?: Option[];
}

/** A modal's submitted input (text, choice, checkbox or file upload). */
interface SubmittedInput {
  custom_id?: string;
  value?: string | boolean | null;
  values?: string[];
}

/** The parts of an interaction the bot reads (discord-api-types has the full, very wide union). */
interface Interaction {
  id: string;
  type: number;
  token: string;
  guild_id?: string;
  /** Where it was used: server, the bot's DM or a group DM (InteractionContextType). */
  context?: number;
  /** Who installed the app for this interaction: "0" the server, "1" the person (ApplicationIntegrationType). */
  authorizing_integration_owners?: Record<string, string>;
  member?: { user: DiscordUser };
  user?: DiscordUser;
  message?: { id: string; flags?: number };
  /** The person's Discord language ("fi", "en-US"; not on PINGs). */
  locale?: string;
  data?: {
    name?: string;
    /** The command's type (ApplicationCommandType): a slash command or a user's apps menu item. */
    type?: number;
    /** A user command's member. */
    target_id?: string;
    options?: Option[];
    custom_id?: string;
    values?: string[];
    resolved?: { attachments?: Record<string, Attachment>; users?: Record<string, DiscordUser> };
    components?: { components?: SubmittedInput[]; component?: SubmittedInput }[];
  };
}

/** A webhook event's body (https://discord.com/developers/docs/events/webhook-events). */
interface WebhookEvent {
  type: number;
  event?: { type?: string; data?: { integration_type?: number; user?: { id?: unknown } } };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function createDiscordBot(config: Config, services: Services, opts: DiscordBotOptions) {
  if (!config.discord) throw new Error("The Discord bot is not configured");
  const { api } = opts;
  const publicKey = config.discord.publicKey;
  const limiter = opts.limiter ?? new RateLimiter(30, 60_000, () => services.deps.now(), BOT_ESCALATION);
  const adminKeys = new Set([
    ...config.adminIds.map((id) => services.identities.key({ platform: "telegram", platformUserId: id })),
    ...(config.adminDiscordIds ?? []).map((id) => services.identities.key({ platform: "discord", platformUserId: id })),
  ]);
  const io = defaultBarcodeIO();
  const deps: DiscordDeps = {
    config,
    services,
    api,
    members: new GuildMembers(api, services),
    barcodeIO: opts.barcodeIO ?? { download: (url) => api.download(url), decode: io.decode },
    notifyAdmins: opts.notifyAdmins ?? ((html) => notifyDiscordAdmins(api, config.adminDiscordIds ?? [], html)),
    adminKeys,
  };

  // One user's interactions in order; nothing blocks the answer to Discord.
  const queues = new Map<string, Promise<void>>();
  const reportFailure = (i: Interaction, e: unknown) => {
    if (opts.errors) opts.errors.report("discord", e, interactionLabel(i));
    else console.error("Discord interaction failed:", describeError(e));
  };
  const enqueue = (userId: string, i: Interaction, task: () => Promise<void>) => {
    // The task starts on a later turn of the event loop: promise callbacks would otherwise run
    // before the acknowledgement is even written, and its synchronous work would delay it.
    const run = (queues.get(userId) ?? Promise.resolve())
      .then(() => Bun.sleep(0))
      .then(() => (opts.load ? opts.load.timedAsync("discordWork", task) : task()))
      .catch((e) => reportFailure(i, e));
    queues.set(userId, run);
    void run.finally(() => {
      if (queues.get(userId) === run) queues.delete(userId);
    });
  };
  // Interaction ids seen lately (Discord retries nothing, so a repeat is a replay).
  const seen = new Map<string, number>();

  const userOf = (i: Interaction) => i.member?.user ?? i.user;
  const ctxOf = (i: Interaction) => discordContext(deps, userOf(i)!, guildOf(i), privately(i));
  /** An immediate answer, only for the person. */
  const replyNow = (i: Interaction, html: string) =>
    json({ type: InteractionResponseType.ChannelMessageWithSource, data: htmlMessage(html, [], { flags: privately(i) }) });

  /** Fills in the deferred answer, then sends what came on top (files, unseen announcements). */
  async function answer(i: Interaction, ctx: DiscordCtx, reply: Reply) {
    const files = reply.files?.length ? reply.files : undefined;
    const message = viewMessage(reply, { image: reply.image, files: files?.map((f) => f.name), legacy: legacyOf(i) });
    await api.editOriginal(i.token, message, files);
    for (const f of ctx.followUps) await api.followUp(i.token, f.message as never, f.files);
    await announce(i, ctx);
  }

  /** Unseen announcements, once, only to the person (as Telegram's private message). */
  async function announce(i: Interaction, ctx: DiscordCtx) {
    const p = ctx.kili.profile;
    if (!p) return;
    const unseen = services.announcements.unseen(p);
    if (unseen.length === 0) return;
    services.announcements.markSeen(p.id, unseen.map((a) => a.id));
    const html = unseen.map((a) => fmt(S.announcement, { date: longDate(a.publishedAt), text: raw(announcementIn(a, currentLocale())) })).join("\n\n");
    await api.followUp(i.token, htmlMessage(html, announcementKeyboard(unseen, currentLocale()), { flags: privately(i) }) as never).catch((e) => console.error("Could not send announcements:", describeError(e)));
  }

  const failed = (i: Interaction) => (e: unknown) => {
    reportFailure(i, e);
    return api.editOriginal(i.token, htmlMessage(S.error, [], { legacy: legacyOf(i) })).then(
      () => {},
      () => {},
    );
  };

  // ---------- slash commands ----------

  function command(i: Interaction): Response {
    if (i.data?.type === ApplicationCommandType.User) return memberCommand(i);
    const name = i.data?.name ?? "";
    const def = DISCORD_COMMANDS.find((c) => c.name === name);
    if (!def || !(def.enabled?.(config) ?? true)) return replyNow(i, S.unknown_text);
    services.stats.recordCommand(name);
    const ctx = ctxOf(i);
    const reply = (html: string) => replyNow(i, html);
    if (def.guildOnly && !ctx.guildId) return reply(D.guild_only);
    const p = ctx.kili.profile;
    if (def.needsUser && !p) return reply(D.user404);
    if (def.needsUser && p && !p.acceptedTerms) return reply(D.terms_required);
    const input = commandInput(i);
    // /tunnus, /jalkikellotus, /viivakoodi without options: the form at once (a modal can't follow a deferred answer).
    // Without an account /tunnus shows the language choice first: the form has no room for it.
    if (def.form && Object.keys(input.options).length === 0 && !(def.form === "r" && !p)) {
      const form = formFor(ctx, def.form);
      if (form) return json({ type: InteractionResponseType.Modal, data: formModal(def.form, form) });
    }

    // What everyone on the server sees is in Finnish, as in Telegram groups.
    const shared = def.isPublic?.(ctx) ?? false;
    const locale = shared ? DEFAULT_LOCALE : currentLocale();
    enqueue(ctx.user.id, i, () =>
      withLocale(locale, async () => {
        const fresh = ctxOf(i);
        // Starting a command abandons a flow in progress, as on Telegram.
        if (fresh.kili.identityId) services.pending.clear(fresh.kili.identityId);
        await answer(i, fresh, await def.run(fresh, input)).catch(failed(i));
        // The server's own commands, not a person's drink logged there. After /moro, which may have made the group.
        if (fresh.guildId && (def.guildOnly || def.isPublic)) services.growth.groupUsed(services.groups.discordGroupId(fresh.guildId));
      }),
    );
    return json({ type: InteractionResponseType.DeferredChannelMessageWithSource, data: { flags: shared ? 0 : privately(i) } });
  }

  /** "Promillet" in a member's apps menu: their line of the server's listing, only for the person asking. */
  function memberCommand(i: Interaction): Response {
    const ctx = ctxOf(i);
    if (i.data?.name !== MEMBER_COMMAND_NAME || !ctx.guildId) return replyNow(i, D.guild_only);
    services.stats.recordCommand(MEMBER_COMMAND_NAME);
    const targetId = i.data.target_id ?? "";
    const target = i.data.resolved?.users?.[targetId];
    const name = target ? target.global_name || target.username : D.groups.server;
    enqueue(ctx.user.id, i, async () => {
      const fresh = ctxOf(i);
      await answer(i, fresh, await memberPermillesText(fresh, { id: targetId, name })).catch(failed(i));
    });
    return json({ type: InteractionResponseType.DeferredChannelMessageWithSource, data: { flags: EPHEMERAL } });
  }

  function commandInput(i: Interaction): CommandInput {
    let options = i.data?.options ?? [];
    let subcommand: string | undefined;
    if (options.length === 1 && options[0]!.type === 1) {
      subcommand = options[0]!.name;
      options = options[0]!.options ?? [];
    }
    const values: Record<string, OptionValue> = {};
    const attachments: Record<string, Attachment> = {};
    for (const o of options) {
      if (o.value === undefined) continue;
      values[o.name] = o.value;
      if (o.type === 11 && typeof o.value === "string") {
        const a = i.data?.resolved?.attachments?.[o.value];
        if (a) attachments[o.name] = a;
      }
    }
    return { options: values, attachments, subcommand };
  }

  // ---------- buttons and select menus ----------

  function component(i: Interaction): Response {
    const customId = i.data?.custom_id ?? "";
    const data = customId === SELECT_ID ? (i.data?.values?.[0] ?? "") : customId;
    const ctx = ctxOf(i);
    if (data === ACTIVITY_BUTTON) {
      // Discord opens the Activity for whoever pressed; the Activity checks the rest itself.
      if (!config.discord?.activity || !ctx.guildId) return replyNow(i, D.activity.unavailable);
      return json({ type: InteractionResponseType.LaunchActivity });
    }
    if (data.startsWith(CB_MENU)) {
      const node = data.slice(CB_MENU.length);
      const form = formFor(ctx, node);
      if (form) return json({ type: InteractionResponseType.Modal, data: formModal(node, form) });
      enqueue(ctx.user.id, i, async () => {
        const fresh = ctxOf(i);
        const view = await menuNode(fresh, node);
        await answer(i, fresh, view).catch(failed(i));
      });
    } else if (data.startsWith(CHART_PREFIX) || data.startsWith(DEMO_CHART_PREFIX)) {
      const demo = data.startsWith(DEMO_CHART_PREFIX);
      const page = Number.parseInt(data.slice(demo ? DEMO_CHART_PREFIX.length : CHART_PREFIX.length), 10) || 0;
      enqueue(ctx.user.id, i, async () => {
        const fresh = ctxOf(i);
        const now = services.deps.now();
        const reply = demo ? (fresh.kili.platform.admin ? await chartReply(demoChartSource(now), now, page, DEMO_CHART_PREFIX) : null) : await chartFor(fresh, page);
        if (reply) await api.editOriginal(i.token, viewMessage(reply, { image: reply.image, files: reply.files?.map((f) => f.name), legacy: legacyOf(i) }), reply.files).catch(failed(i));
      });
    }
    return json({ type: InteractionResponseType.DeferredMessageUpdate });
  }

  /** A menu button: the shared node, except where Discord does it its own way. */
  async function menuNode(ctx: DiscordCtx, data: string): Promise<Reply> {
    const { node } = routeNode(data);
    // Importing the original bot's files: an attachment to /tuo instead of a chat upload.
    if (node === "i" || node === "i:y") return { text: D.import.intro, keyboard: [] };
    return pressNode(ctx, data);
  }

  // ---------- modals ----------

  function modalSubmit(i: Interaction): Response {
    const customId = i.data?.custom_id ?? "";
    const ctx = ctxOf(i);
    const values: Record<string, string> = {};
    const files: Record<string, Attachment[]> = {};
    // Each top-level component is a Label holding one input (older modals: an action row of text inputs).
    for (const row of i.data?.components ?? []) {
      for (const c of row.components ?? (row.component ? [row.component] : [])) {
        if (typeof c.custom_id !== "string") continue;
        if (typeof c.value === "string") values[c.custom_id] = c.value;
        else if (typeof c.value === "boolean") values[c.custom_id] = c.value ? "y" : "n";
        else if (Array.isArray(c.values)) {
          values[c.custom_id] = c.values.join(",");
          files[c.custom_id] = c.values.map((id) => i.data?.resolved?.attachments?.[id]).filter((a): a is Attachment => !!a);
        } else values[c.custom_id] = "";
      }
    }
    // From a button: update that message. From a command (/tunnus): a new one, only for the person.
    const fromMessage = !!i.message;
    enqueue(ctx.user.id, i, async () => {
      const fresh = ctxOf(i);
      const view = customId.startsWith(FORM_PREFIX) ? await submitForm(fresh, customId.slice(FORM_PREFIX.length), { values, files }) : { text: S.error, keyboard: [] };
      await answer(i, fresh, view).catch(failed(i));
    });
    return json(
      fromMessage
        ? { type: InteractionResponseType.DeferredMessageUpdate }
        : { type: InteractionResponseType.DeferredChannelMessageWithSource, data: { flags: privately(i) } },
    );
  }

  // ---------- autocomplete (Telegram's inline mode) ----------

  function autocomplete(i: Interaction): Response {
    const choices = i.data?.name === "juoma" ? drinkChoices(ctxOf(i), i.data.options ?? []) : [];
    return json({ type: InteractionResponseType.ApplicationCommandAutocompleteResult, data: { choices } });
  }

  /**
   * Choices for /juoma: products as the inline mode ranks them (recent ones first, user-added
   * products too), each logging one amount when the query ends with one ("jallu 4 cl"); for the
   * amount option, the chosen product's servings.
   */
  function drinkChoices(ctx: DiscordCtx, options: Option[]) {
    const p = ctx.kili.profile;
    const { products, drinks, customProducts } = services;
    if (!p || !products.ready) return [];
    const focused = options.find((o) => o.focused);
    const value = typeof focused?.value === "string" ? focused.value.slice(0, 100) : "";
    const cut = (s: string) => (s.length <= 100 ? s : `${s.slice(0, 99)}…`);
    if (focused?.name === "maara") {
      const product = options.find((o) => o.name === "tuote")?.value;
      const drink = typeof product === "string" ? findDrink(ctx, product.split(":")[0] ?? "") : undefined;
      if (!drink) return [];
      return drink.servings.slice(0, 25).map((s) => ({ name: cut(servingButtonText(s)), value: s.key }));
    }
    const recent = drinks.recentProductIds(p.id, 10);
    const { query, litres } = splitAmount(value);
    const found = query ? products.search(query, 25, recent, customProducts.drinks()) : products.drinksFor(recent, 25);
    const choices: { name: string; value: string }[] = [];
    for (const d of found) {
      const title = `${emojiFor(d.product)} ${d.name}`;
      if (litres === undefined) {
        choices.push({ name: cut(`${title} · ${d.product.abv} %`), value: d.id });
        continue;
      }
      const r = customServing(d, litres);
      if ("serving" in r) choices.push({ name: cut(`${title} · ${r.serving.label}`), value: `${d.id}:${r.serving.key}` });
    }
    return choices.slice(0, 25);
  }

  // ---------- suspended accounts ----------

  function suspensionOf(userId: string) {
    const profile = services.accounts.byIdentity(services.identities.key({ platform: "discord", platformUserId: userId }));
    return profile ? services.restrictions.blocking(profile.id, "all") : null;
  }

  /** What a suspended account may still do (see src/bot/restricted.ts). */
  function suspensionExempt(i: Interaction): boolean {
    if (i.type === InteractionType.ApplicationCommand) return SUSPENSION_EXEMPT_COMMANDS.has(i.data?.name ?? "");
    if (i.type !== InteractionType.MessageComponent) return false;
    const data = i.data?.custom_id === SELECT_ID ? (i.data?.values?.[0] ?? "") : (i.data?.custom_id ?? "");
    return data.startsWith(CB_MENU) && SUSPENSION_EXEMPT_NODES.has(routeNode(data.slice(CB_MENU.length)).node);
  }

  // ---------- the endpoint ----------

  /** The body (at most `max` bytes) of a request Discord signed lately, or the refusal. */
  async function verified(req: Request, max: number): Promise<{ body: string; signature: string } | Response> {
    const signature = req.headers.get("x-signature-ed25519") ?? "";
    const timestamp = req.headers.get("x-signature-timestamp") ?? "";
    if (!/^[0-9a-f]{128}$/i.test(signature) || !/^\d{1,12}$/.test(timestamp)) return new Response("invalid request signature", { status: 401 });
    const body = await readText(req, max);
    if (body === null) return new Response("too big", { status: 413 });
    const valid = await verifyKey(body, signature, timestamp, publicKey).catch(() => false);
    if (!valid) return new Response("invalid request signature", { status: 401 });
    if (Math.abs(services.deps.now() / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_S) return new Response("stale request", { status: 401 });
    return { body, signature };
  }

  async function handle(req: Request): Promise<Response> {
    const checked = await verified(req, MAX_INTERACTION_BYTES);
    if (checked instanceof Response) return checked;
    const { body } = checked;
    const now = services.deps.now();

    let i: Interaction;
    try {
      i = JSON.parse(body) as Interaction;
    } catch {
      return new Response("bad request", { status: 400 });
    }
    if (i.type === InteractionType.Ping) return json({ type: InteractionResponseType.Pong });

    for (const [id, at] of seen) if (now - at > 15 * 60_000) seen.delete(id);
    if (seen.has(i.id)) return new Response("duplicate", { status: 409 });
    seen.set(i.id, now);

    const user = userOf(i);
    if (!user || user.bot || !/^\d{1,20}$/.test(user.id) || typeof i.token !== "string") return new Response("bad request", { status: 400 });
    const answered = async () => withLocale(localeFor(i, user), () => dispatch(i, user));
    return opts.load ? opts.load.timedAsync("discord", answered) : answered();
  }

  /**
   * The language an interaction is handled in (src/i18n.ts): Finnish for a press on a message
   * everyone on the server sees, the person's own otherwise. A command whose answer is public
   * switches to Finnish in command().
   */
  function localeFor(i: Interaction, user: DiscordUser): Locale {
    if (guildOf(i) && i.message && ((i.message.flags ?? 0) & EPHEMERAL) === 0) return DEFAULT_LOCALE;
    const identityId = services.identities.key({ platform: "discord", platformUserId: user.id });
    return personalLocale(services.accounts.byIdentity(identityId), identityId, services.deps.now());
  }

  function dispatch(i: Interaction, user: DiscordUser): Response {

    // A suspended account (an admin's restriction "all") gets only its data, the texts and deletion.
    const suspension = suspensionOf(user.id);
    if (suspension && !suspensionExempt(i)) {
      if (i.type === InteractionType.ApplicationCommandAutocomplete) return json({ type: InteractionResponseType.ApplicationCommandAutocompleteResult, data: { choices: [] } });
      return json({ type: InteractionResponseType.ChannelMessageWithSource, data: viewMessage(suspendedView(suspension), { flags: privately(i) }) });
    }
    if (i.type === InteractionType.ApplicationCommandAutocomplete) return autocomplete(i);
    if (limiter.hit(user.id) !== "ok") {
      const left = limiter.cooldownLeft(user.id);
      return replyNow(i, left > 0 ? cooldownText(left) : D.rate_limited);
    }
    switch (i.type) {
      case InteractionType.ApplicationCommand:
        return command(i);
      case InteractionType.MessageComponent:
        return component(i);
      case InteractionType.ModalSubmit:
        return modalSubmit(i);
      default:
        return new Response("unknown interaction", { status: 400 });
    }
  }

  // ---------- webhook events ----------

  /** Signatures of events handled lately: Discord sends an event again only when it got no 204. */
  const seenEvents = new Map<string, number>();
  const noContent = () => new Response(null, { status: 204 });

  /** POST /api/discord/events: Discord's webhook events, answered 204 at once. */
  async function handleEvent(req: Request): Promise<Response> {
    const checked = await verified(req, MAX_EVENT_BYTES);
    if (checked instanceof Response) return checked;
    let e: WebhookEvent;
    try {
      e = JSON.parse(checked.body) as WebhookEvent;
    } catch {
      return new Response("bad request", { status: 400 });
    }
    if (e.type === 0) return noContent(); // PING
    const now = services.deps.now();
    for (const [k, at] of seenEvents) if (now - at > 15 * 60_000) seenEvents.delete(k);
    if (seenEvents.has(checked.signature)) return noContent();
    seenEvents.set(checked.signature, now);
    const event = e.type === 1 ? e.event : undefined;
    if (event?.type === "APPLICATION_AUTHORIZED") {
      // Only how many: never who, nor which server.
      services.stats.recordCommand(event.data?.integration_type === ApplicationIntegrationType.UserInstall ? "discord_asennus_kayttaja" : "discord_asennus_palvelin");
    } else if (event?.type === "APPLICATION_DEAUTHORIZED") {
      const userId = event.data?.user?.id;
      if (typeof userId === "string" && /^\d{1,20}$/.test(userId)) {
        services.stats.recordCommand("discord_poisto");
        api.forgetDm(userId);
        // They took back what they gave the app, sign-in included.
        services.webSessions.revokeIdentity(services.identities.key({ platform: "discord", platformUserId: userId }));
      }
    }
    return noContent();
  }

  return {
    handle,
    handleEvent,
    /** Resolves when every queued interaction is done (tests, shutdown). */
    async idle() {
      while (queues.size > 0) await Promise.all([...queues.values()]);
    },
  };
}

/**
 * What an interaction was, for an error report: the command, the menu node or the form, never
 * the options typed or a button's argument (which can hold ids).
 */
export function interactionLabel(i: Interaction): string {
  const customId = i.data?.custom_id ?? "";
  const data = customId === SELECT_ID ? (i.data?.values?.[0] ?? "") : customId;
  switch (i.type) {
    case InteractionType.ApplicationCommand:
      return `/${i.data?.name ?? "?"}`;
    case InteractionType.MessageComponent:
      if (data.startsWith(CB_MENU)) return `menu ${routeNode(data.slice(CB_MENU.length)).node}`;
      if (data.startsWith(CHART_PREFIX) || data.startsWith(DEMO_CHART_PREFIX)) return "chart page";
      return "button";
    case InteractionType.ModalSubmit:
      return customId.startsWith(FORM_PREFIX) ? `form ${routeNode(customId.slice(FORM_PREFIX.length)).node}` : "form";
    default:
      return "interaction";
  }
}
