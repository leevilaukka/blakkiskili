// Asetukset: body data, names, language, announcements, groups' screens, old drinks, linked logins
// and deleting the account.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import { SCREEN_PRESENCES } from "../../../shared/api.ts";
import { isOldDrinksMonths, OLD_DRINKS_MONTHS, type OldDrinksCounts, type OldDrinksMonths } from "../../../shared/olddrinks.ts";
import { currentLocale, isLocale, type Locale, LOCALES, switchLocale } from "../../i18n.ts";
import type { Gender } from "../../lib/alcomath.ts";
import { dateTime, fmt, raw } from "../../lib/format.ts";
import { isPlatform } from "../../lib/ids.ts";
import { MINUTE_MS } from "../../lib/units.ts";
import type { Profile } from "../../services/accounts.ts";
import { formatLinkCode, LINK_CODE_TTL_MS } from "../../services/identities.ts";
import { PLATFORM_NAMES, S } from "../../strings.ts";
import type { MenuCtx } from "../context.ts";
import { rememberLanguage } from "../language.ts";
import { back, btn, type View } from "../ui.ts";
import { genderKeyboard } from "./register.ts";
import { type Handler, header, startView, withProfile } from "./shared.ts";

const genderLabel = (g: Gender) => (g === "mies" ? S.male : S.female);

function profileView(profile: Profile, notice = ""): View {
  const m = S.asetukset.muokkaa;
  return {
    text:
      header(S.asetukset.title) +
      (notice ? notice + "\n\n" : "") +
      fmt(m.on_select, {
        name: profile.name,
        weight: profile.weight,
        height: profile.height,
        gender: genderLabel(profile.gender),
        created: dateTime(profile.createdAt),
      }),
    keyboard: [
      [btn(m.paino.button, "amw"), btn(m.pituus.button, "amh")],
      [btn(m.sukupuoli.button, "amg"), btn(S.asetukset.nimi.button, "amn")],
      [btn(fmt(S.asetukset.kuvaaja.button, { choice: profile.chartName === "username" ? S.asetukset.kuvaaja.username : S.asetukset.kuvaaja.full }), "amk")],
      back("a"),
    ],
  };
}

export function profileViewFor(ctx: MenuCtx, notice = ""): View {
  const p = ctx.kili.profile ? ctx.kili.services.accounts.get(ctx.kili.profile.id) : null;
  return p ? profileView(p, notice) : startView(ctx);
}

function settingsView(ctx: MenuCtx, notice = ""): View {
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + S.asetukset.on_select,
    keyboard: [
      [btn(S.asetukset.muokkaa.button, "am")],
      [btn(S.language.button, "kl")],
      [btn(S.asetukset.tiedotteet.button, "ai")],
      ...(ctx.kili.config.web.enabled ? [[btn(S.asetukset.nimettomyys.button, "an")]] : []),
      ...(ctx.kili.config.accountLinking ? [[btn(S.asetukset.linkit.button, "al")]] : []),
      [btn(S.asetukset.data.button, "ax")],
      [btn(S.asetukset.vanhat.button, "ao")],
      [btn(S.asetukset.poista.button, "ad")],
      back("s"),
    ],
  };
}

/**
 * Per group: appear on the website's event screens by name, as "Nimetön N", or not at all; a press
 * moves to the next choice. In private, so choosing it isn't announced to the group. Buttons carry
 * the first 16 hex characters of the group id (callback data has 64 bytes); a press only ever
 * matches the user's own groups.
 */
export function anonymityView(ctx: MenuCtx, p: Profile): View {
  const t = S.asetukset.nimettomyys;
  const groups = ctx.kili.services.groups.listFor(p.id);
  return {
    text: header(S.asetukset.title) + t.on_select + (groups.length ? "" : "\n\n" + t.none),
    keyboard: [
      // Button labels are plain text, not HTML: the name goes in as is (fmt would escape it).
      ...groups.map((g) => [btn(({ name: t.shown, anonymous: t.hidden, absent: t.absent } as const)[g.screen].replace("{name}", g.name ?? t.unnamed), `ant:${g.id.slice(0, 16)}`)]),
      back("a"),
    ],
  };
}

const ageText = (months: OldDrinksMonths) =>
  months % 12 ? fmt(S.asetukset.vanhat.months, { n: months }) : fmt(S.asetukset.vanhat.years, { n: months / 12 });

const oldDrinksText = (n: OldDrinksCounts) => fmt(S.asetukset.vanhat.counts, { ...n });

function oldDrinksView(ctx: MenuCtx, p: Profile, notice = ""): View {
  const t = S.asetukset.vanhat;
  const now = ctx.kili.services.oldDrinks.get(p.id);
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + fmt(t.on_select, { now: now ? fmt(t.older, { age: ageText(now) }) : t.off }),
    keyboard: [
      ...OLD_DRINKS_MONTHS.filter((m) => m !== now).map((m) => [btn(fmt(t.choose, { age: ageText(m) }), `ao:${m}`)]),
      ...(now ? [[btn(t.turn_off, "ao:0")]] : []),
      back("a"),
    ],
  };
}

/** Platforms linked to the account; this one (Telegram) can't be unlinked from here. */
function linksView(ctx: MenuCtx, p: Profile, notice = ""): View {
  const ids = ctx.kili.services.identities.list(p.id);
  const list = ids
    .map((i) =>
      fmt(i.id === ctx.kili.identityId ? S.asetukset.linkit.item_current : S.asetukset.linkit.item, {
        platform: PLATFORM_NAMES[i.platform],
      }),
    )
    .join("\n");
  const unlink = ids
    .filter((i) => i.id !== ctx.kili.identityId)
    .map((i) => [btn(fmt(S.asetukset.linkit.unlink, { platform: PLATFORM_NAMES[i.platform] }), `alu:${i.platform}`)]);
  return {
    text: header(S.asetukset.title) + (notice ? notice + "\n\n" : "") + fmt(S.asetukset.linkit.on_select, { list: raw(list) }),
    keyboard: [[btn(S.asetukset.linkit.create, "alc")], ...unlink, back("a")],
  };
}

/** Kieli · Language: the bots' language for this person (src/i18n.ts), the current one ticked. */
function languageView(ctx: MenuCtx, notice = ""): View {
  const now = currentLocale();
  const choice = (l: Locale) => btn(l === now ? S.language.current.replace("{name}", S.language.names[l]) : S.language.names[l], `kl:${l}`);
  return {
    text: header(S.language.title) + (notice ? notice + "\n\n" : "") + S.language.on_select,
    keyboard: [LOCALES.map(choice), back(ctx.kili.profile ? "a" : "s")],
  };
}

export const SETTINGS_NODES: Record<string, Handler> = {
  // Asetukset
  a: withProfile((ctx) => settingsView(ctx)),
  am: withProfile((_ctx, p) => profileView(p)),
  amw: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editWeight" });
    return { text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.paino.on_select, { weight: p.weight }), keyboard: [back("am")] };
  }),
  amh: withProfile((ctx, p) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editHeight" });
    return { text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.pituus.on_select, { height: p.height }), keyboard: [back("am")] };
  }),
  amg: withProfile((ctx, p, arg) => {
    if (arg === "m" || arg === "f") {
      ctx.kili.services.accounts.updateGender(p.id, arg === "m" ? "mies" : "nainen");
      return profileViewFor(ctx, S.asetukset.muokkaa.sukupuoli.changed);
    }
    return {
      text: header(S.asetukset.title) + fmt(S.asetukset.muokkaa.sukupuoli.on_select, { gender: genderLabel(p.gender) }),
      keyboard: [...genderKeyboard("amg"), back("am")],
    };
  }),
  // The account's name: a chat login's, kept in step with it, or typed (amo). Telegram and Discord
  // groups show that platform's names whatever is chosen here (GROUP_NAMES in services/groups.ts).
  amn: withProfile((ctx, p, arg) => {
    const { identities } = ctx.kili.services;
    const N = S.asetukset.nimi;
    const logins = identities.followable(p.id);
    const picked = logins.find((l) => l.platform === arg);
    if (picked && identities.followNames(p.id, picked.platform)) {
      return profileViewFor(ctx, fmt(N.follows, { name: picked.name, platform: PLATFORM_NAMES[picked.platform] }));
    }
    const mark = (on: boolean) => (on ? "✓ " : "");
    return {
      text: header(S.asetukset.title) + fmt(N.on_select, { name: p.name }),
      keyboard: [
        ...logins.map((l) => [btn(mark(p.nameFollows === l.platform) + fmt(N.follow, { platform: PLATFORM_NAMES[l.platform], name: l.name }), `amn:${l.platform}`)]),
        [btn(mark(p.nameFollows === null) + N.own, "amo")],
        back("am"),
      ],
    };
  }),
  amo: withProfile((ctx) => {
    ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "editName" });
    return { text: header(S.asetukset.title) + S.asetukset.nimi.prompt, keyboard: [back("amn")] };
  }),
  amk: withProfile((ctx, p, arg) => {
    if (arg === "f" || arg === "u") {
      ctx.kili.services.accounts.updateChartName(p.id, arg === "u" ? "username" : "full");
      return profileViewFor(ctx, S.asetukset.kuvaaja.changed);
    }
    return {
      // The names this platform's groups show (on Telegram, the account's own).
      text: header(S.asetukset.title) + fmt(S.asetukset.kuvaaja.on_select, { full: ctx.kili.platform.names?.fullName ?? p.fullName ?? p.name, username: ctx.kili.platform.names?.name ?? p.name, now: p.chartName === "username" ? S.asetukset.kuvaaja.username : S.asetukset.kuvaaja.full }),
      keyboard: [[btn(S.asetukset.kuvaaja.full, "amk:f"), btn(S.asetukset.kuvaaja.username, "amk:u")], back("am")],
    };
  }),
  // Tiedotteet viesteinä: "push: true" announcements sent as messages, or only shown on the next use.
  ai: withProfile((ctx, p, arg) => {
    const t = S.asetukset.tiedotteet;
    let on = p.announcementMessages;
    let notice = "";
    if (arg === "1" || arg === "0") {
      on = arg === "1";
      ctx.kili.services.accounts.setAnnouncementMessages(p.id, on);
      notice = (on ? t.turned_on : t.turned_off) + "\n\n";
    }
    return {
      text: header(S.asetukset.title) + notice + fmt(t.on_select, { now: on ? t.on : t.off }),
      keyboard: [[btn(on ? t.turn_off : t.turn_on, on ? "ai:0" : "ai:1")], back("a")],
    };
  }),
  // Old drinks deleted automatically: an age is asked about first, as it deletes at once.
  ao: withProfile((ctx, p, arg) => {
    const { oldDrinks } = ctx.kili.services;
    const t = S.asetukset.vanhat;
    if (arg === "0") oldDrinks.set(p.id, null);
    const months = Number(arg);
    if (isOldDrinksMonths(months)) {
      return {
        text: header(S.asetukset.title) + fmt(t.confirm, { age: ageText(months), counts: raw(oldDrinksText(oldDrinks.due(p.id, months))) }),
        keyboard: [[btn(S.yes, `aoy:${months}`), btn(S.no, "ao")]],
      };
    }
    return oldDrinksView(ctx, p, arg === "0" ? t.turned_off : "");
  }),
  aoy: withProfile((ctx, p, arg) => {
    const months = Number(arg);
    if (!isOldDrinksMonths(months)) return oldDrinksView(ctx, p);
    const deleted = ctx.kili.services.oldDrinks.set(p.id, months);
    return oldDrinksView(ctx, p, fmt(S.asetukset.vanhat.turned_on, { counts: raw(oldDrinksText(deleted)) }));
  }),
  ax: withProfile(async (ctx) => {
    await ctx.kili.platform.sendLegacyExport();
    return settingsView(ctx);
  }),
  // Näkyminen näytöillä
  an: withProfile((ctx, p) => (ctx.kili.config.web.enabled ? anonymityView(ctx, p) : settingsView(ctx))),
  ant: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.web.enabled) return settingsView(ctx);
    const g = arg && /^[0-9a-f]{16}$/.test(arg) ? ctx.kili.services.groups.listFor(p.id).find((x) => x.id.startsWith(arg)) : undefined;
    if (g) ctx.kili.services.groups.setScreen(p.id, g.id, SCREEN_PRESENCES[(SCREEN_PRESENCES.indexOf(g.screen) + 1) % SCREEN_PRESENCES.length]!);
    return anonymityView(ctx, p);
  }),
  // Yhdistetyt palvelut
  al: withProfile((ctx, p) => (ctx.kili.config.accountLinking ? linksView(ctx, p) : settingsView(ctx))),
  alc: withProfile((ctx, p) => {
    if (!ctx.kili.config.accountLinking) return settingsView(ctx);
    const { code } = ctx.kili.services.identities.createLinkCode(p.id);
    return {
      text:
        header(S.asetukset.title) +
        fmt(S.asetukset.linkit.code, { code: formatLinkCode(code), minutes: LINK_CODE_TTL_MS / MINUTE_MS }),
      keyboard: [back("al")],
    };
  }),
  alu: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.accountLinking || !arg || !isPlatform(arg)) return settingsView(ctx);
    return {
      text: header(S.asetukset.title) + fmt(S.asetukset.linkit.unlink_confirm, { platform: PLATFORM_NAMES[arg] }),
      keyboard: [[btn(S.yes, `aluy:${arg}`), btn(S.no, "al")]],
    };
  }),
  aluy: withProfile((ctx, p, arg) => {
    if (!ctx.kili.config.accountLinking || !arg || !isPlatform(arg)) return settingsView(ctx);
    // Never the login this message came from: that would lock the user out mid-conversation.
    const current = ctx.kili.services.identities.list(p.id).find((i) => i.id === ctx.kili.identityId);
    if (current?.platform === arg) return linksView(ctx, p);
    const r = ctx.kili.services.identities.unlink(p.id, arg);
    return linksView(ctx, p, r === "ok" ? fmt(S.asetukset.linkit.unlinked, { platform: PLATFORM_NAMES[arg] }) : "");
  }),
  ad: withProfile(() => ({
    text: header(S.asetukset.title) + S.asetukset.poista.on_select,
    keyboard: [[btn(S.yes, "ad1"), btn(S.no, "a")]],
  })),
  ad1: withProfile(() => ({
    text: header(S.asetukset.title) + S.asetukset.poista.double_confirm,
    keyboard: [[btn(S.no, "a"), btn(S.yes, "ad2")]],
  })),
  // Kieli · Language: stored in the account; before there is one, remembered until registration.
  kl: (ctx, arg) => {
    const { profile, identityId, services } = ctx.kili;
    if (!isLocale(arg)) return languageView(ctx);
    if (profile) services.accounts.setLocale(profile.id, arg);
    else if (identityId) rememberLanguage(identityId, arg, services.deps.now());
    // The rest of this update (the view below included) is in the new language.
    switchLocale(arg);
    ctx.kili.locale = arg;
    if (profile) ctx.kili.profile = { ...profile, locale: arg };
    return profile ? settingsView(ctx, S.language.changed) : startView(ctx, S.language.changed);
  },
  ad2: withProfile((ctx, p) => {
    ctx.kili.services.accounts.delete(p.id);
    ctx.kili.profile = null;
    return startView(ctx, S.asetukset.poista.deleted);
  }),
};
