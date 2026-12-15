import type { AdminView } from "../../../shared/api.ts";
import { toCsv } from "../../../src/lib/csv.ts";
import { distribution, type Distribution } from "../../../src/lib/distribution.ts";

export interface AdminMetric extends Distribution {
  label: string;
  unit: string;
}

export interface AdminExportSheet {
  name: string;
  columns: string[];
  rows: (string | number)[][];
}

const dailyDistributions = (view: AdminView): AdminMetric[] => [
  {
    label: "Juomakirjauksia päivässä · 30 vrk",
    unit: "kirjausta/päivä",
    ...distribution(view.bot.dailyActivity.map((day) => day.drinks)),
  },
  {
    label: "Uusia käyttäjätilejä päivässä · 30 vrk",
    unit: "tiliä/päivä",
    ...distribution(view.bot.dailyActivity.map((day) => day.newUsers)),
  },
];

export function adminMetrics(view: AdminView): AdminMetric[] {
  return [
    ...dailyDistributions(view),
    {
      label: "Juomia aktiivista tiliä kohti · 30 vrk",
      unit: "juomaa/tili",
      ...view.bot.distributions.drinksPerActiveUser30,
    },
    {
      label: "Jäsenyyksiä ryhmää kohti",
      unit: "jäsenyyttä/ryhmä",
      ...view.bot.distributions.membersPerGroup,
    },
    {
      label: "Käyttökertoja käytettyä komentoa kohti",
      unit: "käyttökertaa/komento",
      ...distribution(view.bot.commandUsage.map((command) => command.count)),
    },
  ];
}

export function adminExportSheets(view: AdminView): AdminExportSheet[] {
  const summary: (string | number)[][] = [
    ["Käyttäjätilit", view.bot.users, "tiliä"],
    ["Uudet käyttäjätilit · 7 vrk", view.bot.newUsers7, "tiliä"],
    ["Uudet käyttäjätilit · 30 vrk", view.bot.newUsers30, "tiliä"],
    ["Aktiiviset käyttäjätilit · 7 vrk", view.bot.activeUsers7, "tiliä"],
    ["Aktiiviset käyttäjätilit · 14 vrk", view.bot.activeUsers14, "tiliä"],
    ["Aktiiviset käyttäjätilit · 30 vrk", view.bot.activeUsers30, "tiliä"],
    ["Ryhmät", view.bot.groups, "ryhmää"],
    ["Telegram-ryhmät", view.bot.telegramGroups, "ryhmää"],
    ["Discord-palvelimet", view.bot.discordGroups, "ryhmää"],
    ["Verkkoryhmät", view.web.webGroups, "ryhmää"],
    ["Verkkoryhmät luotu · 30 vrk", view.web.webGroups30, "ryhmää"],
    ["Aktiiviset ryhmät · 7 vrk", view.bot.activeGroups7, "ryhmää"],
    ["Aktiiviset ryhmät · 14 vrk", view.bot.activeGroups14, "ryhmää"],
    ["Aktiiviset ryhmät · 30 vrk", view.bot.activeGroups30, "ryhmää"],
    ["Ryhmäjäsenyydet", view.bot.groupMembers, "jäsenyyttä"],
    ["Juomakirjaukset", view.bot.drinks, "kirjausta"],
    ["Juomakirjaukset · 24 h", view.bot.drinks24h, "kirjausta"],
    ["Juomakirjaukset · 7 vrk", view.bot.drinks7, "kirjausta"],
    ["Juomakirjaukset · 30 vrk", view.bot.drinks30, "kirjausta"],
    ["Suosikkijuomat", view.bot.favorites, "suosikkia"],
    ["Kalibrointimittaukset", view.bot.calibrationReadings, "mittausta"],
    ["Kalibrointimittauksia kirjanneet tilit", view.bot.calibrationAccounts, "tiliä"],
    ["Kirjattu alkoholi", Math.round(view.bot.alcoholGrams), "grammaa"],
    ["Voimassa olevat selainistunnot", view.web.sessions, "istuntoa"],
    ["Käyttäjätilit voimassa olevissa istunnoissa", view.web.accounts, "tiliä"],
    ["Aktiiviset verkkotilit · 24 h", view.web.activeAccounts1, "tiliä"],
    ["Aktiiviset verkkotilit · 7 vrk", view.web.activeAccounts7, "tiliä"],
    ["Aktiiviset verkkotilit · 30 vrk", view.web.activeAccounts30, "tiliä"],
    ["Uudet selainistunnot · 7 vrk", view.web.sessions7, "istuntoa"],
    ["Uudet selainistunnot · 30 vrk", view.web.sessions30, "istuntoa"],
    ["Avoimet reaaliaikayhteydet", view.web.liveViewers, "yhteyttä"],
    ["Voimassa olevat pikakutsut", view.web.activeJams, "kutsua"],
    ["Voimassa olevat näyttölinkit", view.web.screenLinks, "linkkiä"],
    ["Näyttölinkkejä luotu · 30 vrk", view.web.screenLinks30, "linkkiä"],
    ["Alkon katalogi ladattu", view.catalogue.ready ? 1 : 0, "0 = ei, 1 = kyllä"],
    ["Alkon katalogituotteet", view.catalogue.ready ? view.catalogue.drinks : 0, "tuotetta; 0 jos katalogia ei ole ladattu"],
    ["Käyttäjien lisäämät tuotteet", view.customProducts.total, "tuotetta"],
    ["Ilmoitetut tuotteet", view.reported.length, "tuotetta"],
  ];
  const hourly = view.bot.hourlyActivity.map((point) => [point.hour, point.drinks, point.newUsers]);
  const daily = view.bot.dailyActivity.map((day) => [day.day, day.drinks, day.newUsers]);
  const commands = view.bot.commandUsage.map((command) => [`/${command.name}`, command.count]);
  const platforms = view.bot.identityPlatforms.map((platform) => [platform.platform, platform.count]);
  const metrics = adminMetrics(view).map((metric) => [metric.label, metric.average, metric.median, metric.sampleSize, metric.unit]);

  return [
    { name: "Yhteenveto", columns: ["Mittari", "Arvo", "Yksikkö"], rows: summary },
    { name: "Tuntikehitys", columns: ["Tunti (UTC)", "Juomakirjaukset", "Uudet käyttäjätilit"], rows: hourly },
    { name: "Päiväkehitys", columns: ["Päivä (UTC)", "Juomakirjaukset", "Uudet käyttäjätilit"], rows: daily },
    { name: "Komennot", columns: ["Komento", "Käyttökerrat"], rows: commands },
    { name: "Kirjautumistavat", columns: ["Palvelu", "Tunnistetilit"], rows: platforms },
    { name: "Jakaumat", columns: ["Mittari", "Keskiarvo", "Mediaani", "Otoskoko", "Yksikkö"], rows: metrics },
  ];
}

export function adminCsv(view: AdminView): string {
  const rows: Record<string, string | number>[] = [];
  const sheets = adminExportSheets(view);
  const add = (
    table: string,
    metric: string,
    value: number,
    unit: string,
    date = "",
    category = "",
  ) => rows.push({ Taulukko: table, Mittari: metric, Päivä: date, Luokka: category, Arvo: value, Yksikkö: unit });

  for (const [label, value, unit] of sheets[0]!.rows) add("Yhteenveto", String(label), Number(value), String(unit));
  for (const hour of view.bot.hourlyActivity) {
    add("Tuntikehitys", "Juomakirjaukset", hour.drinks, "kirjausta", hour.hour);
    add("Tuntikehitys", "Uudet käyttäjätilit", hour.newUsers, "tiliä", hour.hour);
  }
  for (const day of view.bot.dailyActivity) {
    add("Päiväkehitys", "Juomakirjaukset", day.drinks, "kirjausta", day.day);
    add("Päiväkehitys", "Uudet käyttäjätilit", day.newUsers, "tiliä", day.day);
  }
  for (const [command, count] of sheets[3]!.rows) add("Komennot", "Käyttökerrat", Number(count), "kertaa", "", String(command));
  for (const [platform, count] of sheets[4]!.rows) add("Kirjautumistavat", "Tunnistetilit", Number(count), "tiliä", "", String(platform));
  for (const metric of adminMetrics(view)) {
    add("Jakaumat", `${metric.label} · keskiarvo`, metric.average, metric.unit);
    add("Jakaumat", `${metric.label} · mediaani`, metric.median, metric.unit);
    add("Jakaumat", `${metric.label} · otoskoko`, metric.sampleSize, "havaintoa");
  }

  return toCsv(["Taulukko", "Mittari", "Päivä", "Luokka", "Arvo", "Yksikkö"], rows);
}