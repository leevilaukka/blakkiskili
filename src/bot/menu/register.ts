// Registration (also used to update body data), and importing from the original bot.
// Copyright (C) 2017 Joonas Ulmanen, GPL-3.0-or-later; ported and modified November 2026.

import type { SignupSource } from "../../../shared/api.ts";
import { currentLocale, isLocale, LOCALES, switchLocale } from "../../i18n.ts";
import { fmt, raw } from "../../lib/format.ts";
import { S } from "../../strings.ts";
import { type MenuCtx, termsHtml } from "../context.ts";
import { rememberLanguage } from "../language.ts";
import { back, btn, type View } from "../ui.ts";
import { type Handler, header, startView } from "./shared.ts";

export function registerView(body: string, keyboard: View["keyboard"] = [back("s")]): View {
  return { text: header(S.register.title) + body, keyboard };
}

/** Starts registering: the next message is a weight. `source`: the known link the person came through. */
export function beginRegistration(ctx: MenuCtx, source?: SignupSource) {
  const { identityId, services } = ctx.kili;
  if (identityId) services.pending.set(identityId, { kind: "register", step: "weight", ...(source && { source }) });
}

/**
 * Registration's first screen. Someone without an account picks the account's language here (node
 * r:l, Finnish unless picked). Telegram asks for the weight in the same message; Discord's form
 * opens from the button.
 */
export function registerStartView(ctx: MenuCtx): View {
  const now = currentLocale();
  const languages = LOCALES.map((l) => btn(l === now ? S.language.current.replace("{name}", S.language.names[l]) : S.language.names[l], `r:l:${l}`));
  const discord = ctx.kili.platform.ref?.platform === "discord";
  const rows = ctx.kili.profile ? [] : [languages];
  return discord
    ? registerView(S.register.pick_language, [...rows, [btn(S.register.button, "r")], back("s")])
    : registerView(S.register.on_select, [...rows, back("s")]);
}

export const genderKeyboard = (prefix: string) => [[btn(S.male, `${prefix}:m`), btn(S.female, `${prefix}:f`)]];

export function registerTermsView(ctx: MenuCtx): View {
  return registerView(fmt(S.register.terms, { terms: raw(termsHtml(ctx.kili.config)) }), [
    [btn(S.yes, "r:t:y"), btn(S.no, "r:t:n")],
  ]);
}

export function importIntro(ctx: MenuCtx): View {
  const { identityId: userId, services } = ctx.kili;
  if (userId) services.pending.set(userId, { kind: "import", step: "terms" });
  return {
    text: header(S.import.title) + fmt(S.import.intro, { terms: raw(termsHtml(ctx.kili.config)) }),
    keyboard: [[btn(S.yes, "i:y"), btn(S.no, "s")]],
  };
}

export const REGISTER_NODES: Record<string, Handler> = {
  // Registration (also used to update body data)
  r: (ctx) => {
    if (!ctx.kili.identityId) return startView(ctx);
    beginRegistration(ctx);
    return registerStartView(ctx);
  },
  "r:l": (ctx, arg) => {
    const { profile, identityId, services } = ctx.kili;
    const before = identityId ? services.pending.get(identityId) : null;
    if (identityId) services.pending.clear(identityId);
    if (!identityId || profile || !isLocale(arg)) return startView(ctx);
    rememberLanguage(identityId, arg, services.deps.now());
    switchLocale(arg);
    ctx.kili.locale = arg;
    beginRegistration(ctx, before?.kind === "register" ? before.source : undefined);
    return registerStartView(ctx);
  },
  "r:g": (ctx, arg) => {
    const { identityId: userId, services } = ctx.kili;
    const state = userId ? services.pending.get(userId) : null;
    if (!userId || state?.kind !== "register" || state.step !== "gender" || (arg !== "m" && arg !== "f")) {
      return startView(ctx);
    }
    services.pending.set(userId, { ...state, step: "terms", gender: arg === "m" ? "mies" : "nainen" });
    return registerTermsView(ctx);
  },
  "r:t": async (ctx, arg) => {
    const { identityId: userId, services } = ctx.kili;
    const state = userId ? services.pending.get(userId) : null;
    const { ref, names } = ctx.kili.platform;
    if (!userId || !ref || !names || state?.kind !== "register" || state.step !== "terms") return startView(ctx);
    services.pending.clear(userId);
    if (arg !== "y" || !state.weight || !state.height || !state.gender) {
      return registerView(S.register.terms_rejected);
    }
    const { name, fullName } = names;
    const { created, profile } = services.accounts.register(ref, {
      name,
      fullName,
      weight: state.weight,
      height: state.height,
      gender: state.gender,
      // The language the registration was done in (the platform's, or the one picked).
      locale: currentLocale(),
    });
    if (created && state.source) services.stats.recordSourcedAccount(state.source, "bot");
    ctx.kili.profile = profile;
    const done = created ? fmt(S.register.created, { name }) : S.register.updated;
    const joined = await ctx.kili.platform.joinWaitingGroups(profile.id);
    return startView(ctx, joined ? `${done}\n\n${joined}` : done);
  },
  // Import from the original bot
  i: (ctx) => importIntro(ctx),
  "i:y": (ctx) => {
    const { identityId: userId, services } = ctx.kili;
    if (!userId) return startView(ctx);
    services.pending.set(userId, { kind: "import", step: "files" });
    return { text: header(S.import.title) + S.import.send_files, keyboard: [back("s")] };
  },
};
