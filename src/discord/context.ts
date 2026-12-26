// The Discord bot's per-interaction context: the same `kili` the Telegram bot's handlers get
// (services, config, the sender's account), with Discord's PlatformHooks, so the shared menus and
// typed-input steps (src/bot/menu.ts, flows.ts) run unchanged.

import type { RawFile } from "@discordjs/rest";
import type { MenuCtx } from "../bot/context.ts";
import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import { exportLinkView, tooManyExportsText } from "../bot/ui.ts";
import { S } from "../strings.ts";
import { D } from "../strings.ts";
import { currentLocale } from "../i18n.ts";
import type { DiscordApi, DiscordMessage } from "./api.ts";
import { htmlMessage } from "./components.ts";
import type { GuildMembers } from "./groups.ts";

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}

/** Photo plumbing for /viivakoodi kuva:, replaceable in tests (as the Telegram bot's BarcodeIO). */
export interface DiscordBarcodeIO {
  download(url: string): Promise<Uint8Array>;
  decode(image: Uint8Array): Promise<string | null>;
}

/** What every interaction's handling shares. */
export interface DiscordDeps {
  config: Config;
  services: Services;
  api: DiscordApi;
  members: GuildMembers;
  barcodeIO: DiscordBarcodeIO;
  notifyAdmins(html: string): Promise<void>;
  /** Identity keys of the logins in ADMIN_IDS (Telegram ids and discord:<id>). */
  adminKeys: ReadonlySet<string>;
}

export interface DiscordCtx extends MenuCtx {
  user: DiscordUser;
  /**
   * The server the interaction came from, if the app is on it; null in DMs, group DMs and on
   * servers where only the person has the app (installed to their account).
   */
  guildId: string | null;
  /** Messages to send after the answer (e.g. the CSV files of "Lataa tiedot"). */
  followUps: { message: DiscordMessage; files?: RawFile[] }[];
  deps: DiscordDeps;
}

/** The account's Telegram id, for the original bot's file formats; null without a Telegram login. */
export function telegramIdOf(services: Services, accountId: string): number | null {
  const contact = services.identities.contacts(accountId).find((c) => c.platform === "telegram");
  const id = Number(contact?.address);
  return contact && Number.isSafeInteger(id) ? id : null;
}

/** The original bot's CSV files of the account: a link to them with the website on, else the zip; or why there are none. */
export async function legacyExport(ctx: DiscordCtx): Promise<{ html: string; files: RawFile[] }> {
  const { profile, services } = ctx.kili;
  if (!profile) return { html: D.user404, files: [] };
  const telegramId = telegramIdOf(services, profile.id);
  if (telegramId === null) return { html: D.data_no_telegram, files: [] };
  if (ctx.kili.config.web.enabled) return { html: exportLinkView(ctx, profile, "csv").text, files: [] };
  const archive = await services.exports.csvZip(profile.id, telegramId);
  if (archive === "too_many") return { html: tooManyExportsText(), files: [] };
  if (!archive) return { html: S.commands.data_none, files: [] };
  return {
    html: S.commands.data_reply,
    files: [{ name: archive.filename, data: archive.data, contentType: "application/zip" }],
  };
}

/**
 * Resolves the sender's account and builds the context. The login's Discord names are kept up to
 * date for the server's group (Identities.setNames); the account's own change with
 * them only if it follows Discord (Profile.nameFollows). /tunnus and "Päivitä nimi" take Discord's for it.
 * `privateFlags`: the flags of an answer only for the person here (EPHEMERAL except in the bot's DM).
 */
export function discordContext(deps: DiscordDeps, user: DiscordUser, guildId: string | null, privateFlags = 0): DiscordCtx {
  const { services, config } = deps;
  const ref = { platform: "discord", platformUserId: user.id } as const;
  const identityId = services.identities.key(ref);
  const profile = services.accounts.byIdentity(identityId);
  const names = { name: user.username, fullName: user.global_name || user.username };
  if (profile) {
    services.accounts.touch(profile.id);
    services.identities.ensureContact(ref);
    services.identities.setNames(identityId, names.name, names.fullName);
  }
  // As on the website: an admin login on the account, and this login belongs to it.
  const admin = deps.adminKeys.has(identityId) || (!!profile && services.identities.list(profile.id).some((i) => deps.adminKeys.has(i.id)));
  const ctx: DiscordCtx = {
    user,
    guildId,
    followUps: [],
    deps,
    kili: {
      identityId,
      profile,
      services,
      config,
      // Built inside the interaction's withLocale (bot.ts localeFor).
      locale: currentLocale(),
      platform: {
        ref,
        names,
        admin,
        inlineSearch: false,
        miniApp: false,
        appLink: () => null,
        notifyAdmins: deps.notifyAdmins,
        // Telegram's /moro only (bot/moro.ts): nothing waits for registration here.
        joinWaitingGroups: async () => "",
        sendLegacyExport: async () => {
          const out = await legacyExport(ctx);
          const files = out.files.length ? out.files : undefined;
          ctx.followUps.push({ message: htmlMessage(out.html, [], { flags: privateFlags, files: files?.map((f) => f.name) }), files });
          return out.files.length > 0;
        },
      },
    },
  };
  return ctx;
}
