// The admin page's metrics and its CSV and Excel export, in the language on screen. Reads its texts
// straight from the admin area (not `T`, which needs Svelte's runes) so bun's tests can import it.
import { ADMIN_GROUP_KINDS, type AdminView, type Locale } from "#shared/api.ts";
import { toCsv } from "#core/csv.ts";
import { distribution, type Distribution } from "#core/distribution.ts";
import admin from "./i18n/admin.ts";

export interface AdminMetric extends Distribution {
  label: string;
  unit: string;
}

export interface AdminExportSheet {
  name: string;
  columns: string[];
  rows: (string | number)[][];
}

const texts = (locale: Locale) => admin[locale].export;

export function adminMetrics(view: AdminView, locale: Locale = "fi"): AdminMetric[] {
  const m = texts(locale).metrics;
  return [
    { label: m.drinks_per_day, unit: m.drinks_per_day_unit, ...distribution(view.bot.dailyActivity.map((day) => day.drinks)) },
    { label: m.users_per_day, unit: m.users_per_day_unit, ...distribution(view.bot.dailyActivity.map((day) => day.newUsers)) },
    { label: m.groups_per_day, unit: m.groups_per_day_unit, ...distribution(view.bot.dailyActivity.map((day) => ADMIN_GROUP_KINDS.reduce((sum, kind) => sum + day.newGroups[kind], 0))) },
    { label: m.drinks_per_account, unit: m.drinks_per_account_unit, ...view.bot.distributions.drinksPerActiveUser30 },
    { label: m.members_per_group, unit: m.members_per_group_unit, ...view.bot.distributions.membersPerGroup },
    { label: m.uses_per_command, unit: m.uses_per_command_unit, ...distribution(view.bot.commandUsage.map((command) => command.count)) },
  ];
}

export function adminExportSheets(view: AdminView, locale: Locale = "fi"): AdminExportSheet[] {
  const { sheets, columns: c, units: u, summary: s } = texts(locale);
  const groupKinds = admin[locale].trends.group_kinds;
  const summary: (string | number)[][] = [
    [s.users, view.bot.users, u.accounts],
    [s.new_users7, view.bot.newUsers7, u.accounts],
    [s.new_users30, view.bot.newUsers30, u.accounts],
    [s.active_users7, view.bot.activeUsers7, u.accounts],
    [s.active_users14, view.bot.activeUsers14, u.accounts],
    [s.active_users30, view.bot.activeUsers30, u.accounts],
    [s.groups, view.bot.groups, u.groups],
    [s.telegram_groups, view.bot.telegramGroups, u.groups],
    [s.discord_groups, view.bot.discordGroups, u.groups],
    [s.web_groups, view.web.webGroups, u.groups],
    [s.web_groups30, view.web.webGroups30, u.groups],
    [s.active_groups7, view.bot.activeGroups7, u.groups],
    [s.active_groups14, view.bot.activeGroups14, u.groups],
    [s.active_groups30, view.bot.activeGroups30, u.groups],
    [s.memberships, view.bot.groupMembers, u.memberships],
    [s.drinks, view.bot.drinks, u.logs],
    [s.drinks24h, view.bot.drinks24h, u.logs],
    [s.drinks7, view.bot.drinks7, u.logs],
    [s.drinks30, view.bot.drinks30, u.logs],
    [s.favorites, view.bot.favorites, u.favorites],
    [s.calibration_readings, view.bot.calibrationReadings, u.readings],
    [s.calibration_accounts, view.bot.calibrationAccounts, u.accounts],
    [s.alcohol, Math.round(view.bot.alcoholGrams), u.grams],
    [s.sessions, view.web.sessions, u.sessions],
    [s.session_accounts, view.web.accounts, u.accounts],
    [s.web_active1, view.web.activeAccounts1, u.accounts],
    [s.web_active7, view.web.activeAccounts7, u.accounts],
    [s.web_active30, view.web.activeAccounts30, u.accounts],
    [s.sessions7, view.web.sessions7, u.sessions],
    [s.sessions30, view.web.sessions30, u.sessions],
    [s.live, view.web.liveViewers, u.connections],
    [s.jams, view.web.activeJams, u.invites],
    [s.screen_links, view.web.screenLinks, u.links],
    [s.screen_links30, view.web.screenLinks30, u.links],
    [s.catalogue_ready, view.catalogue.ready ? 1 : 0, u.yes_no],
    [s.catalogue_drinks, view.catalogue.ready ? view.catalogue.drinks : 0, u.catalogue],
    [s.custom_products, view.customProducts.total, u.products],
    [s.reported, view.reported.length, u.products],
  ];
  const hourly = view.bot.hourlyActivity.map((point) => [point.hour, point.drinks, point.newUsers]);
  const daily = view.bot.dailyActivity.map((day) => [day.day, day.drinks, day.newUsers, ...ADMIN_GROUP_KINDS.map((kind) => day.newGroups[kind])]);
  const commands = view.bot.commandUsage.map((command) => [`/${command.name}`, command.count]);
  const platforms = view.bot.identityPlatforms.map((p) => [p.platform, p.count, view.bot.users ? Math.round((p.count / view.bot.users) * 1000) / 10 : 0, p.only, p.web30]);
  const metrics = adminMetrics(view, locale).map((metric) => [metric.label, metric.average, metric.median, metric.sampleSize, metric.unit]);

  return [
    { name: sheets.summary, columns: [c.metric, c.value, c.unit], rows: summary },
    { name: sheets.hourly, columns: [c.hour_utc, c.drinks, c.new_users], rows: hourly },
    { name: sheets.daily, columns: [c.day_utc, c.drinks, c.new_users, ...ADMIN_GROUP_KINDS.map((kind) => `${c.new_groups} · ${groupKinds[kind]}`)], rows: daily },
    { name: sheets.commands, columns: [c.command, c.uses], rows: commands },
    { name: sheets.logins, columns: [c.service, c.identities, c.share, c.only_login, c.web30], rows: platforms },
    { name: sheets.distributions, columns: [c.metric, c.mean, c.median, c.sample, c.unit], rows: metrics },
  ];
}

export function adminCsv(view: AdminView, locale: Locale = "fi"): string {
  const { sheets: names, columns: c, units: u } = texts(locale);
  const header = [c.table, c.metric, c.day, c.category, c.value, c.unit];
  const rows: Record<string, string | number>[] = [];
  const sheets = adminExportSheets(view, locale);
  const add = (table: string, metric: string, value: number, unit: string, date = "", category = "") =>
    rows.push(Object.fromEntries([table, metric, date, category, value, unit].map((v, i) => [header[i]!, v])));

  for (const [label, value, unit] of sheets[0]!.rows) add(names.summary, String(label), Number(value), String(unit));
  for (const hour of view.bot.hourlyActivity) {
    add(names.hourly, c.drinks, hour.drinks, u.logs, hour.hour);
    add(names.hourly, c.new_users, hour.newUsers, u.accounts, hour.hour);
  }
  for (const day of view.bot.dailyActivity) {
    add(names.daily, c.drinks, day.drinks, u.logs, day.day);
    add(names.daily, c.new_users, day.newUsers, u.accounts, day.day);
    for (const kind of ADMIN_GROUP_KINDS) add(names.daily, c.new_groups, day.newGroups[kind], u.groups, day.day, admin[locale].trends.group_kinds[kind]);
  }
  for (const [command, count] of sheets[3]!.rows) add(names.commands, c.uses, Number(count), u.times, "", String(command));
  for (const [platform, count, share, only, web30] of sheets[4]!.rows) {
    add(names.logins, c.identities, Number(count), u.accounts, "", String(platform));
    add(names.logins, c.share, Number(share), "%", "", String(platform));
    add(names.logins, c.only_login, Number(only), u.accounts, "", String(platform));
    add(names.logins, c.web30, Number(web30), u.accounts, "", String(platform));
  }
  for (const metric of adminMetrics(view, locale)) {
    add(names.distributions, `${metric.label} · ${c.mean.toLowerCase()}`, metric.average, metric.unit);
    add(names.distributions, `${metric.label} · ${c.median.toLowerCase()}`, metric.median, metric.unit);
    add(names.distributions, `${metric.label} · ${c.sample.toLowerCase()}`, metric.sampleSize, u.observations);
  }

  return toCsv(header, rows);
}
