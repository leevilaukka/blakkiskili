import type { Context } from "grammy";
import type { User } from "grammy/types";
import type { Config } from "../config.ts";
import type { Profile } from "../services/accounts.ts";
import type { IdentityRef } from "../services/identities.ts";
import type { ImportResult, ZipImportResult } from "../services/importer.ts";
import type { Services } from "../services/index.ts";
import { escapeHtml, fmt, raw } from "../lib/format.ts";
import { HOUR_MS, MINUTE_MS } from "../lib/units.ts";
import { PLATFORM_NAMES, S } from "../strings.ts";
import { CHANGELOG, commitUrl, type ChangelogPost } from "../changelog.ts";
import { currentLocale, INTL_LOCALES, LOCALES, withLocale, type Locale } from "../i18n.ts";
import type { DocPage } from "../../shared/api.ts";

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
  /**
   * The language the update is handled in (src/i18n.ts, set with withLocale around the handling);
   * for code that runs outside it, such as the error handler.
   */
  locale: Locale;
  /**
   * When the message being handled reached Telegram, if the bot got it only later (it was down):
   * a drink typed in it is dated then. Undefined otherwise, for button presses (they carry no
   * time) and on Discord (nothing waits there).
   */
  sentAt?: number;
}

/** Telegram keeps updates for the bot for a day; anything older isn't a message that waited. */
const WAITED_MAX_MS = 25 * HOUR_MS;

/** KiliFlavor.sentAt from a message's `date` (seconds). Under a minute is no wait: now is more exact. */
export function waitedSince(date: number | undefined, now: number): number | undefined {
  if (date === undefined) return undefined;
  const waited = now - date * 1000;
  return waited >= MINUTE_MS && waited <= WAITED_MAX_MS ? date * 1000 : undefined;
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
      providers: oidc.map((p) => t.methods[p]).join(t.or),
      providers_subject: oidc.map((p) => PLATFORM_NAMES[p]).join(t.or),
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
  return raw(fmt(S.privacy_web, { methods: methods.join(", "), logins: raw(logins), events: config.groupEvents ? S.privacy_group_events : "" }) + cast);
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
 * The texts of the website's help, terms, privacy and changelog pages (Telegram HTML, plus <h2> lines for
 * the help page's and the changelog's sections): the bot's own texts, so the two can't drift apart. Help opens with the
 * site's own part, for someone who has never used the bot, and what is true of both.
 */
export function docsHtml(config: Config): Record<DocPage, string> {
  const { help } = S;
  const extras = contactExtras(config);
  const faq = [
    [help.faq.ryhmat.title, help.faq.ryhmat.text + (config.web.enabled ? help.faq.ryhmat.web : "")],
    [help.faq.koodi.title, fmt(help.faq.koodi.text, extras)],
  ] as const;
  return {
    help: [
      `<h2>${help.site.title}</h2>\n${help.site.text}`,
      `<h2>${help.faq.juominen.title}</h2>\n${help.faq.juominen.text}`,
      `<h2>${help.bot_title}</h2>\n${help.web_note}\n\n${help.general.text}${help.faq.juominen.bot}${config.web.enabled ? help.faq.juominen.web : ""}`,
      ...faq.map(([title, text]) => `<h2>${title}</h2>\n${text}`),
      // The about text ends with a pointer to /terms, which the site links in its own footer.
      `<h2>${help.about_title}</h2>\n${fmt(S.about, extras).replace(/\n+[^\n]*: \/terms\s*$/, "")}`,
    ].join("\n\n"),
    terms: termsHtml(config).replace(/^<b>[^<]*<\/b>\n+/, ""),
    privacy: privacyHtml(config),
    changelog: `${S.changelog.intro}\n\n${CHANGELOG.map((post) => `<h2>${changelogDate(post)}</h2>\n${changelogItems(post, config, true)}`).join("\n\n")}`,
  };
}

/** A post's day in the language in force, e.g. "29. joulukuuta 2026". */
const changelogDate = (post: ChangelogPost) =>
  new Date(`${post.date}T12:00:00Z`).toLocaleDateString(INTL_LOCALES[currentLocale()], { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * An item's markdown as Telegram HTML: [text](https://…), [text](/page) for a page of the site, and
 * **bold**. A page's link is only its text without a site (`origin` null).
 */
export const changelogMarkdown = (text: string, origin: string | null) =>
  escapeHtml(text)
    .replace(/\[([^\[\]]+)\]\((https?:\/\/[^\s()"]+|\/[^\s()"]*)\)/g, (_all, label: string, target: string) => {
      const url = target.startsWith("/") ? origin && origin + target : target;
      return url ? `<a href="${url}">${label}</a>` : label;
    })
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");

/** A post's items as a list (Telegram HTML), with links to their commits when `commits`. */
const changelogItems = (post: ChangelogPost, config: Config, commits: boolean) =>
  post.items
    .map((item) => {
      const links = commits ? (item.commits ?? []).map((hash) => fmt('<a href="{url}">{short}</a>', { url: commitUrl(hash), short: hash.slice(0, 7) })) : [];
      return fmt("- <b>{kind}:</b> {text}", { kind: S.changelog.kinds[item.kind], text: raw(changelogMarkdown(item[currentLocale()], config.web.enabled ? config.web.origin : null)) }) + (links.length ? ` (${links.join(", ")})` : "");
    })
    .join("\n");

/**
 * The bots' "what's new": the newest posts that fit in `max` characters (at least one), without the
 * commit links, which are on the website's /changelog, linked at the end when the site is on.
 */
export function changelogText(config: Config, max: number, posts: readonly ChangelogPost[] = CHANGELOG): string {
  const more = config.web.enabled ? fmt(S.changelog.more, { url: `${config.web.origin}/changelog` }) : "";
  // Tags don't count, as in Telegram's own limit: links must not push posts out.
  const visible = (html: string) => html.length - (html.match(/<[^>]*>/g) ?? []).join("").length;
  let text = "";
  for (const post of posts) {
    const next = `${text ? "\n\n" : ""}<b>${changelogDate(post)}</b>\n${changelogItems(post, config, false)}`;
    if (text && visible(text + next + more) > max) break;
    text += next;
  }
  return text + more;
}

/** docsHtml in each language, for the website's pages. */
export const docsByLocale = (config: Config): Record<Locale, Record<DocPage, string>> =>
  Object.fromEntries(LOCALES.map((l) => [l, withLocale(l, () => docsHtml(config))])) as Record<Locale, ReturnType<typeof docsHtml>>;

/** The reply to one imported CSV file. */
export function zipImportText(r: ZipImportResult): string {
  return r.ok ? r.files.map((f) => importResultText(f.result)).join("\n") : S.import[r.reason];
}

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
  return fmt(S.terms, { retention: retentionText(config), where: config.web.enabled ? fmt(S.terms_where, { url: `${config.web.origin}/terms` }) : "" });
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
  return v.url ? fmt(S.contact.version_link, { url: v.url, short }) : fmt(S.contact.version_code, { short });
}

export function contactExtras(config: Config) {
  const name = config.maintainer;
  const handle = config.maintainerTelegram ? `@${config.maintainerTelegram}` : undefined;
  const who = name && handle ? fmt("{name} ({handle})", { name, handle }) : fmt("{x}", { x: name ?? handle ?? "" });
  return {
    source: raw(config.sourceUrl ? fmt(S.contact.source, { url: config.sourceUrl }) : ""),
    version: raw(versionText(config)),
    maintainer: raw(!who ? "" : fmt(handle ? S.contact.maintainer_telegram : S.contact.maintainer, { who: raw(who) })),
  };
}
