// Measures the parts whose cost grows with an account's history or with how many are watching:
//
//   bun run scripts/bench.ts [calibrate|mornings|live] …     (all by default)
//
// Synthetic data in memory, never a real database. Queries are counted, times are medians on this
// machine (production has one slower CPU and the database on disk, so read them as proportions).
// `live` runs the site in a process of its own, with real connections: `--groups 10 --members 50
// --viewers 40 --screens 1 --seconds 20 --per-minute 60` (each per group, the drinks in all);
// `--packed`: everything on every push, as pages opened before ?chart=changes ask for it.

import { sealBody } from "../src/db/body.ts";
import { sealReading } from "../src/db/reading.ts";
import { nightOf, type HangoverRating } from "../src/lib/hangover.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { countQueries, serveTestApp, setup, tg } from "../test/helpers.ts";

const ORIGIN = "https://kili.test";
const SIZES = [10, 100, 1000];
const args = process.argv.slice(2);
const option = (name: string, otherwise: number) => (args.includes(`--${name}`) ? Number(args[args.indexOf(`--${name}`) + 1]) : otherwise);
const parts = args.filter((a) => /^[a-z]/.test(a));
const chosen = (part: string) => parts.length === 0 || parts.includes(part);

/** Milliseconds, the median of `runs`. */
function time(work: () => unknown, runs = 9): string {
  work();
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    work();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return times[Math.floor(runs / 2)]!.toFixed(1);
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
  console.log("\nCalibrate: the page, and logging a drink with the own model in use");
  console.table(rows);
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
  console.log("\nAamut: every rated night with its numbers");
  console.table(rows);
}

// ---------- live streams ----------

interface LivePlan {
  groups: number;
  members: number;
  viewers: number;
  screens: number;
  form: "changes" | "packed";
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
  let worst = 0;
  let last = performance.now();
  setInterval(() => {
    worst = Math.max(worst, performance.now() - last - 10);
    last = performance.now();
  }, 10);
  let cpu = process.cpuUsage();
  let logged = 0;
  process.on("message", (m: { drink?: true; reset?: true; report?: true }) => {
    if (m.drink) w.services.drinks.add(everyone[(logged++ * 7919) % everyone.length]!, 12_000, "Olut");
    if (m.reset) [renders, worst, cpu, logged] = [0, 0, process.cpuUsage(), 0];
    if (m.report) {
      const used = process.cpuUsage(cpu);
      Bun.gc(true);
      process.send!({ boards: renders, logged, worstDelayMs: Math.round(worst), cpuMs: Math.round((used.user + used.system) / 1000), rssMb: Math.round(process.memoryUsage().rss / 1e6), viewers: app.viewers() });
    }
  });
  process.send!({ port: app.port, watch });
}

async function live() {
  const plan: LivePlan = { groups: option("groups", 10), members: option("members", 50), viewers: option("viewers", 40), screens: option("screens", 1), form: args.includes("--packed") ? "packed" : "changes" };
  const seconds = option("seconds", 20);
  const perMinute = option("per-minute", 60);
  const { promise: ready, resolve } = Promise.withResolvers<{ port: number; watch: { path: string; cookie?: string; bearer?: string }[] }>();
  let answered: (r: Record<string, number>) => void = () => {};
  const child = Bun.spawn(["bun", import.meta.path, "--serve", JSON.stringify(plan)], {
    stdio: ["ignore", "ignore", "inherit"],
    ipc: (m) => ("port" in m ? resolve(m) : answered(m)),
  });
  const report = () => new Promise<Record<string, number>>((r) => ((answered = r), child.send({ report: true })));
  const { port, watch } = await ready;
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
  await Bun.sleep(seconds * 1000);
  clearInterval(timer);
  const busy = await report();
  stop.abort();
  await Bun.sleep(1000);
  const after = await report();
  child.kill();
  console.log(`\nLive: ${plan.groups} groups of ${plan.members}, ${busy.viewers} streams (${refused} refused), ${perMinute} drinks a minute for ${seconds} s`);
  console.table([
    {
      "CPU %": ((busy.cpuMs! / (seconds * 1000)) * 100).toFixed(1),
      "worst delay ms": busy.worstDelayMs,
      "boards built": busy.boards,
      "drinks logged": busy.logged,
      pushes,
      "MB sent": (bytes / 1e6).toFixed(1),
      "RSS MB before": idle.rssMb,
      "RSS MB during": busy.rssMb,
      "RSS MB after": after.rssMb,
      "streams after": after.viewers,
    },
  ]);
}

if (args[0] === "--serve") liveServer(JSON.parse(args[1]!) as LivePlan);
else {
  if (chosen("calibrate")) calibrate();
  if (chosen("mornings")) mornings();
  if (chosen("live")) {
    // Bun's fetch opens 256 connections at most unless told otherwise when it starts.
    if (process.env.BUN_CONFIG_MAX_HTTP_REQUESTS) await live();
    else await Bun.spawn(["bun", import.meta.path, "live", ...args.filter((a) => !["live", "calibrate", "mornings"].includes(a))], { stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, BUN_CONFIG_MAX_HTTP_REQUESTS: "5000" } }).exited;
  }
}
