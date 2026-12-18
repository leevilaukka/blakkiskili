import type { Context } from "grammy";
import type { User } from "grammy/types";
import type { Config } from "../config.ts";
import type { Profile } from "../services/accounts.ts";
import type { IdentityRef } from "../services/identities.ts";
import type { ImportResult } from "../services/importer.ts";
import type { Services } from "../services/index.ts";
import { fmt, raw } from "../lib/format.ts";
import { PLATFORM_NAMES, S } from "../strings.ts";

export interface KiliFlavor {
  /**
   * Key of the sender's Telegram login (services/identities.ts); null for updates without a
   * human sender. Typed-input state (pending) is keyed by this, the account by profile.id.
   */
  identityId: string | null;
  profile: Profile | null;
  services: Services;
  config: Config;
  /** What the menus need from the chat platform the update came from (Telegram or Discord). */
  platform: PlatformHooks;
}

/**
 * The few things the menus (menu.ts) and typed-input steps (flows.ts) need from the platform, so
 * the Telegram bot and the Discord bot (src/discord/) can share them.
 */
export interface PlatformHooks {
  /** The sender's login, to register it; null for updates without a person. */
  ref: IdentityRef | null;
  /** The sender's names as the platform shows them (registration, "Päivitä nimi"); null without a person. */
  names: { name: string; fullName: string } | null;
  /** The sender is an admin (ADMIN_IDS). */
  admin: boolean;
  /** "Hae tuotteita" opens the platform's own as-you-type search (Telegram's inline mode). */
  inlineSearch: boolean;
  /**
   * "Web" opens the site inside the app, signed in (Telegram's Mini App, RUNBOOK §12), instead of
   * linking to it. Telegram allows such buttons only in private chats.
   */
  miniApp: boolean;
  /**
   * A link that opens a page of the site (`path`) in the platform's app, signed in: Telegram's
   * t.me/<bot>?startapp=… once the bot has a Main Mini App (shared/startapp.ts). Null where there
   * is none, or for a page that can't be linked; the caller links to the site instead.
   */
  appLink(path: string): string | null;
  /** Sends a message to every admin. Never throws. */
  notifyAdmins(html: string): Promise<void>;
  /** Registration finished: joins groups that were waiting for it; returns what to say (HTML), or "". */
  joinWaitingGroups(accountId: string): Promise<string>;
  /** The original bot's CSV files (Asetukset → Lataa tiedot). */
  sendLegacyExport(): Promise<unknown>;
}

export type BotContext = Context & { kili: KiliFlavor };

/** What the shared views need: the services and the platform, not grammY's context. */
export interface MenuCtx {
  kili: KiliFlavor;
}

/** Name shown in group listings, same rule as the original: @username, else full name. */
export function displayName(from: User): string {
  if (from.username) return from.username;
  return [from.first_name, from.last_name].filter(Boolean).join(" ");
}

/** Telegram first + last name, used in charts (the original bot's graphs show this). */
export function fullName(from: User): string {
  return [from.first_name, from.last_name].filter(Boolean).join(" ");
}

export const isPrivate = (ctx: Context) => ctx.chat?.type === "private";

/** Whether the sender is in ADMIN_IDS. */
export const isAdmin = (ctx: BotContext) => !!ctx.from && ctx.kili.config.adminIds.includes(ctx.from.id);

/** Numbers used in the retention sentence and the warning message. */
export function retentionParams(config: Config) {
  return {
    months: Math.round(config.inactivity.deleteAfterDays / 30.44),
    warn_days: config.inactivity.warnDaysBefore,
  };
}

/** The retention sentence, or nothing when inactive accounts are kept forever. */
export function retentionText(config: Config) {
  return raw(config.inactivity.deleteAfterDays > 0 ? fmt(S.retention, retentionParams(config)) : "");
}

/** The website paragraph of the privacy text, or nothing when the website is off. */
export function webPrivacyText(config: Config) {
  if (!config.web.enabled) return raw("");
  const t = S.privacy_logins;
  const auth = config.auth ?? { passkeys: false, local: false };
  const oidc = (["google", "microsoft"] as const).filter((p) => auth[p]);
  const methods = [
    t.methods.telegram,
    ...(auth.discord ? [t.methods.discord] : []),
    ...oidc.map((p) => t.methods[p]),
    ...(auth.github ? [t.methods.github] : []),
    ...(auth.passkeys ? [t.methods.passkey] : []),
  ];
  // "Telegramilla, Googlella" + " tai botin /web-linkillä" in the text itself.
  let logins = "";
  if (oidc.length) {
    logins += fmt(t.oidc, {
      providers: oidc.map((p) => t.methods[p]).join(" tai "),
      providers_subject: oidc.map((p) => PLATFORM_NAMES[p]).join(" tai "),
    });
  }
  if (auth.discord) logins += t.discord;
  if (auth.github) logins += t.github;
  if (auth.passkeys) logins += t.passkey;
  if (oidc.length || auth.discord || auth.github || auth.passkeys) {
    const days = config.inactivity.deleteAfterDays;
    // The Discord bot DMs the warning to a Discord login; Discord sign-in alone can't.
    const chat_logins = config.discord ? t.chat_logins.both : t.chat_logins.telegram;
    logins += days > 0 ? fmt(t.account, { days, chat_logins }) : t.account_forever;
  }
  if (auth.local) logins += t.local;
  const cast = config.web.castAppId ? S.privacy_cast : "";
  return raw(fmt(S.privacy_web, { methods: methods.join(", "), logins: raw(logins) }) + cast);
}

/** The privacy text's Discord paragraph, or nothing when the Discord bot is off. */
export function discordPrivacyText(config: Config) {
  if (!config.discord) return raw("");
  return raw(
    fmt(S.privacy_discord, {
      user_install: raw(config.discord.userInstall ? S.privacy_discord_user_install : ""),
      activity: raw(config.discord.activity ? S.privacy_discord_activity : ""),
    }),
  );
}

/** Who the controller is (MAINTAINER, required in production), and the email and Telegram contacts when set. */
export function controllerText(config: Config) {
  const t = S.privacy_controller;
  const handle = config.maintainerTelegram ? `@${config.maintainerTelegram}` : undefined;
  const email = config.maintainerEmail;
  const emailOnly = email ? fmt(t.contact_email, { email }) : "";
  if (!config.maintainer) return raw((handle ? fmt(t.named, { who: handle }) : t.unnamed) + emailOnly);
  const contact = email && handle ? fmt(t.contact_both, { email, handle }) : handle ? fmt(t.contact, { handle }) : emailOnly;
  return raw(fmt(t.named, { who: config.maintainer }) + contact);
}

/** The privacy text (bot help and the website's /privacy page), with the configured retention and contact details. */
export function privacyHtml(config: Config): string {
  return fmt(`${S.help.privacy.text}${S.help.privacy.command_usage}`, {
    controller: controllerText(config),
    retention: retentionText(config),
    calibration: raw(S.privacy_calibration),
    discord: discordPrivacyText(config),
    web: webPrivacyText(config),
  });
}

/**
 * The bots' privacy text while the website is on: the key points, and a link to the whole text
 * on /privacy (privacyHtml), which can grow without fitting in a message.
 */
export function privacySummaryHtml(config: Config): string {
  return fmt(S.help.privacy.summary, { controller: controllerText(config), retention: retentionText(config), url: `${config.web.origin}/privacy` });
}

/**
 * The whole privacy text in pages of at most `max` characters, split between paragraphs (for the
 * bots while the website is off, when there is no page to link to).
 */
export function privacyPages(config: Config, max: number): string[] {
  const pages: string[] = [];
  for (const paragraph of privacyHtml(config).split("\n\n")) {
    const last = pages.length - 1;
    if (last >= 0 && pages[last]!.length + 2 + paragraph.length <= max) pages[last] += `\n\n${paragraph}`;
    else pages.push(paragraph);
  }
  return pages;
}

/**
 * The texts of the website's help, terms and privacy pages (Telegram HTML, plus <h2> lines for
 * the help page's sections): the bot's own texts, so the two can't drift apart.
 */
export function docsHtml(config: Config): Record<"help" | "terms" | "privacy", string> {
  const { help } = S;
  const extras = contactExtras(config);
  const faq = [
    ["Juominen", help.faq.juominen.text],
    ["Ryhmät", help.faq.ryhmat.text + (config.web.enabled ? help.faq.ryhmat.web : "")],
    ["Koodi", fmt(help.faq.koodi.text, extras)],
  ] as const;
  return {
    help: [
      help.web_note,
      `<h2>Yleistä</h2>\n${help.general.text}`,
      ...faq.map(([title, text]) => `<h2>FAQ: ${title}</h2>\n${text}`),
      `<h2>Tietoa</h2>\n${fmt(S.about, extras).replace(/\n+Käyttöehdot: \/terms\s*$/, "")}`,
    ].join("\n\n"),
    terms: termsHtml(config).replace(/^<b>Käyttöehdot<\/b>\n+/, ""),
    privacy: privacyHtml(config),
  };
}

/** The reply to one imported CSV file. */
export function importResultText(r: ImportResult): string {
  if (!r.ok) return S.import[r.reason];
  switch (r.kind) {
    case "user":
      return r.created ? S.import.user_created : S.import.user_updated;
    case "drinks":
      return fmt(S.import.drinks, { inserted: r.inserted, duplicates: r.duplicates, invalid: r.invalid });
    case "groups":
      return fmt(S.import.groups, { groups: r.groups });
  }
}

/** Terms of service with the configured retention policy. */
export function termsHtml(config: Config): string {
  return fmt(S.terms, { retention: retentionText(config), where: config.web.enabled ? fmt(" ja verkkosivulla {url}", { url: `${config.web.origin}/terms` }) : "" });
}

/**
 * Optional maintainer/source/version sentences appended to /about and help texts: {source},
 * {version} and {maintainer}.
 */
/** " Versio: abc1234." with the short hash linked to the commit when its page is known. */
export function versionText(config: Config): string {
  const v = config.version;
  if (!v) return "";
  const short = v.commit.slice(0, 7);
  return v.url
    ? fmt(' Versio: <a href="{url}">{short}</a>.', { url: v.url, short })
    : fmt(" Versio: <code>{short}</code>.", { short });
}

export function contactExtras(config: Config) {
  const name = config.maintainer;
  const handle = config.maintainerTelegram ? `@${config.maintainerTelegram}` : undefined;
  const who = name && handle ? fmt("{name} ({handle})", { name, handle }) : fmt("{x}", { x: name ?? handle ?? "" });
  return {
    source: raw(config.sourceUrl ? fmt(" Lähdekoodi: {url}.", { url: config.sourceUrl }) : ""),
    version: raw(versionText(config)),
    maintainer: raw(
      !who
        ? ""
        : handle
          ? `\n\nYlläpitäjä: ${who}. Kysymykset, ideat ja bugiraportit voi lähettää suoraan Telegramissa.`
          : `\n\nYlläpitäjä: ${who}.`,
    ),
  };
}
