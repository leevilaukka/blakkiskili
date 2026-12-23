import type { Bot } from "grammy";
import type { BotContext, MenuCtx } from "./context.ts";
import { contactExtras, isPrivate, termsHtml } from "./context.ts";
import { anonymityView, importIntro, juoView, lateView, registerView, renderNode, sessionEnergyText, shortPermilles, startView } from "./menu.ts";
import { sendExport, sendGdprExport, sendHtml, sendView } from "./ui.ts";
import { InputFile } from "grammy";
import { buildPermilleChart, type ChartSeries } from "../lib/chart.ts";
import { svgToPng } from "../lib/render.ts";
import { chartImage, type ChartSource, groupChartSource, personalChartSource } from "../chartimage.ts";
import { EBAC_WINDOW_MS } from "../services/drinks.ts";
import { S, randomDrinkResponse } from "../strings.ts";
import { currentLocale, type Locale } from "../i18n.ts";
import { chartLabels, plainText } from "../chartimage.ts";
import { KALJA033, KALJA05, type DrinkPreset } from "../lib/catalog.ts";
import { dateTime, drinkList, escapeAttribute, escapeHtml, fmt, hhmm, hoursMinutes, lastClockTime, num, raw, shortDate, weekday } from "../lib/format.ts";
import { hourSpan, nightWindow, summarizeNight } from "../lib/recap.ts";
import { parseObservation, parseReadingText, type BacUnit } from "../lib/calibration.ts";
import type { BacModelChoice, PersonalModelView, PersonalParamsView } from "../../shared/api.ts";
import { paramsAt } from "../lib/bac.ts";
import { DAY_MS, MINUTE_MS, parseIntStrict, roundTo, STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import { LOGIN_LINK_TTL_MS } from "../services/websessions.ts";
import { chartLabel, type Profile } from "../services/accounts.ts";
import type { IdentityRef } from "../services/identities.ts";
import type { Config } from "../config.ts";
import type { InlineKeyboardButton } from "grammy/types";
import { describeError } from "../lib/redact.ts";
import { adoptLegacyMembers } from "./groupmembers.ts";
import { askToRegister } from "./moro.ts";

/** Callback data prefix of the /kuvaaja page buttons. */
export const CB_CHART = "kg:";
export const CB_CHART_DEMO = "kd:";

type Scope = "private" | "group" | "all";

interface CommandDef {
  name: string;
  /** For the "/" menu and /komennot, in Finnish, English and Swedish. */
  description: string;
  en: string;
  sv: string;
  scope: Scope;
  /** What a private-only command answers in a group instead of "only in private". */
  inGroup?: string;
  needsUser: boolean;
  /** Off-by-config commands behave as unknown and are left out of menus and /komennot. */
  enabled?: (config: Config) => boolean;
  run: (ctx: BotContext, profile: Profile | null, args: string) => Promise<unknown>;
}

const chatTitle = (ctx: BotContext) =>
  ctx.chat && "title" in ctx.chat && ctx.chat.title ? ctx.chat.title : "Ryhmä";

const daysArg = (args: string) => {
  const n = parseIntStrict(args.split(/\s+/)[0]);
  return n > 0 && n <= 3650 ? n : undefined;
};

/** /kalja033, /kalja05: logs the preset; the reply. */
export function drinkShortcutText(ctx: MenuCtx, p: Profile, preset: DrinkPreset): string {
  ctx.kili.services.drinks.add(p.id, preset.mg, preset.name, { kcal: preset.kcal });
  const energy = sessionEnergyText(ctx, p);
  return `${escapeHtml(randomDrinkResponse())}\n\n${shortPermilles(ctx, p)}${energy ? "\n" + energy : ""}`;
}

const drinkShortcut = (ctx: BotContext, p: Profile, preset: DrinkPreset) => sendHtml(ctx, drinkShortcutText(ctx, p, preset));

const signedNum = (v: number) => (v > 0 ? "+" : "") + num(v);
const READING_UNIT: Record<BacUnit, string> = { permille: "‰", percent: " %", mg_l: " mg/l" };

/**
 * /mittaus: a breathalyzer reading (Calibrate). With a reading, it is saved and compared with the
 * estimate at that moment; without, the summary and the latest ones. Everything else (the device,
 * notes, editing, charts) is on the website. The work is the services' (calibration.ts), as there.
 */
export function measurementText(ctx: MenuCtx, p: Profile, args: string): string {
  const { services, config } = ctx.kili;
  const t = S.commands.mittaus;
  const tail = `\n\n${t.usage}${config.web.enabled ? t.web : ""}\n${t.disclaimer}`;
  if (!args.trim()) return (measurementSummary(ctx, p) + tail);
  const word = args.trim().toLowerCase();
  // The words in English too (own, try, default), as the English texts explain the Finnish ones.
  if (word === "oma" || word === "own" || word === "kokeile" || word === "try") return chooseModel(ctx, p, "calibrated", word === "kokeile" || word === "try");
  if (word === "oletus" || word === "default") return chooseModel(ctx, p, "default");

  const typed = parseReadingText(args);
  if (!typed) return (t.invalid + tail);
  const now = services.deps.now();
  const at = typed.clock ? lastClockTime(now, typed.clock.hour, typed.clock.minute) : now;
  const input = parseObservation({ measuredAt: at, value: typed.value, unit: typed.unit }, now);
  if (typeof input === "string") return ((input === "invalid_time" ? t.invalid_time : t.invalid_value) + tail);
  const added = services.calibration.add(p.id, p, input);
  if (added === "full") return (t.full);

  const item = services.calibration.evaluate(p.id, added);
  const lines = [
    fmt(t.saved, {
      reading: `${num(item.value, 3)}${READING_UNIT[item.unit]}`,
      converted: raw(item.unit === "permille" ? "" : fmt(t.converted, { permilles: num(item.permille) })),
      time: hhmm(item.measuredAt),
    }),
  ];
  const c = item.comparisons[0]!;
  if (c.status === "ok") {
    lines.push(
      fmt(t.compared, {
        algorithm: c.algorithm.name,
        version: c.algorithm.version,
        estimate: num(c.estimate!),
        difference: signedNum(c.difference!),
        relative: raw(c.relative === null ? "" : fmt(t.relative, { percent: signedNum(Math.round(c.relative * 100)) })),
      }),
    );
    if (c.phase) lines.push(t[c.phase]);
  } else {
    lines.push(t.no_drinks);
  }
  const more = config.web.enabled ? t.web.trim() : "";
  return (`${lines.join("\n")}\n\n${t.disclaimer}${more ? ` ${more}` : ""}`);
}

/** /mittaus oma, /mittaus kokeile (before it is ready), /mittaus oletus: which model the account's estimates use from now on. */
function chooseModel(ctx: MenuCtx, p: Profile, choice: BacModelChoice, anyway = false): string {
  const t = S.commands.mittaus;
  const { calibration } = ctx.kili.services;
  if (calibration.setModel(p.id, choice, anyway) === "not_ready") return (modelText(calibration.model(p.id)));
  const m = calibration.model(p.id);
  if (choice === "calibrated" && m.inUse) return (fmt(m.status === "ready" ? t.model_on : t.model_on_trial, paramsText(m.inUse)));
  return (fmt(t.model_off, { algorithm: m.base.name, version: m.base.version }));
}

/** The personal model's two numbers, for the texts. */
const paramsText = (p: PersonalParamsView) => ({ dose: num(p.doseFactor, 3), rate: num(p.eliminationRate, 3) });

/** The personal model's line: in use, ready to be taken into use, not better than the default, or how far from ready. */
function modelText(m: PersonalModelView): string {
  const t = S.commands.mittaus;
  const bound = m.bound ? { low_dose: t.model_bound_low_dose, high_dose: t.model_bound_high_dose, burn: t.model_bound_burn }[m.bound] : "";
  const cv = m.cv ? { cv_default: num(m.cv.default), cv_calibrated: num(m.cv.calibrated) } : { cv_default: "", cv_calibrated: "" };
  const defaultRate = num(m.defaults.eliminationRate);
  if (m.inUse) {
    const active = m.status === "ready" ? t.model_active : t.model_trial_active;
    return fmt(active, { ...paramsText(m.inUse), since: `${shortDate(m.inUse.since)} ${hhmm(m.inUse.since)}`, default_rate: defaultRate }) + bound;
  }
  const chosen = m.choice === "calibrated" ? t.model_waiting_chosen : m.canTry ? t.model_try : "";
  if (m.status === "need_more") {
    return (
      fmt(t.model_waiting, {
        min_samples: m.minSamples,
        min_sessions: m.minSessions,
        min_estimate: num(m.minEstimate),
        min_minutes: m.minMinutesAfterDrink,
        samples: m.samples,
        sessions: m.sessions,
      }) + chosen
    );
  }
  if (m.status === "no_better") return fmt(t.model_no_better, cv) + chosen + bound;
  return fmt(t.model_ready, { ...paramsText(m.fitted!), ...cv, default_rate: defaultRate }) + bound;
}

/** The account's readings for /mittaus: counts, the error statistics (from enough readings) and the latest five. */
function measurementSummary(ctx: MenuCtx, p: Profile): string {
  const t = S.commands.mittaus;
  const { calibration } = ctx.kili.services;
  const items = calibration.items(p.id);
  if (items.length === 0) return `${t.summary_title}\n${t.none}\n\n${modelText(calibration.model(p.id))}`;
  const s = calibration.summary(items);
  const out = [t.summary_title, fmt(t.counts, { count: s.observations, comparable: s.comparable })];
  out.push(
    s.all.meanError === null
      ? fmt(t.too_few, { min: s.minSample })
      : fmt(t.stats, {
          algorithm: s.algorithm.name,
          version: s.algorithm.version,
          n: s.all.n,
          mean: signedNum(s.all.meanError),
          mae: num(s.all.meanAbsoluteError!),
          median: num(s.all.medianAbsoluteError!),
        }),
  );
  out.push("", modelText(calibration.model(p.id)));
  out.push("", t.latest);
  for (const o of items.slice(0, 5)) {
    const c = o.comparisons[0]!;
    const date = `${shortDate(o.measuredAt)} ${hhmm(o.measuredAt)}`;
    out.push(
      c.status === "ok"
        ? fmt(t.line, { date, measured: num(o.permille), estimate: num(c.estimate!), difference: signedNum(c.difference!) })
        : fmt(t.line_no_drinks, { date, measured: num(o.permille) }),
    );
  }
  return out.join("\n");
}

/** /promillet's note while the account's own model is in force. */
function modelNote(p: Profile, now: number): string {
  const params = paramsAt(p.model, now);
  return params ? fmt(S.commands.mittaus.model_note, paramsText(params)) : "";
}

/** Private /promillet and /annokset: the long personal summary. */
export function personalSummaryText(ctx: MenuCtx, p: Profile): string {
  const { drinks } = ctx.kili.services;
  const e = drinks.ebacFor(p);
  const hm = hoursMinutes(e.burnHours);
  const recent = drinks.since(p.id, ctx.kili.services.deps.now() - 3 * DAY_MS);
  return (
    fmt(S.long_permilles, {
      permilles: num(e.permilles),
      permilles30Min: num(e.permilles30Min),
      grams: roundTo(e.grams, 0),
      standard_drinks: num(e.grams / STANDARD_DRINK_GRAMS),
      hours: hm.hours,
      minutes: hm.minutes,
      drink_list: raw(drinkList(recent, true)),
    }) + modelNote(p, ctx.kili.services.deps.now())
  );
}

const personalSummary = (ctx: BotContext, p: Profile) => sendHtml(ctx, personalSummaryText(ctx, p));

const groupListing = (ctx: BotContext, kind: "permilles" | "standardDrinks") =>
  sendHtml(ctx, groupListingText(ctx, ctx.kili.services.deps.crypto.groupKey(ctx.chat!.id), chatTitle(ctx), kind));

/** A group's /promillet or /annokset listing. */
export function groupListingText(ctx: MenuCtx, groupId: string, title: string, kind: "permilles" | "standardDrinks"): string {
  const statuses = ctx.kili.services.groups
    .statusesOf(groupId)
    .filter((s) => s[kind] > 0)
    .sort((a, b) => b[kind] - a[kind]);
  const item = kind === "permilles" ? S.commands.promillet_item : S.commands.annokset_item;
  const list = statuses
    .map((s) =>
      fmt(item, {
        name: s.name,
        permilles: num(s.permilles),
        standard_drinks: num(s.standardDrinks),
        std12h: num(s.std12h),
        std24h: num(s.std24h),
      }),
    )
    .join("\n");
  const template = kind === "permilles" ? S.commands.promillet_group : S.commands.annokset_group;
  return fmt(template, { chat_title: title, list: raw(list || S.commands.nobody) });
}

async function stats(ctx: BotContext, p: Profile | null, args: string, metric: "count" | "grams") {
  const days = daysArg(args);
  if (isPrivate(ctx)) return sendHtml(ctx, p ? personalStatsText(ctx, p, days) : S.user404);
  return sendHtml(ctx, groupStatsText(ctx, ctx.kili.services.deps.crypto.groupKey(ctx.chat!.id), metric, days));
}

/** /stats in private: the account's consumption over `days` (or its whole history). */
export function personalStatsText(ctx: MenuCtx, p: Profile, days?: number): string {
  const c = ctx.kili.services.drinks.consumption(p.id, days);
  const std = c.grams / STANDARD_DRINK_GRAMS;
  return fmt(S.commands.stats_private, { day_count: c.dayCount, grams: num(c.grams, 1), standard_drinks: num(std, 1), avg: num(std / c.dayCount, 1) });
}

/** /stats and /stats2 in a group: totals and the top drinkers. */
export function groupStatsText(ctx: MenuCtx, groupId: string, metric: "count" | "grams", days?: number): string {
  const g = ctx.kili.services.stats.groupById(groupId, metric, days);
  const std = g.grams / STANDARD_DRINK_GRAMS;
  const list = g.top
    .map((t) => `${escapeHtml(t.name)} - ${metric === "count" ? t.value : roundTo(t.value / STANDARD_DRINK_GRAMS, 0)}`)
    .join("\n");
  return fmt(S.commands.stats_group, {
      day_count: g.dayCount,
      grams: num(g.grams, 1),
      standard_drinks: num(std, 1),
      avg: num(std / g.dayCount, 1),
      global:
        metric === "count"
          ? fmt(S.commands.stats_global_count, { n: g.globalCount })
          : fmt(S.commands.stats_global_grams, { n: roundTo(g.globalGrams / STANDARD_DRINK_GRAMS, 0) }),
      unit: metric === "count" ? S.commands.stats_unit_count : S.commands.stats_unit_grams,
      list: raw(list || S.commands.nobody),
  });
}

// The chart's people and its picture live in src/chartimage.ts (the website shares it too).
export { chartImage, type ChartSource, groupChartSource, personalChartSource };

function chartSource(ctx: BotContext, p: Profile | null): ChartSource | null {
  const { services } = ctx.kili;
  if (isPrivate(ctx)) return p ? personalChartSource(services, p) : null;
  return groupChartSource(services, services.deps.crypto.groupKey(ctx.chat!.id), chatTitle(ctx));
}

/** Renders one page of the chart with its ‹ › buttons (none when everything fits on one page). */
async function chartPage(source: ChartSource | null, now: number, page: number, prefix = CB_CHART) {
  const result = await chartImage(source, now, page);
  if (!result) return null;
  const keyboard: InlineKeyboardButton[][] = [];
  if (result.pages > 1) {
    const at = result.page;
    const go = (to: number) => `${prefix}${(to + result.pages) % result.pages}`;
    keyboard.push([
      { text: S.chart.prev, callback_data: go(at - 1) },
      { text: result.label, callback_data: go(at) },
      { text: S.chart.next, callback_data: go(at + 1) },
    ]);
  }
  return { photo: new InputFile(result.png, "kuvaaja.png"), caption: result.caption, keyboard };
}

/** /kuvaaja: the group's (or your own) estimated permilles as a chart image, top drinkers first. */
async function chart(ctx: BotContext, p: Profile | null) {
  const page = await chartPage(chartSource(ctx, p), ctx.kili.services.deps.now(), 0);
  if (!page) return ctx.kili.profile || !isPrivate(ctx) ? sendHtml(ctx, S.commands.kuvaaja_empty) : sendHtml(ctx, S.user404);
  await ctx.replyWithPhoto(page.photo, { caption: page.caption, parse_mode: "HTML", reply_markup: { inline_keyboard: page.keyboard } });
}

/** ‹ › buttons under a /kuvaaja chart: swaps the photo in place. */
export async function handleChartPage(ctx: BotContext, data: string) {
  const page = await chartPage(chartSource(ctx, ctx.kili.profile), ctx.kili.services.deps.now(), parseIntStrict(data) || 0);
  await swapChartPage(ctx, page);
}

/**
 * /yhteenveto: the group's night (src/lib/recap.ts) for the morning after: the text, and the chart
 * of those who drank (null when nobody did). One message: the text is the chart's caption.
 */
export async function nightRecap(ctx: MenuCtx, groupId: string, title: string): Promise<{ text: string; png: Uint8Array | null }> {
  const { groups, deps } = ctx.kili.services;
  const t = S.commands.yhteenveto;
  const now = deps.now();
  const night = nightWindow(now);
  const day = weekday(night.from);
  const names = { Weekday: day[0]!.toUpperCase() + day.slice(1), date: shortDate(night.from), chat_title: title };
  const drinks = groups.drinksBetween(groupId, night.from, night.to);
  if (drinks.length === 0) return { text: fmt(t.empty, names), png: null };

  const s = summarizeNight(drinks);
  const count = (n: number, one: string, many: string) => fmt(n === 1 ? one : many, { n });
  const lines = [
    fmt(t.title, names),
    "",
    fmt(t.totals, {
      drinks: count(s.drinks, t.drink_one, t.drink_many),
      standard_drinks: num(s.standardDrinks, 1),
      people: count(s.people, t.person_one, t.person_many),
    }),
  ];
  if (s.busiestHour) lines.push(fmt(t.busiest, { hours: hourSpan(s.busiestHour.start), drinks: count(s.busiestHour.drinks, t.drink_one, t.drink_many) }));
  if (s.popular.length) {
    lines.push("", t.popular, ...s.popular.map((p, i) => fmt(t.popular_item, { rank: i + 1, name: p.name, count: p.count })));
  }

  // The lines of those who drank that night, with the drinks before it that still count.
  const drank = new Set(drinks.map((d) => d.userId));
  const series = groups
    .historiesOf(groupId, now - night.from + EBAC_WINDOW_MS)
    .filter((m) => drank.has(m.userId))
    .map((m) => ({ id: m.userId, name: chartLabel(m), body: m.body, drinks: m.drinks.filter((d) => d.createdAt <= night.to) }));
  const chart = buildPermilleChart({ title: plainText(S.chart.night_title, { Weekday: names.Weekday, name: title }), series, now, named: true, range: night, labels: chartLabels() });
  return { text: lines.join("\n"), png: chart ? await svgToPng(chart.svg) : null };
}

async function recap(ctx: BotContext) {
  const r = await nightRecap(ctx, ctx.kili.services.deps.crypto.groupKey(ctx.chat!.id), chatTitle(ctx));
  if (!r.png) return sendHtml(ctx, r.text);
  await ctx.replyWithPhoto(new InputFile(r.png, "yhteenveto.png"), { caption: r.text, parse_mode: "HTML" });
}

/** Fake 20-person group for trying the paging out: /admin_kuvaaja. */
export function demoChartSource(now: number): ChartSource {
  const HOUR = 3_600_000;
  const series = Array.from({ length: 20 }, (_, i) => ({
    id: `demo${i}`,
    name: `Henkilö ${i + 1}`,
    body: { weight: 55 + i * 3, height: 165 + i, gender: i % 2 ? ("nainen" as const) : ("mies" as const) },
    drinks: Array.from({ length: 2 + ((i * 7) % 5) }, (_, k) => ({ createdAt: now - (5 - k * 0.8 - (i % 4) * 0.3) * HOUR, alcoholMg: 12241 })),
  }));
  return { series, name: "Esimerkkiporukka", named: true };
}

export async function handleDemoChartPage(ctx: BotContext, data: string) {
  const now = ctx.kili.services.deps.now();
  await swapChartPage(ctx, await chartPage(demoChartSource(now), now, parseIntStrict(data) || 0, CB_CHART_DEMO));
}

async function swapChartPage(ctx: BotContext, page: Awaited<ReturnType<typeof chartPage>>) {
  if (!page) return;
  await ctx
    .editMessageMedia(
      { type: "photo", media: page.photo, caption: page.caption, parse_mode: "HTML" },
      { reply_markup: { inline_keyboard: page.keyboard } },
    )
    .catch((e) => console.error("Could not change chart page:", describeError(e)));
}

export const COMMANDS: CommandDef[] = [
  {
    name: "start",
    description: "Bläkkiskili-valikko", en: "Bläkkiskili menu", sv: "Bläkkiskili-meny",
    scope: "private",
    // Adding the bot to a group with a ?startgroup link (the website's button) sends /start there.
    inGroup: S.start_in_group,
    needsUser: false,
    // Deep links from inline-mode buttons: /start juo, /start tunnus
    run: async (ctx, p, args) => {
      if (args === "juo" && p) return sendView(ctx, juoView(ctx, p));
      if (args === "tunnus" && ctx.kili.identityId) {
        ctx.kili.services.pending.set(ctx.kili.identityId, { kind: "register", step: "weight" });
        return sendView(ctx, registerView(S.register.on_select));
      }
      return sendView(ctx, startView(ctx));
    },
  },
  {
    name: "promillet",
    description: "näytä sinun tai ryhmän promillet", en: "show your or the group's permilles", sv: "visa din eller gruppens promille",
    scope: "all",
    needsUser: false,
    run: (ctx, p) => (isPrivate(ctx) ? (p ? personalSummary(ctx, p) : sendHtml(ctx, S.user404)) : groupListing(ctx, "permilles")),
  },
  {
    name: "annokset",
    description: "näytä ryhmän veressä olevat annokset", en: "show the standard drinks in the group's blood", sv: "visa alkoholportionerna i gruppens blod",
    scope: "all",
    needsUser: false,
    run: (ctx, p) => (isPrivate(ctx) ? (p ? personalSummary(ctx, p) : sendHtml(ctx, S.user404)) : groupListing(ctx, "standardDrinks")),
  },
  { name: "kuvaaja", description: "promillekuvaaja: 24 h + ennuste", en: "permille chart: 24 h + forecast", sv: "promillediagram: 24 h + prognos", scope: "all", needsUser: false, run: (ctx, p) => chart(ctx, p) },
  { name: "moro", description: "liity ryhmän listauksiin", en: "join the group's lists", sv: "gå med i gruppens listor", scope: "group", needsUser: false, run: async (ctx, p) => {
      if (!p?.acceptedTerms) return void (await askToRegister(ctx, chatTitle(ctx)));
      ctx.kili.services.groups.join(p.id, ctx.chat!.id, "title" in ctx.chat! ? ctx.chat.title : undefined);
      await sendHtml(ctx, fmt(S.commands.moro, { chat_title: chatTitle(ctx) }));
    } },
  { name: "poistu", description: "poistu ryhmän listauksista", en: "leave the group's lists", sv: "lämna gruppens listor", scope: "group", needsUser: true, run: async (ctx, p) => {
      ctx.kili.services.groups.leave(p!.id, ctx.chat!.id);
      await sendHtml(ctx, fmt(S.commands.poistu, { chat_title: chatTitle(ctx) }));
    } },
  { name: "nimeton", description: "näy ryhmien näyttölinkeissä nimettömänä", en: "appear anonymously on groups' screen links", sv: "visas anonymt i gruppernas skärmlänkar", scope: "private", needsUser: true,
    enabled: (c) => c.web.enabled, run: (ctx, p) => sendView(ctx, anonymityView(ctx, p!)) },
  { name: "yhteenveto", description: "illan yhteenveto: kuvaaja, juomat ja vilkkain tunti", en: "the night's summary: chart, drinks and busiest hour", sv: "kvällens sammanfattning: diagram, drycker och livligaste timme", scope: "group", needsUser: false, run: (ctx) => recap(ctx) },
  { name: "stats", description: "kulutustilastot juomina, esim. /stats 7", en: "consumption stats in drinks, e.g. /stats 7", sv: "konsumtionsstatistik i drycker, t.ex. /stats 7", scope: "all", needsUser: false, run: (ctx, p, a) => stats(ctx, p, a, "count") },
  { name: "stats2", description: "kulutustilastot annoksina, esim. /stats2 7", en: "consumption stats in standard drinks, e.g. /stats2 7", sv: "konsumtionsstatistik i portioner, t.ex. /stats2 7", scope: "all", needsUser: false, run: (ctx, p, a) => stats(ctx, p, a, "grams") },
  { name: "juoma", description: "lisää juoma", en: "add a drink", sv: "lägg till en dryck", scope: "private", needsUser: true, run: (ctx, p) => sendView(ctx, juoView(ctx, p!)) },
  { name: "kalja033", description: "pikanäppäin 0.33l 4.7% oluelle", en: "shortcut for a 0.33l 4.7% beer", sv: "genväg för en öl på 0.33l 4.7%", scope: "private", needsUser: true, run: (ctx, p) => drinkShortcut(ctx, p!, KALJA033) },
  { name: "kalja05", description: "pikanäppäin 0.5l 4.7% oluelle", en: "shortcut for a 0.5l 4.7% beer", sv: "genväg för en öl på 0.5l 4.7%", scope: "private", needsUser: true, run: (ctx, p) => drinkShortcut(ctx, p!, KALJA05) },
  { name: "jalkikellotus", description: "kellota unohtuneet juomat", en: "log forgotten drinks", sv: "logga glömda drycker", scope: "private", needsUser: true, run: async (ctx, p) => {
      ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "late", drinks: [] });
      await sendView(ctx, lateView(S.juo.late.on_select));
    } },
  { name: "laatta", description: "poista viimeisin juoma", en: "remove your latest drink", sv: "ta bort din senaste dryck", scope: "private", needsUser: true, run: async (ctx) => sendView(ctx, await renderNode(ctx, "ju")) },
  { name: "tunnus", description: "luo tai päivitä tunnus", en: "create or update your account", sv: "skapa eller uppdatera ditt konto", scope: "private", needsUser: false, run: async (ctx) => {
      ctx.kili.services.pending.set(ctx.kili.identityId!, { kind: "register", step: "weight" });
      await sendView(ctx, registerView(S.register.on_select));
    } },
  { name: "tuo", description: "tuo tiedot vanhasta Bläkkisvuohesta", en: "import data from the old Bläkkisvuohi", sv: "importera data från den gamla Bläkkisvuohi", scope: "private", needsUser: false, run: (ctx) => sendView(ctx, importIntro(ctx)) },
  { name: "data", description: "lataa vanhat CSV-tiedostot zip-pakettina", en: "download the old CSV files as a zip", sv: "ladda ner de gamla CSV-filerna som zip", scope: "private", needsUser: false, run: (ctx) => sendExport(ctx, ctx.from!.id) },
  { name: "tiedot", description: "lataa kaikki tallennetut tietosi", en: "download all your stored data", sv: "ladda ner alla dina lagrade uppgifter", scope: "private", needsUser: false, run: (ctx) => sendGdprExport(ctx) },
  { name: "yhdista", description: "yhdistä tunnus toisesta palvelusta koodilla", en: "link an account from another service with a code", sv: "koppla ihop ett konto från en annan tjänst med en kod", scope: "private", needsUser: false,
    enabled: (c) => c.accountLinking, run: (ctx, _p, args) => redeemLinkCode(ctx, args) },
  { name: "web", description: "kirjaudu verkkosivulle tai avaa ryhmän sivu", en: "sign in to the website or open the group's page", sv: "logga in på webbplatsen eller öppna gruppens sida", scope: "all", needsUser: true,
    enabled: (c) => c.web.enabled, run: (ctx, p) => (isPrivate(ctx) ? sendWebLogin(ctx, p!) : sendGroupPage(ctx, p!)) },
  { name: "mittaus", description: "alkometrin lukema arvion rinnalle, esim. /mittaus 0,45", en: "a breathalyzer reading beside the estimate, e.g. /mittaus 0.45", sv: "ett alkometervärde vid sidan av uppskattningen, t.ex. /mittaus 0,45", scope: "private", needsUser: true,
    run: (ctx, p, args) => sendHtml(ctx, measurementText(ctx, p!, args)) },
  { name: "whoami", description: "näytä omat tietosi", en: "show your details", sv: "visa dina uppgifter", scope: "private", needsUser: true, run: (ctx, p) => sendHtml(ctx, whoamiText(p!)) },
  { name: "help", description: "ohjeet", en: "help", sv: "hjälp", scope: "all", needsUser: false, run: (ctx) =>
      sendHtml(ctx, fmt(S.commands.help, { web: raw(ctx.kili.config.web.enabled ? S.commands.help_web : "") })) },
  { name: "komennot", description: "kaikki komennot", en: "all commands", sv: "alla kommandon", scope: "all", needsUser: false, run: (ctx) =>
      sendHtml(ctx, `${S.commands.list_title}\n\n` + COMMANDS.filter((c) => !c.name.startsWith("admin") && isEnabled(c, ctx.kili.config)).map((c) => `/${c.name} - ${escapeHtml(describe(c, currentLocale()))}`).join("\n")) },
  { name: "terms", description: "käyttöehdot", en: "terms of use", sv: "användarvillkor", scope: "all", needsUser: false, run: (ctx) => sendHtml(ctx, termsHtml(ctx.kili.config)) },
  { name: "about", description: "tietoa botista", en: "about the bot", sv: "om boten", scope: "all", needsUser: false, run: (ctx) => sendHtml(ctx, fmt(S.about, contactExtras(ctx.kili.config))) },
  { name: "admin_kuvaaja", description: "kuvaajan sivutuksen esimerkki (admin)", en: "chart paging example (admin)", sv: "exempel på diagramsidor (admin)", scope: "private", needsUser: false, run: async (ctx) => {
      if (!ctx.from || !ctx.kili.config.adminIds.includes(ctx.from.id)) return sendHtml(ctx, S.unauthorized);
      const now = ctx.kili.services.deps.now();
      const page = (await chartPage(demoChartSource(now), now, 0, CB_CHART_DEMO))!;
      await ctx.replyWithPhoto(page.photo, { caption: page.caption, parse_mode: "HTML", reply_markup: { inline_keyboard: page.keyboard } });
    } },
  { name: "admin_stats", description: "botin tilastot (admin)", en: "bot statistics (admin)", sv: "botens statistik (admin)", scope: "private", needsUser: false, run: async (ctx) => {
      if (!ctx.from || !ctx.kili.config.adminIds.includes(ctx.from.id)) return sendHtml(ctx, S.unauthorized);
      return sendHtml(ctx, adminStatsText(ctx));
    } },
];

export function registerCommands(bot: Bot<BotContext>) {
  for (const def of COMMANDS) {
    bot.command(def.name, async (ctx) => {
      if (!isEnabled(def, ctx.kili.config)) return ctx.chat?.type === "private" ? sendHtml(ctx, S.unknown_text) : undefined;
      ctx.kili.services.stats.recordCommand(def.name);
      const priv = isPrivate(ctx);
      if (def.scope === "private" && !priv) return sendHtml(ctx, def.inGroup ?? S.use_only_in_private);
      if (def.scope === "group" && priv) return sendHtml(ctx, S.use_only_in_chats);

      const { identityId, services } = ctx.kili;
      // A command abandons whatever typed-input flow was in progress.
      if (priv && identityId) services.pending.clear(identityId);

      if (!priv && ctx.chat) {
        const adopted = await adoptLegacyMembers(ctx);
        if (adopted > 0) await sendHtml(ctx, fmt(S.commands.adopted, { count: adopted }));
      }

      const profile = ctx.kili.profile;
      if (def.needsUser && !profile) return sendHtml(ctx, priv ? S.user404 : S.user404_group);
      if (def.needsUser && profile && !profile.acceptedTerms) return sendHtml(ctx, S.terms_required);
      await def.run(ctx, profile, typeof ctx.match === "string" ? ctx.match : "");
      // The group's photo on the website's event screens needs its chat id. After the command, so
      // a group /moro just created counts too.
      if (!priv && ctx.chat && ctx.kili.config.web.enabled) services.groups.rememberChat(ctx.chat.id);
    });
  }
}

const isEnabled = (def: CommandDef, config: Config) => def.enabled?.(config) ?? true;

const describe = (def: CommandDef, locale: Locale) => (locale === "en" ? def.en : locale === "sv" ? def.sv : def.description);

/** /yhdista KOODI: links this Telegram login to an account made on another platform. */
async function redeemLinkCode(ctx: BotContext, args: string) {
  if (!ctx.from) return sendHtml(ctx, S.commands.yhdista.usage);
  return sendHtml(ctx, redeemLinkCodeText(ctx, { platform: "telegram", platformUserId: ctx.from.id }, args));
}

/** Links the login `ref` to the account whose code `args` is; the reply. Sets the context's profile. */
export function redeemLinkCodeText(ctx: MenuCtx, ref: IdentityRef, args: string): string {
  const { services } = ctx.kili;
  const t = S.commands.yhdista;
  if (!args.trim()) return t.usage;
  const r = services.identities.redeemLinkCode(args, ref);
  if (!r.ok) return t[r.reason];
  const profile = services.accounts.get(r.accountId)!;
  ctx.kili.profile = profile;
  return fmt(t.done, { name: profile.name });
}

const sendWebLogin = (ctx: BotContext, p: Profile) => sendHtml(ctx, webLoginText(ctx, p));

/**
 * /web: a single-use link that signs this account in on the website. The token is in the URL
 * fragment, which browsers never send to servers, so it doesn't end up in any access log.
 */
export function webLoginText(ctx: MenuCtx, p: Profile): string {
  const { services, config, identityId } = ctx.kili;
  const { token } = services.webSessions.createLoginLink(p.id, identityId);
  const link = webLink(`${config.web.origin}/login#t=${token}`, S.links.open_site);
  return fmt(S.commands.web, { link, minutes: LOGIN_LINK_TTL_MS / MINUTE_MS });
}

/** /web in a group: a link to the group's page on the website. Signing in is left to /web in private. */
const sendGroupPage = (ctx: BotContext, p: Profile) =>
  sendHtml(ctx, groupPageText(ctx, p, ctx.kili.services.deps.crypto.groupKey(ctx.chat!.id), chatTitle(ctx)));

export function groupPageText(ctx: MenuCtx, p: Profile, groupId: string, title: string): string {
  const { services, config } = ctx.kili;
  // In Telegram it opens in the Mini App, signed in (a group chat can't have a web_app button).
  const path = `/groups/${groupId}`;
  const app = ctx.kili.platform.appLink(path);
  const site = `${config.web.origin}${path}`;
  const link = webLink(app ?? site, S.links.open_group);
  const t = S.commands.web_group;
  const join = services.groups.isMemberOf(p.id, groupId) ? "" : t.join;
  // The browser's link stays beside the app's: nobody has to use the Mini App.
  return app ? fmt(t.text_app, { chat_title: title, link, join, web_link: webLink(site, S.links.here) }) : fmt(t.text, { chat_title: title, link, join });
}

/** /whoami */
export const whoamiText = (p: Profile) =>
  fmt(S.commands.whoami, { name: p.name, weight: p.weight, height: p.height, gender: p.gender === "mies" ? S.male : S.female, created: dateTime(p.createdAt) });

/** /admin_stats */
export function adminStatsText(ctx: MenuCtx): string {
  const g = ctx.kili.services.stats.global();
  return fmt(S.commands.admin_stats, {
    users: g.users, active14: g.activeUsers14, active7: g.activeUsers7,
    groups: g.groups, groups14: g.activeGroups14, groups7: g.activeGroups7, drinks: g.drinks,
    list: g.top.map((value, i) => `${i + 1}. ${value}`).join("\n"),
  });
}

// Telegram drops links to localhost (and other plain-http hosts) from HTML, which leaves only the
// link text. For those (development) show the URL itself, to copy into a browser.
export const webLink = (url: string, text: string) =>
  url.startsWith("https://") ? raw(`<a href="${escapeAttribute(url)}">${escapeHtml(text)}</a>`) : raw(`<code>${escapeHtml(url)}</code>`);

/** Commands shown in Telegram's "/" menu, described in `locale`. */
export function commandMenus(config: Config, locale: Locale = "fi") {
  const toMenu = (scopes: Scope[]) =>
    COMMANDS.filter((c) => scopes.includes(c.scope) && !c.name.startsWith("admin") && isEnabled(c, config)).map((c) => ({
      command: c.name,
      description: describe(c, locale),
    }));
  return { private: toMenu(["private", "all"]), group: toMenu(["group", "all"]) };
}
