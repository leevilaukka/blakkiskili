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
import { contactExtras, importResultText, zipImportText, termsHtml } from "../bot/context.ts";
import { anonymityView, barcodeView, customAmountView, drankText, findDrink, juoView, logServing, productView, registerStartView, renderNode, searchResultsView, startView } from "../bot/menu.ts";
import { groupListingText } from "../bot/grouplisting.ts";
import { exportLinkView, tooManyExportsText, type View } from "../bot/ui.ts";
import type { Config } from "../config.ts";
import { KALJA033, KALJA05 } from "../lib/catalog.ts";
import { normalizeEan } from "../lib/ean.ts";
import { escapeHtml, fmt, num, raw } from "../lib/format.ts";
import { customServing, parseAmount, resolveServing } from "../lib/servings.ts";
import { describeError } from "../lib/redact.ts";
import type { Profile } from "../services/accounts.ts";
import { D, DISCORD_STRINGS, S } from "../strings.ts";
import { currentLocale } from "../i18n.ts";
import { MAX_DOWNLOAD_BYTES } from "./api.ts";
import { isZip } from "../services/importer.ts";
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
  /** In Finnish, English and Swedish: Discord shows the one of the person's language (commandPayload). */
  description: string;
  en: string;
  sv: string;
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
  /** In Finnish, English and Swedish: Discord shows the one of the person's language (commandPayload), /komennot the interaction's. */
  description: string;
  en: string;
  sv: string;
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
export async function chartReply(source: ChartSource | null, now: number, page: number, prefix = CHART_PREFIX): Promise<Reply | null> {
  const result = await chartImage(source, now, page);
  if (!result) return null;
  const go = (to: number) => ({ text: "", callback_data: `${prefix}${(to + result.pages) % result.pages}` });
  const keyboard =
    result.pages > 1
      ? [[{ ...go(result.page - 1), text: S.chart.prev }, { ...go(result.page), text: result.label }, { ...go(result.page + 1), text: S.chart.next }]]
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
    return withActivity(ctx, group, (await chartReply(source, now, page)) ?? text(S.commands.kuvaaja_empty));
  }
  if (!ctx.kili.profile) return text(D.user404);
  source = personalChartSource(ctx.kili.services, ctx.kili.profile);
  return (await chartReply(source, now, page)) ?? text(S.commands.kuvaaja_empty);
}

/** /yhteenveto on a server: the server's group's night, the chart in the embed. */
async function recapFor(ctx: DiscordCtx): Promise<Reply> {
  const group = await serverGroup(ctx, ctx.guildId!);
  const r = await nightRecap(ctx, group.id, group.name);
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

/** /tuo tiedosto: a CSV export, one file or a zip of them. Needs the account's Telegram login. */
async function importCommand(ctx: DiscordCtx, p: Profile, input: CommandInput): Promise<Reply> {
  const file = input.attachments.tiedosto;
  if (!file) return text(D.import.intro);
  const { services } = ctx.kili;
  const telegramId = telegramIdOf(services, p.id);
  if (telegramId === null) return text(D.import.no_telegram);
  if (file.size > MAX_DOWNLOAD_BYTES) return text(S.import.too_big);
  let bytes: Uint8Array;
  try {
    bytes = await ctx.deps.api.download(file.url);
  } catch (e) {
    console.error("Import download failed:", describeError(e));
    return text(S.error);
  }
  if (isZip(bytes)) return text(zipImportText(await services.importer.importZip(bytes, telegramId, p.name)));
  return text(importResultText(await services.importer.import(new TextDecoder().decode(bytes), telegramId, p.name)));
}

/** The /yhdista texts say "Telegram-tili"; here it is this Discord account. */
const asDiscord = (html: string) => html.replaceAll(D.telegram_account, D.discord_account);

const O = ApplicationCommandOptionType;

export const DISCORD_COMMANDS: DiscordCommand[] = [
  { name: "start", description: "Bläkkiskili-valikko", en: "Bläkkiskili menu", sv: "Bläkkiskili-meny", needsUser: false, run: (ctx) => startView(ctx) },
  { name: "promillet", description: "näytä sinun tai ryhmän promillet", en: "show your or the group's permilles", sv: "visa din eller gruppens promille", needsUser: false, isPublic: onServer, run: listing("permilles") },
  { name: "annokset", description: "näytä ryhmän veressä olevat annokset", en: "show the standard drinks in the group's blood", sv: "visa alkoholportionerna i gruppens blod", needsUser: false, isPublic: onServer, run: listing("standardDrinks") },
  { name: "kuvaaja", description: "promillekuvaaja: 24 h + ennuste", en: "permille chart: 24 h + forecast", sv: "promillediagram: 24 h + prognos", needsUser: false, isPublic: onServer, run: (ctx) => chartFor(ctx, 0) },
  { name: "yhteenveto", description: "illan yhteenveto: kuvaaja, juomat ja vilkkain tunti", en: "the night's summary: chart, drinks and busiest hour", sv: "kvällens sammanfattning: diagram, drycker och livligaste timme", guildOnly: true, needsUser: false, isPublic: onServer, run: recapFor },
  {
    name: "moro",
    description: "liity ryhmän listauksiin", en: "join the group's lists", sv: "gå med i gruppens listor",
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
    description: "poistu ryhmän listauksista", en: "leave the group's lists", sv: "lämna gruppens listor",
    guildOnly: true,
    needsUser: true,
    run: async (ctx) => {
      const group = await serverGroup(ctx, ctx.guildId!);
      if (!ctx.kili.services.groups.leaveGroup(ctx.kili.profile!.id, group.id)) return text(fmt(D.groups.poistu_not_member, { chat_title: group.name }));
      return text(fmt(S.commands.poistu, { chat_title: group.name }));
    },
  },
  { name: "nimeton", description: "näy ryhmien näyttölinkeissä nimettömänä tai ei lainkaan", en: "appear anonymously on groups' screen links, or not at all", sv: "visas anonymt i gruppernas skärmlänkar, eller inte alls", needsUser: true, enabled: (c) => c.web.enabled, run: (ctx) => anonymityView(ctx, ctx.kili.profile!) },
  {
    name: "stats",
    description: "kulutustilastot juomina", en: "consumption stats in drinks", sv: "konsumtionsstatistik i drycker",
    options: [{ name: "paivat", description: "montako päivää taaksepäin", en: "how many days back", sv: "hur många dagar bakåt", type: O.Integer, min_value: 1, max_value: 3650 }],
    needsUser: false,
    isPublic: onServer,
    run: stats("count"),
  },
  {
    name: "stats2",
    description: "kulutustilastot annoksina", en: "consumption stats in standard drinks", sv: "konsumtionsstatistik i portioner",
    options: [{ name: "paivat", description: "montako päivää taaksepäin", en: "how many days back", sv: "hur många dagar bakåt", type: O.Integer, min_value: 1, max_value: 3650 }],
    needsUser: false,
    isPublic: onServer,
    run: stats("grams"),
  },
  {
    name: "juoma",
    description: "lisää juoma", en: "add a drink", sv: "lägg till en dryck",
    options: [
      { name: "tuote", description: "hae Alkon valikoimasta, esim. karhu tai jallu 4 cl", en: "search Alko's range, e.g. karhu or jallu 4 cl", sv: "sök i Alkos sortiment, t.ex. karhu eller jallu 4 cl", type: O.String, autocomplete: true, max_length: 100 },
      { name: "maara", description: "määrä, esim. 33 cl", en: "amount, e.g. 33 cl", sv: "mängd, t.ex. 33 cl", type: O.String, autocomplete: true, max_length: 30 },
    ],
    needsUser: true,
    run: (ctx, input) => drinkCommand(ctx, ctx.kili.profile!, input),
  },
  { name: "kalja033", description: "pikanäppäin 0.33l 4.7% oluelle", en: "shortcut for a 0.33l 4.7% beer", sv: "genväg för en öl på 0.33l 4.7%", needsUser: true, run: (ctx) => text(drinkShortcutText(ctx, ctx.kili.profile!, KALJA033)) },
  { name: "kalja05", description: "pikanäppäin 0.5l 4.7% oluelle", en: "shortcut for a 0.5l 4.7% beer", sv: "genväg för en öl på 0.5l 4.7%", needsUser: true, run: (ctx) => text(drinkShortcutText(ctx, ctx.kili.profile!, KALJA05)) },
  { name: "jalkikellotus", description: "kellota unohtuneet juomat", en: "log forgotten drinks", sv: "logga glömda drycker", needsUser: true, form: "jk", run: (ctx) => renderNode(ctx, "j") },
  { name: "laatta", description: "poista viimeisin juoma", en: "remove your latest drink", sv: "ta bort din senaste dryck", needsUser: true, run: (ctx) => renderNode(ctx, "ju") },
  {
    name: "viivakoodi",
    description: "hae juoma viivakoodilla", en: "find a drink by its barcode", sv: "hitta en dryck med streckkoden",
    options: [
      { name: "numero", description: "viivakoodin numerot", en: "the barcode's digits", sv: "streckkodens siffror", type: O.String, max_length: 20 },
      { name: "kuva", description: "kuva viivakoodista", en: "a photo of the barcode", sv: "en bild av streckkoden", type: O.Attachment },
    ],
    needsUser: true,
    // Without options, a form with both: the number or a photo.
    form: "vk",
    run: barcodeCommand,
  },
  { name: "tunnus", description: "luo tai päivitä tunnus", en: "create or update your account", sv: "skapa eller uppdatera ditt konto", needsUser: false, form: "r", run: (ctx) => registerStartView(ctx) },
  {
    name: "tuo",
    description: "tuo tiedot vanhasta Bläkkisvuohesta", en: "import data from the old Bläkkisvuohi", sv: "importera data från den gamla Bläkkisvuohi",
    options: [{ name: "tiedosto", description: "zip-paketti, user.csv, drinks.csv tai groups.csv", en: "a zip, user.csv, drinks.csv or groups.csv", sv: "en zip-fil, user.csv, drinks.csv eller groups.csv", type: O.Attachment }],
    needsUser: true,
    run: (ctx, input) => importCommand(ctx, ctx.kili.profile!, input),
  },
  {
    name: "data",
    description: "lataa vanhat CSV-tiedostot zip-pakettina", en: "download the old CSV files as a zip", sv: "ladda ner de gamla CSV-filerna som zip",
    needsUser: false,
    run: async (ctx) => {
      const out = await legacyExport(ctx);
      return { ...text(out.html), files: out.files };
    },
  },
  {
    name: "tiedot",
    description: "lataa kaikki tallennetut tietosi", en: "download all your stored data", sv: "ladda ner alla dina lagrade uppgifter",
    needsUser: false,
    run: async (ctx) => {
      const { profile, services, config } = ctx.kili;
      if (profile && config.web.enabled) return exportLinkView(ctx, profile, "all");
      const archive = profile ? await services.exports.gdprZip(profile.id) : null;
      if (archive === "too_many") return text(tooManyExportsText());
      if (!archive) return text(S.commands.data_none);
      return { ...text(S.commands.gdpr_reply), files: [{ name: "blakkiskili-tiedot.zip", data: archive, contentType: "application/zip" }] };
    },
  },
  {
    name: "yhdista",
    description: "yhdistä tunnus toisesta palvelusta koodilla", en: "link an account from another service with a code", sv: "koppla ihop ett konto från en annan tjänst med en kod",
    options: [{ name: "koodi", description: "yhdistämiskoodi, esim. ABCD-EFGH", en: "link code, e.g. ABCD-EFGH", sv: "kopplingskod, t.ex. ABCD-EFGH", type: O.String, max_length: 20 }],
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
    description: "kirjaudu verkkosivulle tai avaa ryhmän sivu", en: "sign in to the website or open the group's page", sv: "logga in på webbplatsen eller öppna gruppens sida",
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
    description: "alkometrin lukema arvion rinnalle, esim. 0,45", en: "a breathalyzer reading beside the estimate, e.g. 0.45", sv: "ett alkometervärde vid sidan av uppskattningen, t.ex. 0,45",
    options: [{ name: "lukema", description: "esim. 0,45 tai 0,45 klo 23.10, tai oma / kokeile / oletus", en: "e.g. 0.45 or 0.45 23:10, or own / try / default", sv: "t.ex. 0,45 eller 0,45 kl. 23.10, eller own / try / default", type: O.String, max_length: 40 }],
    needsUser: true,
    run: (ctx, input) => text(measurementText(ctx, ctx.kili.profile!, typeof input.options.lukema === "string" ? input.options.lukema : "")),
  },
  { name: "whoami", description: "näytä omat tietosi", en: "show your details", sv: "visa dina uppgifter", needsUser: true, run: (ctx) => text(whoamiText(ctx.kili.profile!)) },
  { name: "help", description: "ohjeet", en: "help", sv: "hjälp", needsUser: false, run: () => text(D.help) },
  {
    name: "komennot",
    description: "kaikki komennot", en: "all commands", sv: "alla kommandon",
    needsUser: false,
    run: (ctx) =>
      text(
        `${S.commands.list_title}\n\n` +
          DISCORD_COMMANDS.filter((c) => c.name !== "admin" && (c.enabled?.(ctx.kili.config) ?? true))
            .map((c) => `/${c.name} - ${escapeHtml(currentLocale() === "en" ? c.en : currentLocale() === "sv" ? c.sv : c.description)}`)
            .join("\n"),
      ),
  },
  { name: "terms", description: "käyttöehdot", en: "terms of use", sv: "användarvillkor", needsUser: false, run: (ctx) => text(termsHtml(ctx.kili.config)) },
  { name: "about", description: "tietoa botista", en: "about the bot", sv: "om boten", needsUser: false, run: (ctx) => text(fmt(S.about, contactExtras(ctx.kili.config))) },
  {
    name: "admin",
    description: "ylläpito (admin)", en: "administration (admin)", sv: "administration (admin)",
    options: [
      { name: "stats", description: "botin tilastot", en: "bot statistics", sv: "botens statistik", type: O.Subcommand },
      { name: "kuvaaja", description: "kuvaajan sivutuksen esimerkki", en: "chart paging example", sv: "exempel på diagramsidor", type: O.Subcommand },
    ],
    needsUser: false,
    run: async (ctx, input) => {
      if (!ctx.kili.platform.admin) return text(S.unauthorized);
      if (input.subcommand === "kuvaaja") {
        const now = ctx.kili.services.deps.now();
        return (await chartReply(demoChartSource(now), now, 0, DEMO_CHART_PREFIX)) ?? text(S.commands.kuvaaja_empty);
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
  description_localizations: {
    "en-US": "The group's permille chart for the voice channel",
    "en-GB": "The group's permille chart for the voice channel",
    "sv-SE": "Gruppens promillediagram för röstkanalen",
  },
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
  // Interactions carry this name whatever the person's language.
  name: DISCORD_STRINGS.fi.member.command,
  name_localizations: {
    "en-US": DISCORD_STRINGS.en.member.command,
    "en-GB": DISCORD_STRINGS.en.member.command,
    "sv-SE": DISCORD_STRINGS.sv.member.command,
  },
  type: ApplicationCommandType.User,
  integration_types: [ApplicationIntegrationType.GuildInstall],
  contexts: [InteractionContextType.Guild],
};

/**
 * A command's or option's description: Finnish by default, so the bot's existing (Finnish) users
 * see no change, English for English clients and Swedish for Swedish ones. As on Telegram, other
 * languages get Finnish.
 */
const describedIn = (c: { description: string; en: string; sv: string }) => ({
  description: c.description.slice(0, 100),
  description_localizations: { "en-US": c.en.slice(0, 100), "en-GB": c.en.slice(0, 100), "sv-SE": c.sv.slice(0, 100) },
});

const optionPayload = ({ description, en, sv, options, ...rest }: Option): Record<string, unknown> => ({
  ...rest,
  ...describedIn({ description, en, sv }),
  ...(options ? { options: options.map(optionPayload) } : {}),
});

/** The commands as Discord registers them (PUT /applications/{app}/commands). */
export function commandPayload(config: Config): RESTPutAPIApplicationCommandsJSONBody {
  const userInstall = config.discord?.userInstall ?? false;
  const commands: RESTPutAPIApplicationCommandsJSONBody = DISCORD_COMMANDS.filter((c) => c.enabled?.(config) ?? true).map((c) => {
    // Installed to a person's account, the commands that need the server's group aren't offered.
    const personal = userInstall && !c.guildOnly;
    return {
      name: c.name,
      // Finnish by default, English and Swedish for those clients (src/i18n.ts platformLocale).
      ...describedIn(c),
      type: ApplicationCommandType.ChatInput,
      integration_types: personal ? [ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall] : [ApplicationIntegrationType.GuildInstall],
      contexts: c.guildOnly
        ? [InteractionContextType.Guild]
        : personal
          ? [InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel]
          : [InteractionContextType.Guild, InteractionContextType.BotDM],
      ...(c.options ? { options: c.options.map(optionPayload) as never } : {}),
    };
  });
  commands.push(MEMBER_COMMAND);
  // A bulk overwrite without the Entry Point is refused once the application has Activities on.
  return config.discord?.activity ? [...commands, ENTRY_POINT_COMMAND] : commands;
}
