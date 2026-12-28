// Measures the parts whose cost grows with an account's history or with how many are watching:
//
//   bun run scripts/bench.ts [calibrate|mornings|logbook|boards|dashboard|pictures|imports|outbox|live] …     (all by default)
//
// Synthetic data in memory, never a real database, and the same on every run (`--seed 1`). Queries
// are counted, times are medians on this machine (production has one slower CPU and the database on
// disk, so read them as proportions). `--out results.json` also writes the tables to a file, to
// compare two versions of the code; run nothing else meanwhile.
// `logbook` and `imports`: `--drinks 100,1000,10000,100000`. `boards`: `--sizes 50,100,250,500,1000` members.
// `live` runs the site in a process of its own, with real connections: `--groups 10 --members 50
// --viewers 40 --screens 1 --seconds 20 --per-minute 60` (each per group, the drinks in all);
// `--packed`: everything on every push, as pages opened before ?chart=changes asked for it.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/db/index.ts";
import { sealBody } from "../src/db/body.ts";
import { sealReading } from "../src/db/reading.ts";
import { createCrypto, legacyHash } from "../src/lib/ids.ts";
import { createServices } from "../src/services/index.ts";
import { nightOf, type HangoverRating } from "../src/lib/hangover.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { buildPermilleChart, Curves, type ChartSeries } from "../src/lib/chart.ts";
import { svgToPng } from "../src/lib/render.ts";
import { buildBoard } from "../src/server/boards.ts";
import { changesJson, type Sent } from "../src/server/livewire.ts";
import { createViews, wholeView } from "../src/server/api/views.ts";
import { viewJson } from "../src/server/api/live.ts";
import { RateLimiter } from "../src/bot/ratelimit.ts";
import { createCourier, outcomeOf, type QueuedItem } from "../web/src/lib/drinks/outbox-core.ts";
import { countQueries, serveTestApp, setup, tg } from "../test/helpers.ts";

const ORIGIN = "https://kili.test";
const SIZES = [10, 100, 1000];
const args = process.argv.slice(2);
const option = (name: string, otherwise: number) => (args.includes(`--${name}`) ? Number(args[args.indexOf(`--${name}`) + 1]) : otherwise);
const list = (name: string, otherwise: number[]) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1]!.split(",").map(Number) : otherwise);
const parts = args.filter((a, i) => /^[a-z]/.test(a) && !args[i - 1]?.startsWith("--out"));
const SEED = option("seed", 1);
const results: Record<string, unknown> = { bun: Bun.version, at: new Date().toISOString(), seed: SEED };
function show(part: string, title: string, rows: object[]) {
  console.log(`\n${title}`);
  console.table(rows);
  results[part] = [...((results[part] as object[] | undefined) ?? []), { title, rows }];
}
/** The same numbers on every run. */
function random(seed = SEED) {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
const chosen = (part: string) => parts.length === 0 || parts.includes(part);

/** Milliseconds, the median of `runs`; `before` isn't timed. */
function time(work: () => unknown, runs = 9, before?: () => unknown): string {
  before?.();
  work();
  const times = Array.from({ length: runs }, () => {
    before?.();
    const start = performance.now();
    work();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return times[Math.floor(runs / 2)]!.toFixed(1);
}

/** The middle, the 95th and the 99th percentile, and the worst, in milliseconds. */
function percentiles(ms: number[]): string {
  const s = ms.toSorted((a, b) => a - b);
  return [0.5, 0.95, 0.99, 1].map((q) => (s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0).toFixed(s.at(-1)! < 10 ? 1 : 0)).join(" / ");
}

/** An account with `evenings` evenings of six drinks, `every` days apart, back from `now`. */
function drinker(evenings: number, every: number) {
  const now = Date.parse("2026-12-20T10:00:00Z");
  const w = setup(now);
  const { id } = w.services.accounts.register(tg(1), { name: "Testaaja", weight: 80, height: 180, gender: "mies" }).profile;
  const insert = w.db.query("INSERT INTO drinks (user_id, alcohol_mg, description, created_at) VALUES (?, ?, 'Olut', ?)");
  const starts = Array.from({ length: evenings }, (_, e) => now - (e * every + 1) * DAY_MS + 8 * HOUR_MS);
  w.db.transaction(() => {
    for (const [e, start] of starts.entries()) for (let i = 0; i < 6; i += 1) insert.run(id, 12_000 + (e % 5) * 1500, start + i * 36 * MINUTE_MS);
  })();
  return { ...w, id, starts, now };
}

function calibrate() {
  const rows = SIZES.map((readings) => {
    const w = drinker(readings / 2, 2);
    const insert = w.db.query("INSERT INTO calibration_observations (user_id, measured_at, reading_enc, body_enc, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)");
    w.db.transaction(() => {
      for (const [e, start] of w.starts.entries()) {
        for (const h of [4.5, 5.5]) {
          const value = 0.67 + (e % 5) * 0.12 - h * 0.12 + 0.42;
          insert.run(w.id, start + h * HOUR_MS, sealReading(w.crypto, w.id, { value: value, unit: "permille", breathRatio: null, permille: value, deviceMaker: null, deviceModel: null }), sealBody(w.crypto, "calibration_observations.body_enc", w.id, { weight: 80, height: 180, gender: "mies" }));
        }
      }
    })();
    const { calibration, drinks } = w.services;
    const page = () => {
      const { items } = calibration.overview(w.id);
      calibration.summary(items);
    };
    // A new reading changes what is fitted, so nothing remembered helps.
    const latest = calibration.list(w.id)[0]!;
    let nudge = 0;
    const refit = () => {
      nudge = (nudge + 1) % 50;
      w.db.query("UPDATE calibration_observations SET reading_enc = ? WHERE id = ?").run(sealReading(w.crypto, w.id, { ...latest, permille: 0.5 + nudge / 1000 }), latest.id);
      page();
    };
    calibration.setModel(w.id, "calibrated", true);
    const { during } = countQueries(w.db);
    let at = w.now;
    const log = () => drinks.add(w.id, 12_000, "Olut", { at: (at += 1) });
    return { readings, "page queries": during(page), "page ms": time(page), "page ms, new fit": time(refit), "a drink's queries": during(log), "a drink ms": time(log) };
  });
  show("calibrate", "Calibrate: the page, and logging a drink with the own model in use", rows);
}

function mornings() {
  const rows = SIZES.flatMap((nights) =>
    [1, 7].map((every) => {
      const w = drinker(nights, every);
      for (const [e, start] of w.starts.entries()) w.services.hangovers.rate(w.id, nightOf(start).key, (e % 5) as HangoverRating);
      const body = w.services.accounts.get(w.id)!;
      const page = () => w.services.hangovers.nights(body);
      const { during } = countQueries(w.db);
      return { nights, "days apart": every, queries: during(page), ms: time(page) };
    }),
  );
  show("mornings", "Aamut: every rated night with its numbers", rows);
}

/**
 * The logbook's first page as GET /api/drinks makes it. `evenings`: as people drink, with one drink
 * in 50 a rare one, so a search for it spans years. `unbroken`: a drink every half an hour without a
 * pause of 6 h, which only an import can hold.
 */
function logbook() {
  const now = Date.parse("2026-12-20T10:00:00Z");
  const sizes = list("drinks", [100, 1000, 10_000, 100_000]);
  const rows = (["evenings", "unbroken"] as const).flatMap((kind) =>
    sizes.flatMap((n) => {
      const w = setup(now);
      const rnd = random();
      const { id } = w.services.accounts.register(tg(1), { name: "Testaaja", weight: 80, height: 180, gender: "mies" }).profile;
      const insert = w.db.query("INSERT OR IGNORE INTO drinks (user_id, alcohol_mg, description, created_at, kcal) VALUES (?, ?, ?, ?, ?)");
      w.db.transaction(() => {
        let t = now;
        for (let i = 0; i < n; i += 1) {
          t -= Math.round(kind === "unbroken" ? 30 * MINUTE_MS : i % 6 === 5 ? (1 + rnd() * 3) * DAY_MS : (15 + rnd() * 60) * MINUTE_MS);
          insert.run(id, 12_000 + Math.round(rnd() * 6000), i % 50 === 0 ? "Glögi" : "Olut", t, i % 4 ? 140 : null);
        }
      })();
      const body = w.services.accounts.get(id)!;
      const { drinks } = w.services;
      const counted = countQueries(w.db);
      return [undefined, "Glögi"].map((q) => {
        const filter = { q };
        const first = drinks.page(id, filter, 100);
        const page = () => {
          drinks.page(id, filter, 101);
          drinks.totals(id, filter);
          drinks.nights(body, first);
        };
        const rows = counted.rowsDuring(page);
        return {
          history: kind,
          drinks: n,
          search: q ?? "",
          queries: counted.during(page),
          "rows read": rows.read,
          "rows held": rows.held,
          "page ms": time(() => drinks.page(id, filter, 101)),
          "totals ms": time(() => drinks.totals(id, filter)),
          "nights ms": time(() => drinks.nights(body, first), n > 10_000 ? 3 : 9),
          "all ms": time(page, n > 10_000 ? 3 : 9),
        };
      });
    }),
  );
  show("logbook", "Logbook: a page of 100 with its totals and nights (rows held: read as whole lists, not one at a time)", rows);
}

/** A group of `members`, each with `drinks` during the last hours, and how to log one more. */
function crowd(members: number, drinks = 6) {
  const w = setup(Date.parse("2026-12-20T20:10:00Z"));
  const rnd = random();
  const ids: string[] = [];
  w.db.transaction(() => {
    for (let m = 0; m < members; m += 1) {
      const { id } = w.services.accounts.register(tg(m + 1), { name: `Juoja ${m + 1}`, weight: 55 + Math.floor(rnd() * 50), height: 160 + Math.floor(rnd() * 35), gender: rnd() < 0.5 ? "mies" : "nainen" }).profile;
      w.services.groups.join(id, -1000, "Ryhmä");
      for (let i = 0; i < drinks; i += 1) w.services.drinks.add(id, 12_000, "Olut", { at: w.clock.now - Math.round((i * 40 + rnd() * 60) * MINUTE_MS) });
      ids.push(id);
    }
  })();
  const groupId = w.services.groups.groupIdsOf(ids[0]!)[0]!;
  let n = 0;
  /** The next member's drink, a second later. */
  const log = () => {
    w.clock.now += 1000;
    w.services.drinks.add(ids[(n++ * 7919) % ids.length]!, 12_000, "Olut");
  };
  return { ...w, ids, groupId, log };
}

function boards() {
  const rows = list("sizes", [50, 100, 250, 500, 1000]).map((members) => {
    const { services, clock, groupId, ids, log, db } = crowd(members);
    const people = () => services.groups.members(groupId);
    const all = people();
    const build = (curves: Curves) => buildBoard(services, groupId, all, clock.now, { screen: false, curves });
    const kept = new Curves();
    const views = createViews(services, () => clock.now, () => false);
    let sent: Sent | undefined;
    let bytes = 0;
    const update = () => {
      const m = changesJson(views.groupBoardView(ids[0]!, groupId)!, sent, true);
      sent = m.sent;
      bytes = m.text.length;
    };
    update();
    const whole = bytes;
    const view = views.groupBoardView(ids[0]!, groupId)!;
    const { during } = countQueries(db);
    log();
    const queries = during(update);
    return {
      members,
      "read ms": time(people),
      "cold ms": time(() => build(new Curves())),
      "warm ms": time(() => build(kept)),
      "after a drink ms": time(update, 9, log),
      queries,
      "whole kB": Math.round(whole / 1000),
      "changes kB": +(bytes / 1000).toFixed(1),
      "packed ms": time(() => viewJson({ ...wholeView(view), chart: { ...view.board.chart } }, true)),
    };
  });
  show("boards", "Group boards: reading the members, building cold and with kept curves, and a push after one drink", rows);
}

function dashboard() {
  const rows = [0, 6, 20, 60].map((drinks) => {
    const { services, clock, ids, db } = crowd(50, drinks);
    const views = createViews(services, () => clock.now, () => false);
    const people = ids.map((id) => services.accounts.get(id)!);
    // Every page at the next tick, as the streams push them.
    const tick = () => people.forEach((p) => viewJson(views.dashboard(p), true));
    const each = (work: () => unknown) => +(Number(time(work, 9, () => (clock.now += 15_000))) / people.length).toFixed(3);
    const { during } = countQueries(db);
    const ms = each(tick);
    return { "drinks in 3 days": drinks, queries: during(tick) / people.length, "ms a page": ms, "CPU % of 1,000 pages": +((ms * 1000) / 15_000 * 100).toFixed(1) };
  });
  show("dashboard", "Personal pages: what one costs at every 15 s tick", rows);
}

/** /kuvaaja pictures, alone and many at once; the delay is how long the bot's other work waited. */
async function pictures() {
  const now = Date.parse("2026-12-20T20:10:00Z");
  const rnd = random();
  const rows = [];
  for (const people of [1, 10, 100, 1000]) {
    const series = Array.from({ length: people }, (_, i): ChartSeries => ({ id: `p${i}`, name: `Juoja ${i}`, body: { weight: 60 + (i % 40), height: 170, gender: "mies" }, drinks: Array.from({ length: 6 }, (_, d) => ({ alcoholMg: 12_000, createdAt: Math.round(now - (6 - d) * 40 * MINUTE_MS - rnd() * HOUR_MS) })).sort((a, b) => a.createdAt - b.createdAt) }));
    const draw = () => buildPermilleChart({ title: "Bench", series, now, named: true })!.svg;
    const svg = draw();
    await svgToPng(svg);
    for (const atOnce of people > 100 ? [1, 8] : [1, 8, 32]) {
      Bun.gc(true);
      let worst = 0;
      let last = performance.now();
      let peak = 0;
      const rss = process.memoryUsage.rss();
      const watch = setInterval(() => {
        worst = Math.max(worst, performance.now() - last - 2);
        last = performance.now();
        peak = Math.max(peak, process.memoryUsage.rss());
      }, 2);
      const start = performance.now();
      let refused = 0;
      await Promise.all(Array.from({ length: atOnce }, () => svgToPng(svg).catch(() => (refused += 1))));
      const ms = performance.now() - start;
      clearInterval(watch);
      rows.push({ people, "at once": atOnce, "svg ms": atOnce === 1 ? time(draw) : "", refused, "png ms, all": Math.round(ms), "worst delay ms": Math.round(worst), "RSS +MB": Math.max(0, Math.round((peak - rss) / 1e6)) });
    }
  }
  show("pictures", "Pictures: the SVG (on the main thread) and the PNGs (off it, one at a time; some are refused when too many wait)", rows);
}

/** Importing drinks.csv, into a database on disk; the delay is how long the others' work waited. */
async function imports() {
  const now = Date.parse("2026-12-20T10:00:00Z");
  const dir = mkdtempSync(join(tmpdir(), "kili-bench-"));
  const rows = [];
  for (const n of list("drinks", [100, 1000, 10_000, 100_000])) {
    const crypto = createCrypto("bench-secret-bench-secret-bench-secret");
    const db = openDatabase(join(dir, `${n}.sqlite`), crypto);
    const services = createServices({ db, crypto, now: () => now });
    services.accounts.register(tg(1), { name: "Testaaja", weight: 80, height: 180, gender: "mies" });
    const lines = (from: number) => Array.from({ length: n }, (_, i) => `${legacyHash(1)},12000,Olut ${i % 30},${new Date(from - i * 30 * MINUTE_MS).toISOString()}`);
    const file = (from: number) => `userid,alcohol,description,created\r\n${lines(from).join("\r\n")}\r\n`;
    const runs: { ms: number; worst: number }[] = [];
    for (let run = 0; run < 3; run += 1) {
      const csv = file(now - run * n * 30 * MINUTE_MS);
      Bun.gc(true);
      let worst = 0;
      let last = performance.now();
      const look = () => {
        worst = Math.max(worst, performance.now() - last);
        last = performance.now();
      };
      const watch = setInterval(look, 1);
      await Bun.sleep(5);
      const start = performance.now();
      await services.importer.import(csv, 1, "Testaaja");
      const ms = performance.now() - start;
      await Bun.sleep(5);
      look();
      clearInterval(watch);
      runs.push({ ms, worst });
    }
    const median = (of: "ms" | "worst") => Math.round(runs.map((r) => r[of]).sort((a, b) => a - b)[1]!);
    rows.push({ drinks: n, "ms in all": median("ms"), "worst delay ms": median("worst") });
    db.close();
  }
  rmSync(dir, { recursive: true });
  show("imports", "Importing a drinks.csv: how long it takes and how long others wait at most", rows);
}

/**
 * How long a phone's waiting drinks take to go when the connection is back: the real courier and the
 * server's real limit of 120 requests a minute, on a clock of their own, with `--rtt 80` ms an answer.
 */
async function outbox() {
  const rtt = option("rtt", 80);
  const rows = [];
  for (const queued of [1, 10, 100, 500]) {
    let now = 0;
    const timers = new Map<number, { at: number; fn: () => void }>();
    let handle = 0;
    const limit = new RateLimiter(120, 60_000, () => now);
    const waiting = new Map(Array.from({ length: queued }, (_, i): [string, QueuedItem] => [`k${i}`, { key: `k${i}`, owner: "o", label: "Olut", request: { kind: "repeat", at: i, key: `k${i}` } }]));
    let [requests, refused, passes, atOnce, mostAtOnce] = [0, 0, 0, 0, 0];
    const courier = createCourier({
      load: async () => [...waiting.values()],
      send: async () => {
        requests += 1;
        mostAtOnce = Math.max(mostAtOnce, ++atOnce);
        now += rtt;
        await Promise.resolve();
        atOnce -= 1;
        if (limit.hit("o") !== "ok") throw Object.assign(new Error("429"), { status: (refused += 1) && 429 });
      },
      remove: async (key) => void waiting.delete(key),
      classify: (_, item) => outcomeOf(429, "rate_limited", item, now),
      refused() {},
      delivered() {},
      sending: (on) => void (on && passes++),
      now: () => now,
      setTimer: (fn, ms) => (timers.set(++handle, { at: now + ms, fn }), handle),
      clearTimer: (h) => void timers.delete(h as number),
      random: random(),
    });
    // Everything that may ask for a pass, at once.
    await Promise.all((["start", "online", "visible", "sync", "online", "manual"] as const).map((t) => courier.flush(t)));
    while (waiting.size && timers.size) {
      const [id, next] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]!;
      timers.delete(id);
      now = Math.max(now, next.at);
      next.fn();
      await courier.flush("visible"); // the pass the timer began
    }
    rows.push({ queued, "s until all are sent": (now / 1000).toFixed(1), requests, "refused (429)": refused, passes, "most at once": mostAtOnce, left: waiting.size });
  }
  show("outbox", `Outbox: waiting drinks sent once the connection is back, ${rtt} ms an answer`, rows);
}

// ---------- live streams ----------

interface LivePlan {
  groups: number;
  members: number;
  viewers: number;
  screens: number;
  form: "moves" | "packed";
}

/** The site with its groups and drinks; answers how to watch it and then logs drinks as told. */
function liveServer({ groups, members, viewers, screens, form }: LivePlan) {
  const w = setup(Date.now());
  w.services.deps.now = () => Date.now();
  const watch: { path: string; cookie?: string; bearer?: string }[] = [];
  const everyone: string[] = [];
  let n = 0;
  for (let g = 0; g < groups; g += 1) {
    const chat = -1000 - g;
    const ids: string[] = [];
    for (let m = 0; m < members; m += 1) {
      const { id } = w.services.accounts.register(tg(++n), { name: `Juoja ${n}`, weight: 60 + (n % 40), height: 170, gender: "mies" }).profile;
      w.services.groups.join(id, chat, `Ryhmä ${g}`);
      for (let i = 0; i < 6; i += 1) w.services.drinks.add(id, 12_000, "Olut", { at: Date.now() - i * 40 * MINUTE_MS - (n % 60) * MINUTE_MS });
      ids.push(id);
    }
    everyone.push(...ids);
    const groupId = w.services.groups.groupIdsOf(ids[0]!)[0]!;
    for (const id of ids.slice(0, viewers)) {
      watch.push({ path: `/api/groups/${groupId}/events?chart=${form}`, cookie: `__Host-kili=${w.services.webSessions.createSession(id, null).sessionToken}` });
    }
    for (let s = 0; s < screens; s += 1) {
      const made = w.services.screens.create({ groupId }, ids[0]!);
      if (made !== "limit") watch.push({ path: `/api/screen/events?chart=${form}`, bearer: made.token });
    }
  }
  let renders = 0;
  const members0 = w.services.groups.members.bind(w.services.groups);
  w.services.groups.members = (...a: Parameters<typeof members0>) => {
    renders += 1;
    return members0(...a);
  };
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
  // The event loop's own delay: what the bot's other work would wait.
  let delays: number[] = [];
  let last = performance.now();
  setInterval(() => {
    delays.push(Math.max(0, performance.now() - last - 10));
    last = performance.now();
  }, 10);
  let cpu = process.cpuUsage();
  let logged = 0;
  process.on("message", (m: { drink?: true; reset?: true; report?: true }) => {
    if (m.drink) w.services.drinks.add(everyone[(logged++ * 7919) % everyone.length]!, 12_000, "Olut");
    if (m.reset) [renders, delays, cpu, logged] = [0, [], process.cpuUsage(), 0];
    if (m.report) {
      const used = process.cpuUsage(cpu);
      const delay = percentiles(delays);
      Bun.gc(true);
      process.send!({ boards: renders, logged, delay, heapMb: Math.round(process.memoryUsage().heapUsed / 1e6), cpuMs: Math.round((used.user + used.system) / 1000), rssMb: Math.round(process.memoryUsage().rss / 1e6), viewers: app.viewers() });
    }
  });
  process.send!({ port: app.port, watch, cookie: `__Host-kili=${w.services.webSessions.createSession(everyone[0]!, null).sessionToken}` });
}

async function live() {
  const plan: LivePlan = { groups: option("groups", 10), members: option("members", 50), viewers: option("viewers", 40), screens: option("screens", 1), form: args.includes("--packed") ? "packed" : "moves" };
  const seconds = option("seconds", 20);
  const perMinute = option("per-minute", 60);
  type Report = Record<string, number> & { delay: string };
  const { promise: ready, resolve } = Promise.withResolvers<{ port: number; watch: { path: string; cookie?: string; bearer?: string }[]; cookie: string }>();
  let answered: (r: Report) => void = () => {};
  const child = Bun.spawn(["bun", import.meta.path, "--serve", JSON.stringify(plan)], {
    stdio: ["ignore", "ignore", "inherit"],
    ipc: (m) => ("port" in m ? resolve(m) : answered(m)),
  });
  const report = () => new Promise<Report>((r) => ((answered = r), child.send({ report: true })));
  const { port, watch, cookie } = await ready;
  const idle = await report();
  let bytes = 0;
  let pushes = 0;
  const stop = new AbortController();
  let refused = 0;
  const connecting = setTimeout(() => {
    console.error("The streams didn't all open in 20 s");
    child.kill();
    process.exit(1);
  }, 20_000);
  await Promise.all(
    watch.map(async ({ path, cookie, bearer }) => {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { ...(cookie && { cookie }), ...(bearer && { authorization: `Bearer ${bearer}` }) }, signal: stop.signal });
      if (!res.ok) return void refused++;
      void (async () => {
        const text = new TextDecoder();
        for await (const chunk of res.body!) {
          bytes += chunk.length;
          pushes += text.decode(chunk).split("event: update").length - 1;
        }
      })().catch(() => {});
    }),
  );
  clearTimeout(connecting);
  await Bun.sleep(1500);
  [bytes, pushes] = [0, 0];
  child.send({ reset: true });
  const timer = setInterval(() => child.send({ drink: true }), 60_000 / perMinute);
  // Someone else's page meanwhile: their logbook, twice a second (an account may ask 120 times a minute).
  const waits: number[] = [];
  const asking = setInterval(async () => {
    const start = performance.now();
    const res = await fetch(`http://127.0.0.1:${port}/api/drinks`, { headers: { cookie } });
    await res.arrayBuffer();
    if (res.ok) waits.push(performance.now() - start);
  }, 500);
  await Bun.sleep(seconds * 1000);
  clearInterval(timer);
  clearInterval(asking);
  const busy = await report();
  stop.abort();
  await Bun.sleep(1000);
  const after = await report();
  child.kill();
  show("live", `Live: ${plan.groups} groups of ${plan.members}, ${busy.viewers} streams (${refused} refused), ${perMinute} drinks a minute for ${seconds} s`, [
    {
      "CPU %": ((busy.cpuMs! / (seconds * 1000)) * 100).toFixed(1),
      "delay ms, p50/p95/p99/worst": busy.delay,
      "a request ms": percentiles(waits),
      "boards built": busy.boards,
      "drinks logged": busy.logged,
      pushes,
      "MB sent": (bytes / 1e6).toFixed(1),
      "heap MB": busy.heapMb,
      "RSS MB before": idle.rssMb,
      "RSS MB during": busy.rssMb,
      "RSS MB after": after.rssMb,
      "streams after": after.viewers,
    },
  ]);
}

if (args[0] === "--serve") liveServer(JSON.parse(args[1]!) as LivePlan);
else if (chosen("live") && !process.env.BUN_CONFIG_MAX_HTTP_REQUESTS) {
  // Bun's fetch opens 256 connections at most unless told otherwise when it starts.
  await Bun.spawn(["bun", import.meta.path, ...args], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, BUN_CONFIG_MAX_HTTP_REQUESTS: "5000" } }).exited;
} else {
  if (chosen("calibrate")) calibrate();
  if (chosen("mornings")) mornings();
  if (chosen("logbook")) logbook();
  if (chosen("boards")) boards();
  if (chosen("dashboard")) dashboard();
  if (chosen("pictures")) await pictures();
  if (chosen("imports")) await imports();
  if (chosen("outbox")) await outbox();
  if (chosen("live")) await live();
  if (args.includes("--out")) writeFileSync(args[args.indexOf("--out") + 1]!, JSON.stringify(results, null, 2));
}
