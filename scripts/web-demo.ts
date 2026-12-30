// Starts the website against a throwaway in-memory database with a demo user and some drinks,
// so the UI can be tried without Telegram or your real data:
//
//   bun run web:build && bun run web:demo
//
// It prints a sign-in link. Nothing here touches .env, the real database or the bot.

import { openDatabase } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { alcoholMgFromClPercent, MINUTE_MS } from "../src/lib/units.ts";
import { createServices } from "../src/services/index.ts";
import { nightOf } from "../src/lib/hangover.ts";
import { Products } from "../src/services/products.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import { startWebServer } from "../src/server/server.ts";
import { loadConfig, type Config } from "../src/config.ts";
import { Load } from "../src/ops/load.ts";
import { LoadHistory } from "../src/ops/loadhistory.ts";
import { Machine } from "../src/ops/machine.ts";
import { JobLog, startJobs } from "../src/ops/scheduler.ts";
import { Traffic } from "../src/ops/traffic.ts";
import type { AdminLoadSample } from "../shared/api.ts";

const port = Number(process.env.DEMO_PORT ?? 8082);
// DEMO_HOST=127.0.0.1 for the Spotify test (RUNBOOK §13): Spotify doesn't send people back to localhost.
const origin = `http://${process.env.DEMO_HOST ?? "localhost"}:${port}`;
// The demo needs no .env: the required variables get placeholders (the bot itself isn't started).
process.env.BOT_TOKEN ??= "0:demo";
process.env.APP_SECRET ??= "demo-secret-demo-secret-demo-secret-1";
const loaded = loadConfig();
const config: Config = {
  ...loaded,
  botToken: "0:demo",
  // the demo user, so /admin can be tried; DEMO_ADMIN=0 for an ordinary user (scripts/pwa-screenshots.ts)
  adminIds: process.env.DEMO_ADMIN === "0" ? [] : [1],
  web: { enabled: true, origin, port, distDir: process.env.WEB_DIST ?? "./web/build", castAppId: loaded.web.castAppId, spotify: loaded.web.spotify },
};

const products = new Products({ url: process.env.ALKOMETRIIKKA_URL ?? "https://alkometriikka.fi/data.minimal.json" });
await products.refresh().then(() => console.log(`Catalogue: ${products.count} products`)).catch(() => console.log("Catalogue unavailable (offline?): search is empty"));

const services = createServices(
  (() => {
    const crypto = createCrypto("demo-secret-demo-secret-demo-secret-1");
    return { db: openDatabase(":memory:", crypto), crypto, now: () => Date.now() };
  })(),
  // Barcodes beyond the catalogue's EAN column are asked from the API Worker only when it is set.
  { products, barcodes: new Barcodes({ url: loaded.barcodesUrl, token: loaded.barcodesToken }), groupEvents: config.groupEvents || !!process.env.DEMO_EVENT },
);
const demo = services.accounts.register({ platform: "telegram", platformUserId: 1 }, { name: "demo", fullName: "Demo Henkilö", weight: 75, height: 178, gender: "mies" }).profile;
const now = Date.now();
// DEMO_MORNING=1: tonight's drinks ended 7 h ago instead, so the home page asks how the morning feels
// (kept inside one noon-to-noon night, which the question is about)
const morningEnd = now - 7 * 60 * MINUTE_MS;
const morningNight = nightOf(morningEnd);
for (const [ago, preset] of [[200, "b33a"], [140, "b50"], [85, "s40"], [30, "b33b"]] as const) {
  const p = findPreset(preset)!;
  const at = process.env.DEMO_MORNING ? Math.max(morningNight.from + MINUTE_MS, morningEnd - (ago - 30) * MINUTE_MS) : now - ago * MINUTE_MS;
  services.drinks.add(demo.id, p.mg, p.name, { at, kcal: p.kcal });
}
// Earlier evenings, for the logbook
for (const [days, presets] of [[2, ["b33a", "b33a", "w16"]], [6, ["b50", "b50", "s40", "b50"]], [13, ["w16", "w16"]], [40, ["b33b", "s40"]]] as const) {
  presets.forEach((id, i) => {
    const p = findPreset(id)!;
    services.drinks.add(demo.id, p.mg, p.name, { at: now - days * 24 * 60 * MINUTE_MS - (180 - i * 50) * MINUTE_MS, kcal: p.kcal });
  });
}
services.drinks.add(demo.id, alcoholMgFromClPercent(4, 40), "Oma juoma - 4cl 40%", { at: now - 6 * 24 * 60 * MINUTE_MS + 30 * MINUTE_MS });
// Two years of nights before that, mostly Fridays and Saturdays, for the year review (/year)
{
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const menu = [
    { mg: alcoholMgFromClPercent(33, 4.6), name: "🍺 Karhu 4,6 (33 cl)", kcal: 140, w: 5 },
    { mg: alcoholMgFromClPercent(50, 4.6), name: "🍺 Karhu 4,6 (50 cl)", kcal: 210, w: 2 },
    { mg: alcoholMgFromClPercent(33, 5.5), name: "Hartwall Original Long Drink (33 cl)", kcal: 210, w: 3 },
    { mg: alcoholMgFromClPercent(4, 38), name: "🥃 Koskenkorva Viina (4 cl)", kcal: 90, w: 1 },
    ...(["w16", "b33a", "sid"] as const).map((id) => ({ mg: findPreset(id)!.mg, name: findPreset(id)!.name, kcal: findPreset(id)!.kcal, w: 2 })),
  ];
  const pick = () => {
    let r = random() * menu.reduce((s, m) => s + m.w, 0);
    return menu.find((m) => (r -= m.w) < 0) ?? menu[0]!;
  };
  for (let day = 8; day < 700; day += 1) {
    const at = new Date(now - day * 24 * 60 * MINUTE_MS);
    const weekend = at.getDay() === 5 || at.getDay() === 6;
    if (random() > (weekend ? 0.45 : 0.06)) continue;
    at.setHours(17 + Math.floor(random() * 5), Math.floor(random() * 60), 0, 0);
    const count = 1 + Math.floor(random() * (weekend ? 7 : 3));
    for (let i = 0; i < count; i++) {
      const d = pick();
      services.drinks.add(demo.id, Math.round(d.mg), d.name, { at: Math.round(at.getTime() + i * (35 + random() * 40) * MINUTE_MS), kcal: d.kcal });
    }
  }
}
// Breathalyzer readings for Calibrate: this evening, earlier evenings, and one with no drinks before it
for (const [ago, value, unit] of [
  [100, 0.32, "permille"], [10, 0.41, "permille"], [2 * 1440 - 30, 0.034, "percent"], [2 * 1440 - 90, 0.19, "permille"],
  [6 * 1440 - 20, 0.24, "mg_l"], [6 * 1440 - 60, 0.71, "permille"], [20 * 1440, 0, "permille"],
] as const) {
  services.calibration.add(demo.id, demo, { measuredAt: now - ago * MINUTE_MS, value, unit, deviceMaker: "Alcosense", deviceModel: "Elite 3", notes: null });
}
// Mixed drinks for /log, and mornings after rated for /hangovers (every past Friday and Saturday night)
services.mixes.save(demo.id, { name: "Gin tonic", parts: [{ name: "Gordon's London Dry Gin", cl: 4, percent: 37.5, kcal100: 220, productId: "000706" }, { name: "Tonic", cl: 16, percent: 0, kcal100: 35, productId: null }] });
services.mixes.save(demo.id, { name: "Lonkero kotona", parts: [{ name: "Koskenkorva", cl: 4, percent: 38, kcal100: null, productId: null }, { name: "Greippilimsa", cl: 25, percent: 0, kcal100: 40, productId: null }] });
for (const night of services.hangovers.nights(demo).filter((n) => n.drinks > 0).slice(1, 14)) {
  services.hangovers.rate(demo.id, night.night.key, night.standardDrinks > 7 ? 3 : night.standardDrinks > 5 ? 2 : night.standardDrinks > 3 ? 1 : 0);
}
// A friend, so group-style charts have two lines to show later
const friend = services.accounts.register({ platform: "telegram", platformUserId: 2 }, { name: "kaveri", fullName: "Kaveri K", weight: 62, height: 168, gender: "nainen" }).profile;
for (const ago of [150, 90, 40]) services.drinks.add(friend.id, findPreset("w16")!.mg, findPreset("w16")!.name, { at: now - ago * MINUTE_MS, kcal: 90 });

// A second account whose year review differs from the demo's in every way its sounds follow
// (#lib/year/yearsound.ts): afternoon nights midweek ("early" instead of "owl"), wine, sparkling and
// cider, nothing from 2 January to 19 March (a long break, silent months), the biggest night on
// Vappu, the latest drink at 22:15, and half as much as the year before.
const wineLover = services.accounts.register({ platform: "telegram", platformUserId: 3 }, { name: "viinitar", fullName: "Viinitär", weight: 64, height: 170, gender: "nainen" }).profile;
{
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const menu = [
    { mg: alcoholMgFromClPercent(16, 13), name: "🍷 Punaviini (16 cl)", kcal: 130 },
    { mg: alcoholMgFromClPercent(12, 12), name: "🍷 Valkoviini (12 cl)", kcal: 90 },
    { mg: alcoholMgFromClPercent(12, 11.5), name: "🥂 Kuohuviini (12 cl)", kcal: 85 },
    { mg: alcoholMgFromClPercent(33, 4.7), name: "🍏 Päärynäsiideri (33 cl)", kcal: 150 },
    { mg: alcoholMgFromClPercent(4, 40), name: "🥃 Konjakki (4 cl)", kcal: 100 },
  ];
  const pick = () => menu[Math.min(menu.length - 1, Math.floor(random() ** 1.3 * menu.length))]!;
  const night = (start: Date, count: number, gapMin = 50, chosen?: (typeof menu)[number][]) => {
    for (let i = 0; i < count; i++) {
      const at = start.getTime() + i * gapMin * MINUTE_MS;
      if (at >= now - 60 * MINUTE_MS) return;
      const d = chosen?.[i % chosen.length] ?? pick();
      services.drinks.add(wineLover.id, Math.round(d.mg), d.name, { at, kcal: d.kcal });
    }
  };
  const today = new Date(now);
  // the year /year opens on: this one in December, else the last
  const year = today.getMonth() === 11 ? today.getFullYear() : today.getFullYear() - 1;
  const days = (y: number, from: Date, to: Date, perWeek: number, drinks: [number, number]) => {
    for (const d = new Date(from); d < to; d.setDate(d.getDate() + 1)) {
      if (![0, 3, 4].includes(d.getDay()) || random() > perWeek / 3) continue; // Sun, Wed, Thu
      const start = new Date(y, d.getMonth(), d.getDate(), 14 + Math.floor(random() * 3), Math.floor(random() * 60));
      night(start, drinks[0] + Math.floor(random() * (drinks[1] - drinks[0] + 1)));
    }
  };
  // the year before: twice as many nights, more each
  days(year - 1, new Date(year - 1, 0, 3), new Date(year - 1, 11, 31), 2, [3, 6]);
  // this year
  night(new Date(year, 0, 1, 15, 0), 2, 60, [menu[2]!]);
  days(year, new Date(year, 2, 20), new Date(year, 11, 31), 1, [2, 4]);
  night(new Date(year, 4, 1, 12, 30), 9, 60, [menu[2]!, menu[2]!, menu[1]!, menu[3]!]); // Vappu
  night(new Date(year, 5, 19, 18, 15), 5, 60, [menu[0]!]); // Midsummer Eve, last at 22:15
}

// Two more people and a web group of everyone, with a screen link and a spare invite
const extra = ["Aino Virtanen", "Eero Korhonen", "Sanna Mäkelä"].map((fullName, i) =>
  services.accounts.register({ platform: "telegram", platformUserId: 10 + i }, { name: fullName.split(" ")[0]!.toLowerCase(), fullName, weight: 60 + i * 10, height: 165 + i * 6, gender: i === 1 ? "mies" : "nainen" }).profile,
);
const group = services.groups.createWeb(demo.id, "Demoryhmä");
if (group === "limit") throw new Error("unexpected");
const join = services.groups.createInvite(group.id, demo.id);
for (const p of [friend, ...extra]) services.groups.redeemInvite(join.code, p.id);
extra.forEach((p, i) => {
  for (const ago of [170 - i * 20, 110 - i * 15, 50 - i * 5]) services.drinks.add(p.id, findPreset(i % 2 ? "b50" : "w16")!.mg, findPreset(i % 2 ? "b50" : "w16")!.name, { at: now - ago * MINUTE_MS, kcal: 100 });
});
// Their year, for the group's year review (/groups/<id>/year): weekends, and everyone on Vappu eve
{
  let seed = 23;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const menu = (["b33a", "b50", "w16", "sid", "lonk"] as const).map((id) => findPreset(id)!);
  [friend, ...extra].forEach((p, who) => {
    for (let day = 3; day < 700; day += 1) {
      const at = new Date(now - day * 24 * 60 * MINUTE_MS);
      const vappu = at.getMonth() === 3 && at.getDate() === 30;
      if (!vappu && random() > (at.getDay() === 5 || at.getDay() === 6 ? 0.35 : 0.03)) continue;
      at.setHours(18 + Math.floor(random() * 4), Math.floor(random() * 60), 0, 0);
      const count = 1 + Math.floor(random() * 5);
      for (let i = 0; i < count; i++) {
        const d = menu[Math.floor(random() * (2 + who))]!;
        services.drinks.add(p.id, d.mg, d.name, { at: at.getTime() + i * 50 * MINUTE_MS, kcal: d.kcal });
      }
    }
  });
}
// DEMO_GROUPS=1: a long groups list of every kind, with the search and filters /groups then has
if (process.env.DEMO_GROUPS) {
  ["Kiltahuone", "Perjantaisauna", "Lautapelikerho", "Wapputoimikunta", "Entiset kämppikset", "Mökin saunavuorot"].forEach((name, i) => {
    for (const p of [demo, ...extra.slice(i % 3)]) services.groups.join(p.id, -(1000 + i), name);
  });
  ["Pelipalvelin", "Koodauskerho", "Raidi-ilta", "Radiokerho"].forEach((name, i) => {
    for (const p of [demo, friend, ...extra.slice(i % 3)]) services.groups.joinDiscord(p.id, String(2000 + i), name);
  });
  ["Mökkiviikonloppu 2026", "Uusivuosi", "Laivareissu"].forEach((name, i) => {
    const g = services.groups.createWeb(i === 1 ? friend.id : demo.id, name);
    if (g === "limit") throw new Error("unexpected");
    const code = services.groups.createInvite(g.id, i === 1 ? friend.id : demo.id).code;
    for (const p of [demo, friend, ...extra.slice(i)]) services.groups.redeemInvite(code, p.id);
  });
  // Made over the past month, and the accounts over the past year, for the admin page's trend charts
  services.deps.db.query("UPDATE users SET created_at = created_at - (rowid * 97 % 400) * ?1, accepted_terms_at = accepted_terms_at - (rowid * 97 % 400) * ?1").run(24 * 60 * MINUTE_MS);
  services.deps.db.query("UPDATE groups SET created_at = created_at - (rowid * 7 % 12) * ?").run(2 * 24 * 60 * MINUTE_MS);
}
// DEMO_GROWTH=1: 160 more accounts over the past ten months, some of whom come back, for /admin's growth tab
if (process.env.DEMO_GROWTH) {
  let seed = 3;
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const DAY = 24 * 60 * MINUTE_MS;
  const { db } = services.deps;
  const drink = db.query("INSERT OR IGNORE INTO drinks (user_id, alcohol_mg, description, created_at) VALUES (?, 12000, 'Olut', ?)");
  const crowds: { id: string; at: number; ids: string[] }[] = [];
  for (let i = 0; i < 160; i += 1) {
    const joined = now - Math.floor((1 - i / 160) * 300 + random() * 8) * DAY;
    const { id } = services.accounts.register({ platform: i % 4 ? "telegram" : "discord", platformUserId: 90_000 + i }, { name: `joukko${i}`, weight: 75, height: 175, gender: "mies" }).profile;
    db.query("UPDATE users SET created_at = ?1 - ?3, accepted_terms_at = ?1 WHERE id = ?2").run(joined, id, i % 5 === 0 ? 400 * DAY : 0);
    if (i % 12 === 0) {
      const g = services.groups.createWeb(id, `Kilta ${i}`);
      if (g !== "limit") crowds.push({ id: g.id, at: joined, ids: [id] });
      if (g !== "limit") db.query("UPDATE groups SET created_at = ? WHERE id = ?").run(joined, g.id);
    } else if (i % 3) {
      const crowd = crowds.at(-1)!;
      services.groups.redeemInvite(services.groups.createInvite(crowd.id, crowd.ids[0]!).code, id);
      crowd.ids.push(id);
    }
    db.query("UPDATE group_members SET joined_at = ? WHERE user_id = ?").run(joined, id);
    const keen = random();
    for (let at = joined + 2 * 60 * MINUTE_MS; at < now; at += Math.ceil(random() * (keen > 0.6 ? 14 : 70)) * DAY) {
      if (keen < 0.15) break;
      for (let k = 0; k < 1 + random() * 5; k += 1) if (at + k * 40 * MINUTE_MS < now) drink.run(id, at + k * 40 * MINUTE_MS);
    }
  }
  for (const c of crowds.slice(-6)) services.growth.groupUsed(c.id);
}
services.groups.setScreen(extra[2]!.id, group.id, "anonymous"); // shows as "Nimetön 1" on screens
services.groups.setNote(group.id, { text: "**Sauna** on lämmin *klo 20 alkaen*.\n- Osoite: [Kiliraitti 3 B](https://www.openstreetmap.org)\n- Oma pyyhe mukaan", onScreen: true });
// DEMO_EVENT=1: the group's event ended ten minutes ago, so its recap is ready and the screens show it
if (process.env.DEMO_EVENT) services.groups.setEvent(group.id, { from: now - 6 * 60 * MINUTE_MS, to: now - 10 * MINUTE_MS, onInvites: false });
// DEMO_EVENT=soon: it begins in a bit over ten minutes, and the invites tell so
if (process.env.DEMO_EVENT === "soon") services.groups.setEvent(group.id, { from: now + 11 * MINUTE_MS, to: now + 8 * 60 * MINUTE_MS, onInvites: true });
services.groups.setRole(group.id, friend.id, "admin");
services.groups.setRole(group.id, extra[0]!.id, "inviter");
const screen = services.screens.create({ groupId: group.id }, demo.id);
// Products added by barcode, for the admin page
services.customProducts.save({ ean: "4006381333931", kind: "olut", name: "Kauppakalja", sizeL: 0.33, abv: 4.6, kcal100: 42 }, friend.id, false);
services.customProducts.save({ ean: "96385074", kind: "viini", name: "Kotiviini", sizeL: 0.75, abv: 12.5, kcal100: null }, extra[0]!.id, false);
services.customProducts.report("4006381333931", extra[1]!.id, "Prosentti on 5,2 eikä 4,6");
services.customProducts.setTrusted(extra[0]!.id, true); // a verified adder

// The admin page's Palvelin tab: three days made up, with a busy evening and a restart in them
const demoLoad = new Load().watchLoop();
const demoTraffic = new Traffic();
const demoJobs = new JobLog();
startJobs([{ name: "backup snapshot", everyMs: 6 * 3600_000, firstDelayMs: 0, run: () => Bun.sleep(180) }, { name: "announcements", everyMs: 300_000, firstDelayMs: 0, run: () => { throw new Error("demo"); } }], () => {}, demoJobs);
const demoHistory = new LoadHistory({ traffic: demoTraffic, load: demoLoad, machine: new Machine(":memory:"), jobs: demoJobs, snapshotAt: () => now - 2 * 3600_000 });
const madeUp = (): AdminLoadSample[] => {
  let seed = 3;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const start = now - 72 * 3600_000;
  return Array.from({ length: 431 }, (_, i) => start + (i + 1) * 600_000)
    .filter((_, i) => i < 250 || i > 254)
    .map((at, i): AdminLoadSample => {
      const hour = new Date(at).getHours();
      const busy = (hour >= 18 || hour < 2 ? 1 : hour > 8 ? 0.25 : 0.04) * (at > now - 34 * 3600_000 && at < now - 22 * 3600_000 ? 4 : 1);
      const some = (n: number) => Math.round(n * busy * (0.6 + random() * 0.8));
      const spread = (p95: number, n: number) => (n > 0 ? { n, p50: Math.round(p95) / 4, p95: Math.round(p95 * 10) / 10, p99: p95 * 1.6, max: p95 * 3 } : undefined);
      const work = Object.entries({ request: spread(8 + 30 * busy * random(), some(400)), board: spread(6 + 20 * busy, some(150)), page: spread(1 + random(), some(90)), picture: random() < 0.3 ? spread(150 + 400 * random(), some(3)) : undefined, telegram: spread(40 + 90 * random(), some(60)), telegramApi: spread(35 + 40 * random(), some(80)), discord: spread(12 + 10 * random(), some(14)), discordWork: spread(180 + 200 * random(), some(9)) }).filter(([, v]) => v);
      return {
        at, ms: 600_000, startedAt: i < 250 ? start - 9e7 : start + 255 * 600_000, requests: some(400), refused: random() < 0.04 ? 6 : 0, failed: i === 200 ? 2 : 0, streams: some(30), stalled: random() < 0.05 ? 1 : 0,
        loopMs: { p50: 0, p95: 1 + 3 * busy * random(), p99: Math.round(40 * busy * random() * 10) / 10, max: 30 + 190 * random() }, workMs: Object.fromEntries(work), counts: i === 200 ? { errors: 2 } : {},
        machine: { botCpu: Math.round((0.6 + 6 * busy * random()) * 10) / 10, cpu: Math.round((2 + 7 * busy) * 10) / 10, steal: Math.round(random() * 4) / 10, iowait: Math.round(random() * 5) / 10, load: 0.2, rssMb: Math.round(100 + 40 * Math.min(busy, 3) + random() * 8), heapMb: 40, containerMb: 140, limitMb: 384, oomKills: 0, diskFreeMb: 12_300, diskUsed: 38, dbMb: 6.4, walMb: Math.round(random() * 40) / 10 },
      };
    });
};
const demoSamples = process.env.DEMO_LOAD === "0" ? [] : madeUp();
const loadHistory: Pick<LoadHistory, "view" | "live"> = {
  live: (streams) => ({ ...demoHistory.live(streams), limitMb: 384 }),
  view: (streams) => {
    const v = demoHistory.view(streams);
    const { limitMb, diskFreeMb, diskUsed, dbMb, walMb } = demoSamples[0]?.machine ?? v.current.machine;
    const routes = [{ route: "GET /api/groups/:group", failed: 2, refused: 0, slow: 1, maxMs: 740 }, { route: "GET /api/groups/:group/events", failed: 0, refused: 41, slow: 0, maxMs: 0 }, { route: "GET /api/groups/:group/chart.png", failed: 0, refused: 0, slow: 7, maxMs: 1320 }];
    return { ...v, samples: demoSamples, routes: demoSamples.length ? routes : v.routes, current: { ...v.current, machine: { ...v.current.machine, limitMb, diskFreeMb, diskUsed, dbMb, walMb } } };
  },
};

startWebServer({
  config,
  services,
  traffic: demoTraffic,
  load: demoLoad,
  loadHistory,
  botUsername: "demo_bot",
  notifyAdmins: async (html) => console.log(`[to admins] ${html}`),
  messageAccount: async (accountId, html) => (console.log(`[to ${accountId}] ${html}`), true),
});
const { token } = services.webSessions.createLoginLink(demo.id, services.identities.key({ platform: "telegram", platformUserId: 1 }));
console.log(`\nSign in (valid for ${(10 * MINUTE_MS) / MINUTE_MS} minutes, once):\n  ${origin}/login#t=${token}\n`);
{
  const second = services.webSessions.createLoginLink(wineLover.id, services.identities.key({ platform: "telegram", platformUserId: 3 })).token;
  console.log(`A second account, with a different year at /year (its sounds differ on every card):\n  ${origin}/login#t=${second}\n`);
}
if (screen !== "limit") console.log(`Event screen of "Demoryhmä" (needs no sign-in):\n  ${origin}/screen#t=${screen.token}\n`);
console.log(`Invite to "Demoryhmä" (for a second account):\n  ${origin}/join#c=${join.code}\n`);
