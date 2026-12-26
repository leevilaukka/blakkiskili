// A health check of the server's speed, for when the bot or the site feels sluggish. Runs next to
// the bot, reads everything it can without disturbing it, and says which part looks slow:
//
//   docker compose exec kili bun src/ops/perfcheck.ts          (on the server, RUNBOOK §6)
//   docker compose exec kili bun src/ops/perfcheck.ts --save   (also keep the result as the baseline)
//
// Run it with --save once while all is well: later runs show the baseline next to each number.
// It changes nothing of the bot's: the live database is opened read-only, and the disk test writes
// a scratch database of its own next to it and deletes it. No personal data is read or printed.
//
// The ⚠ limits are rules of thumb for this 1-vCPU server, not hard facts; the baseline says more.

import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildPermilleChart } from "../lib/chart.ts";
import { createCrypto } from "../lib/ids.ts";
import { describeError, installLogRedaction } from "../lib/redact.ts";
import { svgToPng } from "../lib/render.ts";
import { Products } from "../services/products.ts";

const dbPath = process.env.DB_PATH ?? "./data/kili.sqlite";
const dataDir = dirname(dbPath);
const baselinePath = join(dataDir, "perfcheck-baseline.json");
const webPort = Number(process.env.WEB_PORT ?? 8081);
const botToken = process.env.BOT_TOKEN ?? "";
installLogRedaction([botToken, process.env.DISCORD_BOT_TOKEN ?? ""].filter(Boolean));
process.umask(0o077);

type Results = Record<string, number>;
const results: Results = {};
const baseline: Results = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")) as { results: Results }).results : {};
const warnings: string[] = [];

/** One line: the value, the baseline's and a ⚠ when `bad` says so. */
function report(key: string, label: string, value: number, unit: string, bad?: (v: number) => boolean, digits = 1) {
  results[key] = value;
  const base = baseline[key];
  const was = base === undefined ? "" : `   (baseline ${base.toFixed(digits)}${unit})`;
  const warn = bad?.(value) ? "  ⚠" : "";
  if (warn) warnings.push(label);
  console.log(`  ${label.padEnd(36)} ${value.toFixed(digits).padStart(9)}${unit}${was}${warn}`);
}
const note = (text: string) => console.log(`  ${text}`);
const section = (title: string) => console.log(`\n${title}`);

function stats(ms: number[]) {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { p50: at(0.5), p95: at(0.95), max: s.at(-1)!, avg: s.reduce((a, b) => a + b, 0) / s.length };
}
async function timed(fn: () => unknown): Promise<number> {
  const t = performance.now();
  await fn();
  return performance.now() - t;
}
const read = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

// ---------- CPU and memory: the server, and the bot's process ----------

/** Busy, steal and iowait jiffies of all CPUs together (/proc/stat's first line). */
function cpuTimes() {
  const [user, nice, system, idle, iowait, irq, softirq, steal] = read("/proc/stat")!.split("\n")[0]!.trim().split(/\s+/).slice(1).map(Number) as number[];
  return { total: user! + nice! + system! + idle! + iowait! + irq! + softirq! + steal!, idle: idle!, iowait: iowait!, steal: steal! };
}

/**
 * The bot's own process (PID 1 in the container): the compiled executable (`/app/kili`, the
 * Dockerfile's build stage), or src/index.ts when run from source.
 */
function botPid(): number | null {
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;
    const cmdline = read(`/proc/${entry}/cmdline`);
    if (cmdline?.includes("src/index.ts") || /^(\S*\/)?kili\0/.test(cmdline ?? "")) return Number(entry);
  }
  return null;
}
/** utime + stime of a process, in clock ticks (100 a second on Linux). */
const processTicks = (pid: number) => {
  const fields = read(`/proc/${pid}/stat`)!.split(")").at(-1)!.trim().split(" ");
  return Number(fields[11]) + Number(fields[12]);
};

async function system() {
  section("Server and bot process (sampled over 3 s)");
  if (!existsSync("/proc/stat")) return note("No /proc: not on Linux, skipped.");
  const pid = botPid();
  const before = cpuTimes();
  const botBefore = pid ? processTicks(pid) : 0;
  const t = performance.now();
  await Bun.sleep(3000);
  const seconds = (performance.now() - t) / 1000;
  const after = cpuTimes();
  const total = after.total - before.total;
  const pct = (n: number) => (100 * n) / total;
  report("cpu_busy", "CPU busy (whole server)", pct(total - (after.idle - before.idle) - (after.iowait - before.iowait)), " %", (v) => v > 80);
  // Steal: time the hypervisor gave our vCPU to other customers. High steal is the provider's problem.
  report("cpu_steal", "CPU steal (taken by the host)", pct(after.steal - before.steal), " %", (v) => v > 10);
  report("cpu_iowait", "CPU waiting for the disk", pct(after.iowait - before.iowait), " %", (v) => v > 10);
  const load = read("/proc/loadavg")!.split(" ").slice(0, 3).join(" ");
  const cpus = navigator.hardwareConcurrency;
  note(`Load average (1, 5, 15 min)              ${load}   (${cpus} CPU: above ${cpus} means a queue)`);

  if (pid) {
    report("bot_cpu", `Bot process CPU (pid ${pid})`, (100 * (processTicks(pid) - botBefore)) / 100 / seconds, " %", (v) => v > 70);
    const rss = read(`/proc/${pid}/status`)?.match(/VmRSS:\s+(\d+)/)?.[1];
    if (rss) report("bot_rss_mb", "Bot process memory (RSS)", Number(rss) / 1024, " MB", undefined, 0);
  } else {
    note("The bot's process (kili or src/index.ts) wasn't found: is this inside the kili container?");
  }
  // The container's memory limit (cgroup v2); going over it gets the bot killed (RUNBOOK §7, Capacity).
  const current = read("/sys/fs/cgroup/memory.current");
  const max = read("/sys/fs/cgroup/memory.max")?.trim();
  if (current && max && max !== "max") {
    report("mem_of_limit", `Container memory of ${Math.round(Number(max) / 2 ** 20)} MB limit`, (100 * Number(current)) / Number(max), " %", (v) => v > 85, 0);
    const kills = Number(read("/sys/fs/cgroup/memory.events")?.match(/oom_kill (\d+)/)?.[1] ?? 0);
    note(`Out-of-memory kills in this container      ${kills}${kills > 0 ? "  ⚠" : ""}`);
    if (kills > 0) warnings.push("out-of-memory kills");
  }
  const available = read("/proc/meminfo")?.match(/MemAvailable:\s+(\d+)/)?.[1];
  if (available) report("host_mem_available_mb", "Server memory available", Number(available) / 1024, " MB", (v) => v < 150, 0);
}

// ---------- The live bot: does it answer? ----------

async function responsiveness() {
  section(`Bot answering web requests (localhost:${webPort})`);
  // "/" goes through the server's JavaScript (index.html from memory), unlike /healthz, which Bun
  // answers on its own: slow answers here mean the bot's event loop is busy or blocked.
  const url = `http://localhost:${webPort}/`;
  const times: number[] = [];
  try {
    for (let i = 0; i < 30; i++) {
      times.push(await timed(async () => (await fetch(url, { signal: AbortSignal.timeout(10_000) })).arrayBuffer()));
      await Bun.sleep(50);
    }
  } catch (e) {
    return note(`No answer (website off, or the bot is down or stuck): ${describeError(e)}`);
  }
  const s = stats(times);
  report("web_p50_ms", "Page request, median", s.p50, " ms", (v) => v > 20);
  report("web_p95_ms", "Page request, 95th percentile", s.p95, " ms", (v) => v > 100);
  report("web_max_ms", "Page request, slowest of 30", s.max, " ms", (v) => v > 500);
}

async function services() {
  section("Services the bot depends on (from this server)");
  const ping = async (key: string, label: string, url: string, bad: number) => {
    const times: number[] = [];
    try {
      for (let i = 0; i < 3; i++) {
        times.push(
          await timed(async () => {
            const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
            await res.arrayBuffer();
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
          }),
        );
      }
      report(key, label, stats(times).p50, " ms", (v) => v > bad, 0);
    } catch (e) {
      note(`${label.padEnd(36)} failed: ${describeError(e)}  ⚠`);
      warnings.push(label);
    }
  };
  if (botToken) await ping("telegram_ms", "Telegram Bot API (getMe), median", `https://api.telegram.org/bot${botToken}/getMe`, 1500);
  else note("BOT_TOKEN isn't set here: Telegram skipped.");
  await ping("discord_ms", "Discord API, median", "https://discord.com/api/v10/gateway", 1500);
}

// ---------- Disk and database ----------

async function disk() {
  section(`Disk (a scratch database in ${dataDir}, deleted afterwards)`);
  const scratch = join(dataDir, `.perfcheck-${process.pid}.sqlite`);
  try {
    for (const mode of ["FULL", "NORMAL"] as const) {
      const db = new Database(scratch, { create: true });
      db.run("PRAGMA journal_mode = WAL");
      db.run(`PRAGMA synchronous = ${mode}`);
      db.run("CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)");
      const insert = db.query("INSERT INTO t (v) VALUES (?)");
      const times: number[] = [];
      for (let i = 0; i < 100; i++) times.push(await timed(() => insert.run("x".repeat(200))));
      db.close();
      const s = stats(times);
      // FULL waits for the disk on every commit; NORMAL, what the bot uses, only at checkpoints.
      if (mode === "FULL") report("disk_fsync_ms", "Commit with fsync (disk latency)", s.avg, " ms", (v) => v > 10, 2);
      else report("disk_commit_ms", "Commit as the bot does (NORMAL)", s.avg, " ms", (v) => v > 1, 3);
    }
  } catch (e) {
    note(`Failed: ${describeError(e)}`);
  } finally {
    for (const suffix of ["", "-wal", "-shm"]) rmSync(scratch + suffix, { force: true });
  }
}

async function database() {
  section(`Database (${dbPath}, read-only)`);
  if (!existsSync(dbPath)) return note("Not found: skipped.");
  const size = (path: string) => (existsSync(path) ? statSync(path).size / 2 ** 20 : 0);
  report("db_mb", "Database file", size(dbPath), " MB");
  // A WAL that keeps growing means checkpoints can't finish (a reader that never lets go).
  report("wal_mb", "Write-ahead log (-wal)", size(`${dbPath}-wal`), " MB", (v) => v > 64);
  const db = new Database(dbPath, { readonly: true });
  try {
    const one = (sql: string) => Object.values(db.query(sql).get() as Record<string, number>)[0]!;
    const free = one("PRAGMA freelist_count") / Math.max(1, one("PRAGMA page_count"));
    report("db_free_pct", "Free pages in the file", 100 * free, " %", undefined, 0);
    note(`Rows: ${one("SELECT count(*) FROM users")} accounts, ${one("SELECT count(*) FROM drinks")} drinks, ${one("SELECT count(*) FROM groups")} groups`);
    // What the bot asks most: recent drinks by account (the drinks_user_time index) and a full count.
    const recent = db.query("SELECT user_id, count(*) FROM drinks WHERE created_at > ? GROUP BY user_id");
    const indexed = db.query("SELECT alcohol_mg, created_at FROM drinks WHERE user_id = (SELECT id FROM users LIMIT 1) AND created_at > ? ORDER BY created_at");
    const dayAgo = Date.now() - 86_400_000;
    const times = (fn: () => unknown) => Promise.all(Array.from({ length: 5 }, () => timed(fn))).then((t) => stats(t).p50);
    report("db_scan_ms", "Last day's drinks, all accounts", await times(() => recent.all(dayAgo)), " ms", (v) => v > 50, 2);
    report("db_lookup_ms", "One account's recent drinks", await times(() => indexed.all(dayAgo - 2 * 86_400_000)), " ms", (v) => v > 5, 3);
  } finally {
    db.close();
  }
}

// ---------- CPU work the bot does, timed here (same CPU, so a slow result means a slow CPU) ----------

async function cpuWork() {
  section("The bot's heavier work, timed in this process");
  const now = Date.now();
  const drinks = Array.from({ length: 8 }, (_, i) => ({ alcoholMg: 14_000, createdAt: now - 6 * 3_600_000 + i * 1_800_000 }));
  const series = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `Testi ${i + 1}`, body: { weight: 80, height: 180, gender: "mies" as const }, drinks }));
  const build = () => buildPermilleChart({ title: "Perfcheck", series, now, named: true })!;
  await svgToPng(build().svg); // warm up (fonts)
  const chart: number[] = [];
  const png: number[] = [];
  for (let i = 0; i < 5; i++) {
    let svg = "";
    chart.push(await timed(() => (svg = build().svg)));
    png.push(await timed(() => svgToPng(svg)));
  }
  report("chart_svg_ms", "Chart, 6 people (estimates + SVG)", stats(chart).p50, " ms", (v) => v > 50);
  report("chart_png_ms", "Chart to PNG (resvg, /kuvaaja)", stats(png).p50, " ms", (v) => v > 300, 0);

  const cachePath = join(dataDir, "alkometriikka-cache.json");
  const products = new Products({ url: "http://unused.invalid", cachePath });
  if (existsSync(cachePath) && products.loadCache()) {
    const queries = ["k", "karhu", "jallu", "lapin kulta", "koskenkorva", "olut"];
    for (const q of queries) products.search(q); // warm up
    const times: number[] = [];
    for (let i = 0; i < 3; i++) for (const q of queries) times.push(await timed(() => products.search(q)));
    report("search_ms", `Product search, ${products.count} products`, stats(times).p50, " ms", (v) => v > 20, 2);
  } else {
    note("No Alko catalogue cache: product search skipped.");
  }

  // Names and body data are decrypted for every member shown; a throwaway key, nobody's data.
  const crypto = createCrypto(Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(32))).toString("hex"));
  const sealed = crypto.seal("users.body_enc", "x", JSON.stringify({ weight: 80, height: 180, gender: "mies" }));
  const n = 5000;
  const t = await timed(() => {
    for (let i = 0; i < n; i++) crypto.open("users.body_enc", "x", sealed);
  });
  report("decrypt_us", "Decrypting one value (AES-GCM)", (1000 * t) / n, " µs", (v) => v > 100);
}

// ---------- ----------

const save = process.argv.includes("--save");
console.log(`Bläkkiskili perfcheck, ${new Date().toISOString()}${baseline.__at ? `, baseline from ${new Date(baseline.__at).toISOString()}` : ""}`);
for (const part of [system, responsiveness, services, disk, database, cpuWork]) {
  try {
    await part();
  } catch (e) {
    note(`Failed: ${describeError(e)}`);
  }
}

section(warnings.length ? `⚠ Worth a look: ${warnings.join("; ")}` : "Nothing stands out.");
if (warnings.length) {
  console.log(
    [
      "  Steal or load high: the server is short of CPU (the provider, or something else running: `docker stats`, `top`).",
      "  Bot CPU high, page requests slow: the bot itself is busy (`docker compose logs kili --since 15m`).",
      "  Disk numbers high: the provider's storage is slow; WAL large: a checkpoint is stuck (restart the bot).",
      "  Memory near the limit or OOM kills: raise mem_limit in docker-compose.yml (RUNBOOK §7, Capacity).",
    ].join("\n"),
  );
}
if (save) {
  writeFileSync(baselinePath, JSON.stringify({ results: { ...results, __at: Date.now() } }, null, 2));
  console.log(`\nSaved as the baseline: ${baselinePath}`);
} else if (!existsSync(baselinePath)) {
  console.log("\nNo baseline yet: run with --save once while everything is fine, to compare against later.");
}
