// The Discord bot's slash commands: the Telegram bot's commands (src/bot/commands.ts), same names
// and descriptions, with options where Telegram takes typed arguments. docs/discord-parity.md
// lists what each one does here compared with Telegram.
//
// On a server, answers are ephemeral (only the person sees them), except the group listings
// and a joining /moro, which are public as they are in Telegram groups. In a DM they are ordinary messages.
//
// With DISCORD_USER_INSTALL, a person can also add the app to their own account: then the commands
// that don't need the server's group work on any server and in group DMs, always only for them.
// `ctx.guildId` is set only where the app itself is on the server (bot.ts guildOf), so there a
// server without the bot is like a DM: personal answers, no group.

import type { RawFile } from "@discordjs/rest";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
  EntryPointCommandHandlerType,
  InteractionContextType,
  type RESTPutAPIApplicationCommandsJSONBody,
} from "discord-api-types/v10";
import {
  adminStatsText,
  chartImage,
  demoChartSource,
  drinkShortcutText,
  groupChartSource,
  groupListingText,
  groupPageText,
  groupStatsText,
  measurementText,
  nightRecap,
  personalChartSource,
  personalStatsText,
  personalSummaryText,
  redeemLinkCodeText,
  webLoginText,
  whoamiText,
  type ChartSource,
} from "../bot/commands.ts";
import { contactExtras, importResultText, termsHtml } from "../bot/context.ts";
import { anonymityView, barcodeView, customAmountView, drankText, findDrink, juoView, logServing, productView, renderNode, searchResultsView, startView } from "../bot/menu.ts";
import type { View } from "../bot/ui.ts";
import type { Config } from "../config.ts";
import { KALJA033, KALJA05 } from "../lib/catalog.ts";
import { normalizeEan } from "../lib/ean.ts";
import { escapeHtml, fmt, num, raw } from "../lib/format.ts";
import { customServing, parseAmount, resolveServing } from "../lib/servings.ts";
import { zip } from "../lib/zip.ts";
import { describeError } from "../lib/redact.ts";
import type { Profile } from "../services/accounts.ts";
import { D, S } from "../strings.ts";
import { MAX_DOWNLOAD_BYTES } from "./api.ts";
import { legacyExport, telegramIdOf, type DiscordCtx } from "./context.ts";

/** custom_id of the button that launches the Activity (LAUNCH_ACTIVITY), on a server's listings. */
export const ACTIVITY_BUTTON = "act";

/** Callback prefixes of the /kuvaaja page buttons (the Telegram bot's). */
export const CHART_PREFIX = "kg:";
export const DEMO_CHART_PREFIX = "kd:";

/** An option value as Discord sends it. */
export type OptionValue = string | number | boolean;

export interface Attachment {
  id: string;
  url: string;
  filename: string;
  size: number;
  content_type?: string;
}

export interface CommandInput {
  options: Record<string, OptionValue>;
  /** The resolved attachment of each attachment option, by option name. */
  attachments: Record<string, Attachment>;
  subcommand?: string;
}

/** What a command answers: a view, maybe with files (an image named in `image` goes into the embed). */
export interface Reply extends View {
  files?: RawFile[];
  image?: string;
}

type Option = {
  name: string;
  description: string;
  type: ApplicationCommandOptionType;
  required?: boolean;
  autocomplete?: boolean;
  min_value?: number;
  max_value?: number;
  max_length?: number;
  options?: Option[];
};

export interface DiscordCommand {
  name: string;
  description: string;
  options?: Option[];
  /** Only on a server (Telegram's group scope). */
  guildOnly?: boolean;
  needsUser: boolean;
  enabled?: (config: Config) => boolean;
  /** Answer publicly (group listings and a joining /moro on a server); otherwise only for the person (bot.ts `privately`). */
  isPublic?: (ctx: DiscordCtx) => boolean;
  /** A button's data whose form opens instead of an answer when no options are given (/tunnus, /jalkikellotus, /viivakoodi). */
  form?: string;
  run: (ctx: DiscordCtx, input: CommandInput) => Promise<Reply> | Reply;
}

const text = (html: string): Reply => ({ text: html, keyboard: [] });
const onServer = (ctx: DiscordCtx) => ctx.guildId !== null;

/**
 * The server's group (src/discord/groups.ts), after taking out those who have left the server. Like
 * a Telegram chat's, it may not exist yet: then nobody has said /moro there and the lists are empty.
 */
export async function serverGroup(ctx: DiscordCtx, guildId: string): Promise<{ id: string; name: string; exists: boolean }> {
  const { groups } = ctx.kili.services;
  const id = groups.discordGroupId(guildId);
  const info = groups.get(id);
  if (info) {
    ctx.deps.members.markPresent(guildId, ctx.user.id);
    await ctx.deps.members.sync(id, guildId);
  }
  return { id, name: info?.name ?? (await ctx.deps.api.guildName(guildId)) ?? D.groups.server, exists: !!info };
}

/**
 * The "Avaa näyttö" row under a server's listings: launches the Activity (the group's screen) for
 * whoever presses it. Only with DISCORD_ACTIVITY and once the server has a group, which the
 * Activity shows.
 */
export function activityRow(ctx: DiscordCtx, group: { exists: boolean }): Reply["keyboard"] {
  if (!ctx.kili.config.discord?.activity || !ctx.guildId || !group.exists) return [];
  return [[{ text: D.activity.open, callback_data: ACTIVITY_BUTTON }]];
}

/** The server's listings with the Activity's button under them. */
const withActivity = (ctx: DiscordCtx, group: { exists: boolean }, reply: Reply): Reply => ({ ...reply, keyboard: [...reply.keyboard, ...activityRow(ctx, group)] });

/** A chart page as a reply: the PNG in the embed and ‹ › buttons when there are more pages. */
export function chartReply(source: ChartSource | null, now: number, page: number, prefix = CHART_PREFIX): Reply | null {
  const result = chartImage(source, now, page);
  if (!result) return null;
  const go = (to: number) => ({ text: "", callback_data: `${prefix}${(to + result.pages) % result.pages}` });
  const keyboard =
    result.pages > 1
      ? [[{ ...go(result.page - 1), text: "‹ Edellinen" }, { ...go(result.page), text: result.label }, { ...go(result.page + 1), text: "Seuraava ›" }]]
      : [];
  return { text: result.caption, keyboard, files: [{ name: "kuvaaja.png", data: result.png, contentType: "image/png" }], image: "kuvaaja.png" };
}

/** The chart of a /kuvaaja answer (and its page buttons): the server's group, or your own. */
export async function chartFor(ctx: DiscordCtx, page: number): Promise<Reply> {
  const now = ctx.kili.services.deps.now();
  let source: ChartSource | null = null;
  if (ctx.guildId) {
    const group = await serverGroup(ctx, ctx.guildId);
    source = groupChartSource(ctx.kili.services, group.id, group.name);
    return withActivity(ctx, group, chartReply(source, now, page) ?? text(S.commands.kuvaaja_empty));
  }
  if (!ctx.kili.profile) return text(D.user404);
  source = personalChartSource(ctx.kili.services, ctx.kili.profile);
  return chartReply(source, now, page) ?? text(S.commands.kuvaaja_empty);
}

/** /yhteenveto on a server: the server's group's night, the chart in the embed. */
async function recapFor(ctx: DiscordCtx): Promise<Reply> {
  const group = await serverGroup(ctx, ctx.guildId!);
  const r = nightRecap(ctx, group.id, group.name);
  if (!r.png) return withActivity(ctx, group, text(r.text));
  return withActivity(ctx, group, { text: r.text, keyboard: [], files: [{ name: "yhteenveto.png", data: r.png, contentType: "image/png" }], image: "yhteenveto.png" });
}

/**
 * "Promillet" in a member's apps menu on a server: that member's line of the server's /promillet,
 * only for the person asking. It shows nothing the public listing doesn't: the same name (the
 * server's: their Discord names) and numbers, and nothing for someone not in the group.
 */
export async function memberPermillesText(ctx: DiscordCtx, target: { id: string; name: string }): Promise<Reply> {
  if (!ctx.guildId) return text(D.guild_only);
  const { groups, identities, accounts } = ctx.kili.services;
  const group = await serverGroup(ctx, ctx.guildId);
  if (!group.exists) return text(D.member.no_group);
  const account = /^\d{1,20}$/.test(target.id) ? accounts.byIdentity(identities.key({ platform: "discord", platformUserId: target.id })) : null;
  const status = account ? groups.statusesOf(group.id).find((s) => s.userId === account.id) : undefined;
  if (!status) return text(fmt(D.member.not_member, { name: target.name, chat_title: group.name }));
  const line = fmt(S.commands.promillet_item, { name: status.name, permilles: num(status.permilles), std12h: num(status.std12h), std24h: num(status.std24h) });
  return withActivity(ctx, group, text(fmt(D.member.permilles, { chat_title: group.name, line: raw(line) })));
}

const listing = (kind: "permilles" | "standardDrinks") => async (ctx: DiscordCtx) => {
  if (ctx.guildId) {
    const group = await serverGroup(ctx, ctx.guildId);
    return withActivity(ctx, group, text(groupListingText(ctx, group.id, group.name, kind)));
  }
  return text(ctx.kili.profile ? personalSummaryText(ctx, ctx.kili.profile) : D.user404);
};

const stats = (metric: "count" | "grams") => async (ctx: DiscordCtx, input: CommandInput) => {
  const days = typeof input.options.paivat === "number" ? input.options.paivat : undefined;
  if (ctx.guildId) {
    const group = await serverGroup(ctx, ctx.guildId);
    return text(groupStatsText(ctx, group.id, metric, days));
  }
  return text(ctx.kili.profile ? personalStatsText(ctx, ctx.kili.profile, days) : D.user404);
};

/** /juoma tuote: maara: — an autocompleted product ("id" or "id:serving"), or free text to search. */
function drinkCommand(ctx: DiscordCtx, p: Profile, input: CommandInput): Reply {
  const product = typeof input.options.tuote === "string" ? input.options.tuote.trim().slice(0, 100) : "";
  const amount = typeof input.options.maara === "string" ? input.options.maara.trim().slice(0, 30) : "";
  if (!product) return juoView(ctx, p);
  const { products } = ctx.kili.services;
  const [id, key] = product.split(":");
  const drink = id ? findDrink(ctx, id) : undefined;
  if (!drink) {
    if (!products.ready) return juoView(ctx, p, S.search.inline_unavailable);
    return searchResultsView(ctx, p, amount ? `${product} ${amount}` : product);
  }
  ctx.kili.services.stats.recordFeature("search", "discord", "chosen"); // picked from the autocomplete
  const servingKey = key ?? amount;
  if (!servingKey) return productView(ctx, drink.id);
  let serving = resolveServing(drink, servingKey);
  if (!serving) {
    const litres = parseAmount(servingKey);
    const r = litres === null ? ({ error: "invalid" } as const) : customServing(drink, litres);
    if ("error" in r) return customAmountView(drink, r.error === "too_much" ? fmt(S.search.custom_too_much, { q: servingKey }) : S.search.custom_invalid);
    serving = r.serving;
  }
  return juoView(ctx, p, drankText(ctx, p, logServing(ctx, p, drink, serving)));
}

/** /viivakoodi numero: kuva: */
const barcodeCommand = (ctx: DiscordCtx, input: CommandInput) =>
  barcodeLookup(ctx, typeof input.options.numero === "string" ? input.options.numero : "", input.attachments.kuva);

/** A typed barcode, or else a photo of one (/viivakoodi's options or its form), looked up like Telegram's. */
export async function barcodeLookup(ctx: DiscordCtx, typed: string, photo: Attachment | undefined): Promise<Reply> {
  const { barcodes, products } = ctx.kili.services;
  if (!barcodes.enabled && !products.enabled) return text(S.barcode.off);
  if (typed.trim()) return barcodeView(ctx, typed.trim());
  if (!photo) return text(D.barcode.usage);
  if (!photo.content_type?.startsWith("image/")) return text(D.barcode.not_image);
  if (photo.size > MAX_DOWNLOAD_BYTES) return text(S.import.too_big);
  let ean: string | null;
  try {
    ean = await ctx.deps.barcodeIO.decode(await ctx.deps.barcodeIO.download(photo.url));
  } catch (e) {
    console.error("Barcode photo failed:", describeError(e));
    return text(S.barcode.photo_failed);
  }
  if (!ean || !normalizeEan(ean)) return text(S.barcode.no_code_in_photo);
  return barcodeView(ctx, ean);
}

/** /tuo tiedosto: one of the original bot's CSV files. Needs the account's Telegram login. */
async function importCommand(ctx: DiscordCtx, p: Profile, input: CommandInput): Promise<Reply> {
  const file = input.attachments.tiedosto;
  if (!file) return text(D.import.intro);
  const { services } = ctx.kili;
  const telegramId = telegramIdOf(services, p.id);
  if (telegramId === null) return text(D.import.no_telegram);
  if (file.size > MAX_DOWNLOAD_BYTES) return text(S.import.too_big);
  let csv: string;
  try {
    csv = new TextDecoder().decode(await ctx.deps.api.download(file.url));
  } catch (e) {
    console.error("Import download failed:", describeError(e));
    return text(S.error);
  }
  return text(importResultText(services.importer.import(csv, telegramId, p.name)));
}

/** The /yhdista texts say "Telegram-tili"; here it is this Discord account. */
const asDiscord = (html: string) => html.replaceAll("Telegram-tili", "Discord-tili");

const O = ApplicationCommandOptionType;

export const DISCORD_COMMANDS: DiscordCommand[] = [
  { name: "start", description: "Bläkkiskili-valikko", needsUser: false, run: (ctx) => startView(ctx) },
  { name: "promillet", description: "näytä sinun tai ryhmän promillet", needsUser: false, isPublic: onServer, run: listing("permilles") },
  { name: "annokset", description: "näytä ryhmän veressä olevat annokset", needsUser: false, isPublic: onServer, run: listing("standardDrinks") },
  { name: "kuvaaja", description: "promillekuvaaja: 24 h + ennuste", needsUser: false, isPublic: onServer, run: (ctx) => chartFor(ctx, 0) },
  { name: "yhteenveto", description: "illan yhteenveto: kuvaaja, juomat ja vilkkain tunti", guildOnly: true, needsUser: false, isPublic: onServer, run: recapFor },
  {
    name: "moro",
    description: "liity ryhmän listauksiin",
    guildOnly: true,
    needsUser: true,
    // Joining is announced; "you already are in" is only for the person.
    isPublic: (ctx) => onServer(ctx) && !ctx.kili.services.groups.isMemberOf(ctx.kili.profile!.id, ctx.kili.services.groups.discordGroupId(ctx.guildId!)),
    run: async (ctx) => {
      // As in Telegram: the first /moro makes the server's group, and each one refreshes its name.
      const { groups } = ctx.kili.services;
      const guildId = ctx.guildId!;
      const joined = groups.joinDiscord(ctx.kili.profile!.id, guildId, await ctx.deps.api.guildName(guildId));
      ctx.deps.members.markPresent(guildId, ctx.user.id);
      const name = groups.get(groups.discordGroupId(guildId))?.name ?? D.groups.server;
      return text(fmt(joined ? S.commands.moro : D.groups.moro_already, { chat_title: name }));
    },
  },
  {
    name: "poistu",
    description: "poistu ryhmän listauksista",
    guildOnly: true,
    needsUser: true,
    run: async (ctx) => {
      const group = await serverGroup(ctx, ctx.guildId!);
      if (!ctx.kili.services.groups.leaveGroup(ctx.kili.profile!.id, group.id)) return text(fmt(D.groups.poistu_not_member, { chat_title: group.name }));
      return text(fmt(S.commands.poistu, { chat_title: group.name }));
    },
  },
  { name: "nimeton", description: "näy ryhmien näyttölinkeissä nimettömänä tai ei lainkaan", needsUser: true, enabled: (c) => c.web.enabled, run: (ctx) => anonymityView(ctx, ctx.kili.profile!) },
  {
    name: "stats",
    description: "kulutustilastot juomina",
    options: [{ name: "paivat", description: "montako päivää taaksepäin", type: O.Integer, min_value: 1, max_value: 3650 }],
    needsUser: false,
    isPublic: onServer,
    run: stats("count"),
  },
  {
    name: "stats2",
    description: "kulutustilastot annoksina",
    options: [{ name: "paivat", description: "montako päivää taaksepäin", type: O.Integer, min_value: 1, max_value: 3650 }],
    needsUser: false,
    isPublic: onServer,
    run: stats("grams"),
  },
  {
    name: "juoma",
    description: "lisää juoma",
    options: [
      { name: "tuote", description: "hae Alkon valikoimasta, esim. karhu tai jallu 4 cl", type: O.String, autocomplete: true, max_length: 100 },
      { name: "maara", description: "määrä, esim. 33 cl", type: O.String, autocomplete: true, max_length: 30 },
    ],
    needsUser: true,
    run: (ctx, input) => drinkCommand(ctx, ctx.kili.profile!, input),
  },
  { name: "kalja033", description: "pikanäppäin 0.33l 4.7% oluelle", needsUser: true, run: (ctx) => text(drinkShortcutText(ctx, ctx.kili.profile!, KALJA033)) },
  { name: "kalja05", description: "pikanäppäin 0.5l 4.7% oluelle", needsUser: true, run: (ctx) => text(drinkShortcutText(ctx, ctx.kili.profile!, KALJA05)) },
  { name: "jalkikellotus", description: "kellota unohtuneet juomat", needsUser: true, form: "jk", run: (ctx) => renderNode(ctx, "j") },
  { name: "laatta", description: "poista viimeisin juoma", needsUser: true, run: (ctx) => renderNode(ctx, "ju") },
  {
    name: "viivakoodi",
    description: "hae juoma viivakoodilla",
    options: [
      { name: "numero", description: "viivakoodin numerot", type: O.String, max_length: 20 },
      { name: "kuva", description: "kuva viivakoodista", type: O.Attachment },
    ],
    needsUser: true,
    // Without options, a form with both: the number or a photo.
    form: "vk",
    run: barcodeCommand,
  },
  { name: "tunnus", description: "luo tai päivitä tunnus", needsUser: false, form: "r", run: (ctx) => startView(ctx) },
  {
    name: "tuo",
    description: "tuo tiedot vanhasta Bläkkisvuohesta",
    options: [{ name: "tiedosto", description: "user.csv, drinks.csv tai groups.csv", type: O.Attachment }],
    needsUser: true,
    run: (ctx, input) => importCommand(ctx, ctx.kili.profile!, input),
  },
  {
    name: "data",
    description: "lataa vanhat CSV-tiedostot",
    needsUser: false,
    run: (ctx) => {
      const out = legacyExport(ctx);
      return { ...text(out.html), files: out.files };
    },
  },
  {
    name: "tiedot",
    description: "lataa kaikki tallennetut tietosi",
    needsUser: false,
    run: (ctx) => {
      const { profile, services } = ctx.kili;
      const file = profile ? services.accounts.exportGdpr(profile.id) : null;
      if (!file) return text(S.commands.data_none);
      const archive = zip([{ name: file.filename, data: file.json }], services.deps.now());
      return { ...text(S.commands.gdpr_reply), files: [{ name: "blakkiskili-tiedot.zip", data: archive, contentType: "application/zip" }] };
    },
  },
  {
    name: "yhdista",
    description: "yhdistä tunnus toisesta palvelusta koodilla",
    options: [{ name: "koodi", description: "yhdistämiskoodi, esim. ABCD-EFGH", type: O.String, max_length: 20 }],
    needsUser: false,
    enabled: (c) => c.accountLinking,
    run: (ctx, input) => {
      const code = typeof input.options.koodi === "string" ? input.options.koodi : "";
      if (!code.trim()) return text(D.yhdista_usage);
      return text(asDiscord(redeemLinkCodeText(ctx, ctx.kili.platform.ref!, code)));
    },
  },
  {
    name: "web",
    description: "kirjaudu verkkosivulle tai avaa ryhmän sivu",
    needsUser: true,
    enabled: (c) => c.web.enabled,
    run: async (ctx) => {
      const p = ctx.kili.profile!;
      const group = ctx.guildId ? await serverGroup(ctx, ctx.guildId) : null;
      return text(group ? groupPageText(ctx, p, group.id, group.name) : webLoginText(ctx, p));
    },
  },
  {
    name: "mittaus",
    description: "alkometrin lukema arvion rinnalle, esim. 0,45",
    options: [{ name: "lukema", description: "esim. 0,45 tai 0,45 klo 23.10, tai oma / kokeile / oletus", type: O.String, max_length: 40 }],
    needsUser: true,
    run: (ctx, input) => text(measurementText(ctx, ctx.kili.profile!, typeof input.options.lukema === "string" ? input.options.lukema : "")),
  },
  { name: "whoami", description: "näytä omat tietosi", needsUser: true, run: (ctx) => text(whoamiText(ctx.kili.profile!)) },
  { name: "help", description: "ohjeet", needsUser: false, run: () => text(D.help) },
  {
    name: "komennot",
    description: "kaikki komennot",
    needsUser: false,
    run: (ctx) =>
      text(
        "<b>Komennot</b>\n\n" +
          DISCORD_COMMANDS.filter((c) => c.name !== "admin" && (c.enabled?.(ctx.kili.config) ?? true))
            .map((c) => `/${c.name} - ${escapeHtml(c.description)}`)
            .join("\n"),
      ),
  },
  { name: "terms", description: "käyttöehdot", needsUser: false, run: (ctx) => text(termsHtml(ctx.kili.config)) },
  { name: "about", description: "tietoa botista", needsUser: false, run: (ctx) => text(fmt(S.about, contactExtras(ctx.kili.config))) },
  {
    name: "admin",
    description: "ylläpito (admin)",
    options: [
      { name: "stats", description: "botin tilastot", type: O.Subcommand },
      { name: "kuvaaja", description: "kuvaajan sivutuksen esimerkki", type: O.Subcommand },
    ],
    needsUser: false,
    run: (ctx, input) => {
      if (!ctx.kili.platform.admin) return text(S.unauthorized);
      if (input.subcommand === "kuvaaja") {
        const now = ctx.kili.services.deps.now();
        return chartReply(demoChartSource(now), now, 0, DEMO_CHART_PREFIX) ?? text(S.commands.kuvaaja_empty);
      }
      return text(adminStatsText(ctx));
    },
  },
];

/**
 * The Activity's Entry Point command (with DISCORD_ACTIVITY): Discord itself launches the Activity
 * (handler 2, DISCORD_LAUNCH_ACTIVITY), so no interaction reaches the bot. Servers only, since only
 * a server can be linked to a group.
 */
export const ENTRY_POINT_COMMAND: RESTPutAPIApplicationCommandsJSONBody[number] = {
  name: "näyttö",
  description: "Ryhmän promillekuvaaja äänikanavalle",
  type: ApplicationCommandType.PrimaryEntryPoint,
  handler: EntryPointCommandHandlerType.DiscordLaunchActivity,
  integration_types: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild],
};

/**
 * "Promillet" in a member's apps menu (a user command): that member's line of the server's
 * listing. Servers with the app only, as the group is the server's.
 */
export const MEMBER_COMMAND: RESTPutAPIApplicationCommandsJSONBody[number] = {
  name: D.member.command,
  type: ApplicationCommandType.User,
  integration_types: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild],
};

/** The commands as Discord registers them (PUT /applications/{app}/commands). */
export function commandPayload(config: Config): RESTPutAPIApplicationCommandsJSONBody {
  const userInstall = config.discord?.userInstall ?? false;
  const commands: RESTPutAPIApplicationCommandsJSONBody = DISCORD_COMMANDS.filter((c) => c.enabled?.(config) ?? true).map((c) => {
    // Installed to a person's account, the commands that need the server's group aren't offered.
    const personal = userInstall && !c.guildOnly;
    return {
      name: c.name,
      description: c.description.slice(0, 100),
      type: ApplicationCommandType.ChatInput,
      integration_types: personal ? [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall] : [ApplicationIntegrationType.GuildInstall],
      contexts: c.guildOnly
        ? [InteractionContextType.Guild]
        : personal
          ? [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]
          : [InteractionContextType.Guild, InteractionContextType.BotDM],
      ...(c.options ? { options: c.options as never } : {}),
    };
  });
  commands.push(MEMBER_COMMAND);
  // A bulk overwrite without the Entry Point is refused once the application has Activities on.
  return config.discord?.activity ? [...commands, ENTRY_POINT_COMMAND] : commands;
}
