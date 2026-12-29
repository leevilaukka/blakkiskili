// The numbers for Prometheus: src/ops/metrics.ts and the totals behind it.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { loadConfig } from "../src/config.ts";
import { HISTOGRAM_STEPS, Load } from "../src/ops/load.ts";
import { LoadHistory } from "../src/ops/loadhistory.ts";
import { Machine } from "../src/ops/machine.ts";
import { Metrics, serveMetrics, USAGE_EVERY_MS, type MetricsOptions } from "../src/ops/metrics.ts";
import { JobLog } from "../src/ops/scheduler.ts";
import { Traffic } from "../src/ops/traffic.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const START = Date.parse("2026-12-28T12:00:00.500Z");
const FILES: Record<string, string> = {
  "/proc/stat": "cpu  100 0 50 800 40 0 0 10 0 0\n",
  "/proc/loadavg": "0.25 0.1 0.1 1/2 3\n",
  "/sys/fs/cgroup/memory.max": `${384 * 2 ** 20}\n`,
  "/sys/fs/cgroup/memory.events": "low 0\noom_kill 2\n",
};

const running: Metrics[] = [];
afterEach(() => {
  for (const m of running.splice(0)) m.stop();
});

function world(more: Partial<MetricsOptions> = {}, files = FILES) {
  const opts = { traffic: new Traffic(), load: new Load(), machine: new Machine(":memory:", (path) => files[path] ?? null), jobs: new JobLog(), now: () => START, ...more };
  const metrics = new Metrics(opts);
  running.push(metrics);
  /** Its samples by name and labels, as Prometheus reads them. */
  const read = () => new Map(metrics.text().split("\n").filter((l) => l && !l.startsWith("#")).map((l) => [l.slice(0, l.lastIndexOf(" ")), Number(l.slice(l.lastIndexOf(" ") + 1))]));
  return { ...opts, metrics, read };
}

describe("numbers for Prometheus", () => {
  test("every line is in its text format: a type before the samples, no name or sample twice, no NaN", () => {
    const w = world({ streams: () => ({ open: 3, stalledTotal: 1 }), snapshotAt: () => START, version: "abc1234" });
    w.traffic.answered("GET /api/me", 200, 5);
    w.jobs.add({ name: 'odd "name"\\', everyMs: 1, firstDelayMs: 1, run: () => {} });
    const text = w.metrics.text();
    expect(text.endsWith("\n")).toBe(true);
    const typed = new Set<string>();
    const samples = new Set<string>();
    for (const line of text.trimEnd().split("\n")) {
      const type = /^# TYPE (\S+) (counter|gauge|histogram)$/.exec(line);
      if (type) {
        expect(typed.has(type[1]!)).toBe(false);
        typed.add(type[1]!);
        if (type[2] === "counter") expect(type[1]).toEndWith("_total");
      } else if (!line.startsWith("# HELP ")) {
        const [, name, , value] = /^([a-z_][a-z0-9_]*)(\{(?:[a-z_]+="(?:[^"\\\n]|\\["\\n])*",?)+\})? (\S+)$/.exec(line) ?? [];
        expect([line, typed.has(name!) || typed.has(name!.replace(/_(bucket|sum|count)$/, ""))]).toEqual([line, true]);
        expect([line, Number.isFinite(Number(value))]).toEqual([line, true]);
        const id = line.slice(0, line.lastIndexOf(" "));
        expect([id, samples.has(id)]).toEqual([id, false]);
        samples.add(id);
      }
    }
    expect(samples).toContain('kili_task_runs_total{task="odd \\"name\\"\\\\"}');
  });

  test("the server's and the process's", () => {
    const read = world({ streams: () => ({ open: 3, stalledTotal: 1 }), snapshotAt: () => START, version: "abc1234" }).read();
    expect(Object.fromEntries(read)).toMatchObject({
      'kili_build_info{version="abc1234"}': 1,
      process_start_time_seconds: START / 1000,
      kili_container_memory_limit_bytes: 384 * 2 ** 20,
      kili_container_oom_kills_total: 2,
      'kili_server_cpu_seconds_total{mode="busy"}': 1.5,
      'kili_server_cpu_seconds_total{mode="steal"}': 0.1,
      'kili_server_cpu_seconds_total{mode="iowait"}': 0.4,
      'kili_server_cpu_seconds_total{mode="idle"}': 8,
      kili_server_load1: 0.25,
      kili_live_streams: 3,
      kili_live_streams_stalled_total: 1,
      kili_backup_snapshot_timestamp_seconds: START / 1000,
    });
    expect(read.get("process_resident_memory_bytes")).toBeGreaterThan(10 * 2 ** 20);
    expect(read.get("process_cpu_seconds_total")).toBeGreaterThan(0);
  });

  test("what can't be read is left out, never a made-up zero", () => {
    const text = world({}, {}).metrics.text();
    for (const name of ["kili_server_", "kili_container_", "kili_disk_", "kili_database_", "kili_live_", "kili_backup_", "kili_task_", "kili_http_"]) expect(text).not.toContain(name);
    // but what is counted is there from the start, so that the first error shows as a rise
    expect(text).toContain("\nkili_errors_total 0\n");
    expect(text).toContain('\nkili_work_duration_seconds_count{work="discordWork"} 0\n');
  });

  test("they only grow, also when the ten-minute periods start again, and reading them changes no period", () => {
    const w = world();
    const history = new LoadHistory({ traffic: w.traffic, load: w.load, machine: w.machine, now: () => START });
    const some = () => {
      w.traffic.answered("GET /api/groups/:group", 200, 5);
      w.traffic.answered("GET /api/groups/:group", 429, 5);
      w.load.took("board", 10);
      w.load.count("errors");
    };
    some();
    w.read();
    expect(history.take({ open: 0, stalled: 0 }).period).toMatchObject({ requests: 2, refused: 1, counts: { errors: 1 }, workMs: { board: { n: 1 } } });
    some();
    expect(Object.fromEntries(w.read())).toMatchObject({
      'kili_http_requests_total{method="GET",route="/api/groups/:group",code="200"}': 2,
      'kili_http_requests_total{method="GET",route="/api/groups/:group",code="429"}': 2,
      kili_errors_total: 2,
      'kili_work_duration_seconds_count{work="board"}': 2,
      'kili_work_duration_seconds_sum{work="board"}': 0.02,
    });
    expect(history.view(0).current).toMatchObject({ requests: 2, counts: { errors: 1 } });
  });

  test("a time is in every bucket from its own up", () => {
    const load = new Load();
    const times = [0, 0.1, 0.11, 7, 7, 250, 1e9];
    for (const ms of times) load.took("page", ms);
    const { upTo, n, sumMs } = load.totals().work.find((x) => x.what === "page")!;
    expect(n).toBe(times.length);
    expect(sumMs).toBeCloseTo(times.reduce((a, b) => a + b));
    expect(upTo).toEqual(HISTOGRAM_STEPS.map(({ ms }) => times.filter((t) => t <= ms * (1 + 1e-9)).length));
    expect(HISTOGRAM_STEPS[0]!.ms).toBeCloseTo(0.1);
    expect(HISTOGRAM_STEPS.at(-1)!.ms).toBeGreaterThan(50_000);
  });

  test("the event loop's delay shows what held it up", async () => {
    const w = world();
    await Bun.sleep(60);
    const until = performance.now() + 150;
    while (performance.now() < until);
    await Bun.sleep(60);
    expect(w.read().get('kili_event_loop_delay_seconds{stat="max"}')).toBeGreaterThan(0.08);
    expect(w.read().get('kili_event_loop_delay_seconds{stat="max"}')).toBeGreaterThan(0.08); // a second look right after doesn't take it away
  });

  test("nothing of whose requests they were", async () => {
    const s = setup();
    const w = world();
    const app = serveTestApp({ services: s.services, botToken: "1:x", botUsername: "b", origin: "https://kili.test", traffic: w.traffic, load: w.load });
    try {
      const { id } = s.services.accounts.register(tg(1), { name: "Alice", weight: 80, height: 180, gender: "mies" }).profile;
      const group = s.services.groups.createWeb(id, "Salainen") as { id: string };
      const cookie = `__Host-kili=${s.services.webSessions.createSession(id, s.services.identities.key(tg(1))).sessionToken}`;
      for (const path of ["/api/me", "/api/groups", "/api/groups/salainen-osoite", `/api/groups/${group.id}`, "/api/nothing/here"]) await app(new Request(`https://kili.test${path}`, { headers: { cookie } }));
      const text = w.metrics.text();
      expect(text).toContain('route="/api/me",code="200"');
      for (const secret of [id, "Alice", "Salainen", "salainen", "nothing/here", group.id]) expect(text).not.toContain(secret);
    } finally {
      app.close();
    }
  });

  test("how much the bots and the site are used: counts, and nothing of who", () => {
    const s = setup();
    const w = world({ usage: () => s.services.stats.usage() });
    const { id } = s.services.accounts.register(tg(1), { name: "Alice", weight: 80, height: 180, gender: "mies" }).profile;
    s.services.accounts.register(tg(2), { name: "Bob", weight: 80, height: 180, gender: "mies" });
    const group = s.services.groups.createWeb(id, "Salainen") as { id: string };
    s.services.drinks.add(id, 12_000, "Kotiviini");
    s.services.stats.recordCommand("start");
    s.services.stats.recordFeature("search", "web", "chosen");
    s.services.stats.recordLocalAccount("started");
    expect(Object.fromEntries(w.read())).toMatchObject({
      kili_accounts: 2,
      'kili_accounts_by_login{login="telegram"}': 2,
      'kili_active_accounts{days="1"}': 1,
      'kili_active_accounts{days="30"}': 1,
      'kili_groups{kind="web"}': 1,
      'kili_groups{kind="discord"}': 0,
      'kili_active_groups{days="7"}': 1,
      kili_group_members: 1,
      kili_drinks: 1,
      'kili_recent_drinks{days="1"}': 1,
      'kili_commands_total{command="start"}': 1,
      'kili_feature_uses_total{feature="search",surface="web",outcome="chosen"}': 1,
      'kili_local_account_events_total{event="started"}': 1,
    });
    for (const secret of [id, "Alice", "Salainen", "Kotiviini", group.id]) expect(w.metrics.text()).not.toContain(secret);
    // The same as on the admin page.
    const usage = s.services.stats.usage();
    const admin = s.services.stats.global();
    const days = (counts: { days: number; n: number }[], d: number) => counts.find((c) => c.days === d)!.n;
    expect([days(usage.activeAccounts, 7), days(usage.activeAccounts, 30), days(usage.activeGroups, 7), days(usage.activeGroups, 30)]).toEqual([admin.activeUsers7, admin.activeUsers30, admin.activeGroups7, admin.activeGroups30]);
  });

  test("the usage is asked only now and then, and failing to doesn't take the rest away", () => {
    const s = setup();
    let at = START;
    let asked = 0;
    let broken = false;
    const usage = () => {
      asked += 1;
      if (broken) throw new Error("database is locked");
      return s.services.stats.usage();
    };
    const w = world({ usage, now: () => at });
    w.read();
    at += USAGE_EVERY_MS - 1;
    expect(w.read().get("kili_accounts")).toBe(0);
    expect(asked).toBe(1);
    broken = true;
    at += 1;
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const read = w.read();
      expect([read.has("kili_accounts"), read.has("process_resident_memory_bytes")]).toEqual([false, true]);
      expect(error).toHaveBeenCalledTimes(1);
    } finally {
      error.mockRestore();
    }
    broken = false;
    at += USAGE_EVERY_MS;
    expect(w.read().get("kili_accounts")).toBe(0);
  });

  test("served at /metrics and nowhere else, to be read only", async () => {
    const { metrics } = world();
    const server = serveMetrics(metrics, 0);
    const at = `http://127.0.0.1:${server.port}`;
    try {
      const res = await fetch(`${at}/metrics`);
      expect([res.status, res.headers.get("content-type")]).toEqual([200, "text/plain; version=0.0.4; charset=utf-8"]);
      expect(await res.text()).toContain("process_resident_memory_bytes ");
      for (const path of ["/", "/api/admin/load", "/healthz"]) expect((await fetch(at + path)).status).toBe(404);
      expect((await fetch(`${at}/metrics`, { method: "POST" })).status).toBe(404);
    } finally {
      await server.stop();
    }
  });

  test("Grafana's dashboard and alert and the runbook's queries ask only for what is served", () => {
    const load = new Load();
    const jobs = new JobLog();
    Object.assign(jobs.add({ name: "x", everyMs: 1, firstDelayMs: 1, run: () => {} }), { lastAt: START, lastMs: 1 });
    // With a database file, as it has the disk's numbers.
    const machine = new Machine(new URL(import.meta.url).pathname, (path) => FILES[path] ?? (path.endsWith("memory.current") ? "1000\n" : null));
    const s = setup();
    s.services.accounts.register(tg(1), { name: "A", weight: 80, height: 180, gender: "mies" });
    s.services.stats.recordCommand("start");
    s.services.stats.recordFeature("search", "web", "chosen");
    const w = world({ load, jobs, machine, streams: () => ({ open: 1, stalledTotal: 0 }), snapshotAt: () => START, usage: () => s.services.stats.usage() });
    w.traffic.answered("GET /api/me", 200, 1);
    const served = new Set([...w.metrics.text().matchAll(/^([a-z_0-9]+)[{ ]/gm)].map((m) => m[1]!));
    const file = (path: string) => readFileSync(new URL(`../deploy/${path}`, import.meta.url), "utf8");
    const runbook = file("RUNBOOK.md");
    for (const text of [file("grafana/dashboard.json"), file("grafana/alert.yml"), runbook.slice(runbook.indexOf("## 14."))]) {
      const asked = new Set([...text.matchAll(/\b((?:kili|process)_[a-z_0-9]+)(?=\{|\[| |`|\))/g)].map((m) => m[1]!));
      expect([...asked].filter((name) => !served.has(name) && name !== "kili_work_duration_seconds")).toEqual([]);
    }
    for (const [, work] of file("grafana/dashboard.json").matchAll(/work=\\"(\w+)\\"/g)) expect(load.totals().work.map((x) => x.what as string)).toContain(work!);
  });

  test("off unless METRICS_PORT is set, and never on the website's port", () => {
    const before = { ...process.env };
    try {
      Object.assign(process.env, { BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(40), WEB_ENABLED: "1", WEB_ORIGIN: "https://kili.test", WEB_PORT: "8081", METRICS_PORT: "" });
      expect(loadConfig().metricsPort).toBeUndefined();
      process.env.METRICS_PORT = "0";
      expect(loadConfig().metricsPort).toBeUndefined();
      process.env.METRICS_PORT = "9464";
      expect(loadConfig().metricsPort).toBe(9464);
      process.env.METRICS_PORT = "8081";
      expect(() => loadConfig()).toThrow("a port of its own");
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
      Object.assign(process.env, before);
    }
  });
});
