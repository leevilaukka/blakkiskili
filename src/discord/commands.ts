// The Discord bot's slash commands: the Telegram bot's commands (src/bot/commands.ts), same names
// and descriptions, with options where Telegram takes typed arguments. docs/discord-parity.md
// lists what each one does here compared with Telegram.
//
// Answers are ephemeral (only the person sees them), except the group listings on a server,
// which are public as they are in Telegram groups.

import type { RawFile } from "@discordjs/rest";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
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
import { escapeHtml, fmt } from "../lib/format.ts";
import { customServing, parseAmount, resolveServing } from "../lib/servings.ts";
import { zip } from "../lib/zip.ts";
import { describeError } from "../lib/redact.ts";
import type { Profile } from "../services/accounts.ts";
import { D, S } from "../strings.ts";
import { MAX_DOWNLOAD_BYTES } from "./api.ts";
import { canManageGuild } from "./groups.ts";
import { legacyExport, telegramIdOf, type DiscordCtx } from "./context.ts";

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
  /** Answer publicly (group listings on a server); ephemeral otherwise. */
  isPublic?: (ctx: DiscordCtx) => boolean;
  /** A button's data whose form opens instead of an answer (/tunnus, /jalkikellotus). */
  form?: string;
  run: (ctx: DiscordCtx, input: CommandInput) => Promise<Reply> | Reply;
}

const text = (html: string): Reply => ({ text: html, keyboard: [] });
const onServer = (ctx: DiscordCtx) => ctx.guildId !== null;

/** The web group linked to the interaction's server, after taking out those who left the server. */
export async function linkedGroup(ctx: DiscordCtx): Promise<{ id: string; name: string } | null> {
  if (!ctx.guildId) return null;
  const { groups } = ctx.kili.services;
  const id = groups.byGuild(ctx.guildId);
  if (!id) return null;
  ctx.deps.members.markPresent(ctx.guildId, ctx.user.id);
  await ctx.deps.members.sync(id, ctx.guildId);
  return { id, name: groups.get(id)?.name ?? "Ryhmä" };
}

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
  if (onServer(ctx)) {
    const group = await linkedGroup(ctx);
    if (!group) return text(D.groups.not_linked);
    source = groupChartSource(ctx, group.id, group.name);
  } else if (ctx.kili.profile) {
    source = personalChartSource(ctx, ctx.kili.profile);
  } else return text(D.user404);
  return chartReply(source, now, page) ?? text(S.commands.kuvaaja_empty);
}

const listing = (kind: "permilles" | "standardDrinks") => async (ctx: DiscordCtx) => {
  if (onServer(ctx)) {
    const group = await linkedGroup(ctx);
    return text(group ? groupListingText(ctx, group.id, group.name, kind) : D.groups.not_linked);
  }
  return text(ctx.kili.profile ? personalSummaryText(ctx, ctx.kili.profile) : D.user404);
};

const stats = (metric: "count" | "grams") => async (ctx: DiscordCtx, input: CommandInput) => {
  const days = typeof input.options.paivat === "number" ? input.options.paivat : undefined;
  if (onServer(ctx)) {
    const group = await linkedGroup(ctx);
    return text(group ? groupStatsText(ctx, group.id, metric, days) : D.groups.not_linked);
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
async function barcodeCommand(ctx: DiscordCtx, input: CommandInput): Promise<Reply> {
  const { barcodes, products } = ctx.kili.services;
  if (!barcodes.enabled && !products.enabled) return text(S.barcode.off);
  const typed = typeof input.options.numero === "string" ? input.options.numero : "";
  if (typed) return barcodeView(ctx, typed);
  const photo = input.attachments.kuva;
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

async function linkGuild(ctx: DiscordCtx, input: CommandInput): Promise<Reply> {
  const t = D.groups;
  if (!ctx.kili.config.web.enabled) return text(t.no_web);
  if (!canManageGuild(ctx.permissions)) return text(t.need_manage);
  const code = typeof input.options.koodi === "string" ? input.options.koodi : "";
  const { groups } = ctx.kili.services;
  const name = await ctx.deps.api.guildName(ctx.guildId!);
  const r = groups.redeemDiscordCode(code, ctx.guildId!, name);
  if (!r.ok) return text(t[r.reason]);
  return text(fmt(t.linked, { name: groups.get(r.groupId)?.name ?? "" }));
}

function unlinkGuild(ctx: DiscordCtx): Reply {
  const t = D.groups;
  if (!canManageGuild(ctx.permissions)) return text(t.need_manage);
  const { groups } = ctx.kili.services;
  const id = groups.byGuild(ctx.guildId!);
  if (!id || !groups.unlinkDiscord(id)) return text(t.not_linked_short);
  return text(fmt(t.unlinked, { name: groups.get(id)?.name ?? "" }));
}

const O = ApplicationCommandOptionType;

export const DISCORD_COMMANDS: DiscordCommand[] = [
  { name: "start", description: "Bläkkiskili-valikko", needsUser: false, run: (ctx) => startView(ctx) },
  { name: "promillet", description: "näytä sinun tai ryhmän promillet", needsUser: false, isPublic: onServer, run: listing("permilles") },
  { name: "annokset", description: "näytä ryhmän veressä olevat annokset", needsUser: false, isPublic: onServer, run: listing("standardDrinks") },
  { name: "kuvaaja", description: "promillekuvaaja: 24 h + ennuste", needsUser: false, isPublic: onServer, run: (ctx) => chartFor(ctx, 0) },
  {
    name: "moro",
    description: "liity ryhmän listauksiin",
    guildOnly: true,
    needsUser: true,
    run: async (ctx, _input) => {
      const group = await linkedGroup(ctx);
      if (!group) return text(D.groups.not_linked);
      const r = ctx.kili.services.groups.joinViaDiscord(ctx.kili.profile!.id, group.id);
      if (!r.ok) return text(fmt(r.reason === "full" ? D.groups.full : D.groups.moro_already, { chat_title: group.name }));
      return text(fmt(S.commands.moro, { chat_title: group.name }));
    },
  },
  {
    name: "poistu",
    description: "poistu ryhmän listauksista",
    guildOnly: true,
    needsUser: true,
    run: async (ctx) => {
      const group = await linkedGroup(ctx);
      if (!group) return text(D.groups.not_linked);
      if (!ctx.kili.services.groups.leaveGroup(ctx.kili.profile!.id, group.id)) return text(fmt(D.groups.poistu_not_member, { chat_title: group.name }));
      return text(fmt(S.commands.poistu, { chat_title: group.name }));
    },
  },
  { name: "nimeton", description: "näy ryhmien näyttölinkeissä nimettömänä", needsUser: true, enabled: (c) => c.web.enabled, run: (ctx) => anonymityView(ctx, ctx.kili.profile!) },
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
      const group = onServer(ctx) ? await linkedGroup(ctx) : null;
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
    name: "yhdista-ryhma",
    description: "yhdistä palvelin Bläkkiskili-ryhmään koodilla",
    options: [{ name: "koodi", description: "ryhmän sivulla luotu koodi", type: O.String, required: true, max_length: 20 }],
    guildOnly: true,
    needsUser: false,
    enabled: (c) => c.web.enabled,
    run: linkGuild,
  },
  { name: "irrota-ryhma", description: "irrota palvelin Bläkkiskili-ryhmästä", guildOnly: true, needsUser: false, enabled: (c) => c.web.enabled, run: unlinkGuild },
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

/** The commands as Discord registers them (PUT /applications/{app}/commands). */
export function commandPayload(config: Config): RESTPutAPIApplicationCommandsJSONBody {
  return DISCORD_COMMANDS.filter((c) => c.enabled?.(config) ?? true).map((c) => ({
    name: c.name,
    description: c.description.slice(0, 100),
    type: ApplicationCommandType.ChatInput,
    integration_types: [ApplicationIntegrationType.GuildInstall],
    contexts: c.guildOnly ? [InteractionContextType.Guild] : [InteractionContextType.Guild, InteractionContextType.BotDM],
    ...(c.options ? { options: c.options as never } : {}),
  }));
}
