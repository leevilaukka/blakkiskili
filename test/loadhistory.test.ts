// The server's numbers for the admin page: src/ops/loadhistory.ts, machine.ts and the jobs' log.

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorReporter } from "../src/ops/errors.ts";
import { Load } from "../src/ops/load.ts";
import { LOAD_EVERY_MS, LOAD_KEEP_MS, LoadHistory } from "../src/ops/loadhistory.ts";
import { cpuTimes, Machine } from "../src/ops/machine.ts";
import { JobLog, startJobs } from "../src/ops/scheduler.ts";
import { Traffic } from "../src/ops/traffic.ts";
import { usageBetween } from "../web/src/lib/loadnow.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const START = Date.parse("2026-12-28T12:00:00Z");
const dir = mkdtempSync(join(tmpdir(), "kili-load-"));
const path = join(dir, "load.json");
afterEach(() => rmSync(path, { force: true }));

function world(file: string | undefined = path, clock = { now: START }) {
  const traffic = new Traffic();
  const load = new Load();
  const history = new LoadHistory({ path: file, traffic, load, machine: new Machine(":memory:"), now: () => clock.now });
  const next = (streams = 0) => {
    clock.now += LOAD_EVERY_MS;
    return history.take({ open: streams, stalled: 0 });
  };
  return { traffic, load, history, clock, next };
}

describe("the server's numbers", () => {
  test("each period has its own counts and times, and looking at the one under way doesn't end it", () => {
    const w = world();
    w.traffic.answered("GET /api/dashboard", 200, 5);
    w.traffic.answered("GET /api/dashboard", 500, 5);
    w.traffic.answered("POST /api/drinks", 429, 5);
    w.load.took("request", 5);
    w.load.count("errors");
    w.clock.now += 60_000;
    for (let i = 0; i < 2; i += 1) expect(w.history.view(7).current).toMatchObject({ requests: 3, failed: 1, refused: 1, streams: 7, ms: 60_000, counts: { errors: 1 } });
    expect(w.history.view(7).samples).toEqual([]);
    const { period, asked } = w.next(4);
    expect(asked).toBe(true);
    expect(period).toMatchObject({ requests: 3, failed: 1, refused: 1, streams: 4, startedAt: START, workMs: { request: { n: 1 } }, counts: { errors: 1 } });
    // a quiet one is kept too: the memory and the delay are there also when nobody asks for anything
    expect(w.next().asked).toBe(false);
    const view = w.history.view(0);
    expect(view.samples.map((s) => [s.requests, s.failed, s.counts])).toEqual([[3, 1, { errors: 1 }], [0, 0, {}]]);
    expect(view.samples[1]!.ms).toBe(LOAD_EVERY_MS);
    expect(view.samples[0]!.machine.rssMb).toBeGreaterThan(10);
    expect(JSON.stringify(view.samples)).not.toContain("/api/"); // the routes come added up
  });

  test("the routes with trouble, over all the periods and the one under way, the worst first", () => {
    const w = world(undefined);
    w.traffic.answered("GET /api/groups/:group", 200, 900);
    w.traffic.answered("GET /api/me", 401, 3); // not signed in: no trouble
    w.next();
    w.traffic.answered("GET /api/groups/:group", 200, 700);
    w.traffic.answered("POST /api/drinks", 429, 3);
    w.next();
    w.traffic.answered("GET /api/year", 503, 3);
    expect(w.history.view(0).routes).toEqual([
      { route: "GET /api/year", failed: 1, refused: 0, slow: 0, maxMs: 0 },
      { route: "POST /api/drinks", failed: 0, refused: 1, slow: 0, maxMs: 0 },
      { route: "GET /api/groups/:group", failed: 0, refused: 0, slow: 2, maxMs: 900 },
    ]);
  });

  test("an empty period saved by the first version is dropped", () => {
    const w = world();
    w.next(1);
    w.history.take({ open: 2, stalled: 0 });
    w.next(3);
    expect(world(path, w.clock).history.view(0).samples.map((s) => s.streams)).toEqual([1, 3]);
  });

  test("outlive a restart, for three days", () => {
    const w = world();
    for (let i = 0; i < 3; i += 1) w.next(i + 1);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    w.clock.now += 5 * LOAD_EVERY_MS; // down for a while
    const again = world(path, w.clock);
    const { samples, current } = again.history.view(0);
    expect(samples.map((s) => s.streams)).toEqual([1, 2, 3]);
    expect(samples[0]!.startedAt).toBe(START);
    expect(current.startedAt).toBe(w.clock.now);
    again.clock.now = START + LOAD_KEEP_MS + LOAD_EVERY_MS + 1;
    expect(again.history.view(0).samples.map((s) => s.streams)).toEqual([2, 3]);
    again.next(9);
    expect(world(path, again.clock).history.view(0).samples.map((s) => s.streams)).toEqual([3, 9]);
  });

  test("stay bounded: three days of periods, in a small file", () => {
    const w = world();
    for (let i = 0; i < LOAD_KEEP_MS / LOAD_EVERY_MS + 50; i += 1) {
      for (const what of ["request", "board", "page", "picture", "telegram", "telegramApi", "discord", "discordWork"] as const) w.load.took(what, i);
      w.traffic.answered("POST /api/drinks", 201, 5);
      w.next();
    }
    expect(w.history.view(0).samples.length).toBeLessThanOrEqual(LOAD_KEEP_MS / LOAD_EVERY_MS + 1);
    expect(statSync(path).size).toBeLessThan(700_000);
  });

  test("a broken file, or none, begins anew; a disk that can't be written stops nothing", () => {
    for (const text of ["", "{", "[]", "null", '{"version":0,"periods":[{"at":1}]}']) {
      writeFileSync(path, text);
      const w = world();
      expect(w.history.view(0).samples).toEqual([]);
      w.next();
      expect(JSON.parse(readFileSync(path, "utf8")).periods).toHaveLength(1);
    }
    const logged = console.error;
    const lines: unknown[] = [];
    console.error = (...args: unknown[]) => void lines.push(args);
    try {
      const w = world(join(dir, "missing", "load.json"));
      w.next();
      expect(w.history.view(0).samples).toHaveLength(1);
    } finally {
      console.error = logged;
    }
    expect(lines).toHaveLength(1);
    expect(existsSync(join(dir, "missing"))).toBe(false);
  });
});

describe("the machine", () => {
  const files = (stat: string) => ({
    "/proc/stat": stat,
    "/proc/loadavg": "0.28 0.19 0.10 1/200 1\n",
    "/sys/fs/cgroup/memory.current": "104857600\n",
    "/sys/fs/cgroup/memory.max": "402653184\n",
    "/sys/fs/cgroup/memory.events": "low 0\noom 3\noom_kill 2\noom_group_kill 0\n",
  });

  test("the processor's shares are those of the period, and the memory is the container's", () => {
    let now: Record<string, string> = files("cpu 100 0 100 800 0 0 0 0 0 0\ncpu0 1");
    const machine = new Machine(":memory:", (p) => now[p] ?? null);
    now = files("cpu 150 0 130 900 10 0 0 10 0 0\ncpu0 1");
    // of 200: 50 + 30 + 10 stolen in use, 100 idle, 10 waiting
    expect(machine.look()).toMatchObject({ cpu: 45, steal: 5, iowait: 5, load: 0.28, containerMb: 100, limitMb: 384, oomKills: 2, diskFreeMb: null, dbMb: null });
    machine.restart();
    expect(machine.look()).toMatchObject({ cpu: null, steal: null }); // no time has passed
  });

  test("what can't be read is null", () => {
    expect(new Machine(":memory:", () => null).look()).toMatchObject({ cpu: null, steal: null, iowait: null, load: null, containerMb: null, limitMb: null, oomKills: null });
    expect(new Machine(":memory:", (p) => (p.endsWith("memory.max") ? "max\n" : null)).look().limitMb).toBeNull();
    for (const text of [null, "", "cpu", "cpu a b c d e f g h", "cpu 1 2 3"]) expect(cpuTimes(text)).toBeNull();
  });

  test("the disk and the database's files, and the bot's own use", () => {
    const db = join(dir, "kili.sqlite");
    writeFileSync(db, new Uint8Array(3 * 2 ** 20));
    // The share is compared with this process's own readings around the machine's, not with a fixed
    // number: on a busy computer the bot gets only a part of a processor.
    const reading = () => {
      const { user, system } = process.cpuUsage();
      return { at: performance.now(), usedMs: (user + system) / 1000 };
    };
    const before = reading();
    const machine = new Machine(db);
    const started = reading();
    for (const end = performance.now() + 60; performance.now() < end; );
    const ended = reading();
    const m = machine.look();
    const after = reading();
    expect(m).toMatchObject({ dbMb: 3, walMb: 0 });
    expect(m.diskFreeMb).toBeGreaterThan(0);
    expect(m.diskUsed).toBeWithin(0, 100.1);
    // The machine's period is between the inner and the outer readings, and so is its share (rounded to tenths).
    expect(m.botCpu).toBeGreaterThanOrEqual((100 * (ended.usedMs - started.usedMs)) / (after.at - before.at) - 0.1);
    expect(m.botCpu).toBeLessThanOrEqual((100 * (after.usedMs - before.usedMs)) / (ended.at - started.at) + 0.1);
  });
});

test("the jobs' latest runs", async () => {
  const log = new JobLog();
  let release = () => {};
  const stop = startJobs(
    [
      { name: "fine", everyMs: 100_000, firstDelayMs: 0, run: () => Bun.sleep(5) },
      { name: "broken", everyMs: 100_000, firstDelayMs: 0, run: () => Promise.reject(new Error("x")) },
      { name: "going", everyMs: 100_000, firstDelayMs: 0, run: () => new Promise<void>((r) => (release = r)) },
      { name: "later", everyMs: 100_000, firstDelayMs: 100_000, run: () => {} },
    ],
    () => {},
    log,
  );
  await Bun.sleep(60);
  stop();
  const jobs = Object.fromEntries(log.list().map((j) => [j.name, j]));
  expect(jobs.fine).toMatchObject({ runs: 1, failures: 0, lastFailed: false, running: false });
  expect(jobs.fine!.lastMs).toBeGreaterThanOrEqual(4);
  expect(jobs.broken).toMatchObject({ runs: 1, failures: 1, lastFailed: true });
  expect(jobs.going).toMatchObject({ runs: 0, running: true, lastMs: null });
  expect(jobs.later).toMatchObject({ runs: 0, lastAt: null, running: false });
  release();
});

test("an error counts each time, a browser's report never", () => {
  const load = new Load();
  const logged = console.error;
  console.error = () => {};
  try {
    const errors = new ErrorReporter({ send: async () => {}, counted: () => load.count("errors") });
    for (let i = 0; i < 3; i += 1) errors.report("web", new Error("same"));
    errors.reportBrowser({ route: "/", name: "Error", message: "x", frames: [] } as never);
  } finally {
    console.error = logged;
  }
  expect(load.take().counts).toEqual({ errors: 3 });
});

describe("this moment's numbers", () => {
  const files = { "/proc/stat": "cpu  100 0 50 800 40 0 0 10 0 0\n", "/proc/loadavg": "0.25 0.1 0.1 1/2 3\n", "/sys/fs/cgroup/memory.max": `${384 * 2 ** 20}\n` } as Record<string, string>;

  test("the processor's use comes from two answers, whatever the periods do in between", () => {
    const machine = new Machine(":memory:", (path) => files[path] ?? null);
    const a = { startedAt: 1, streams: 0, ...machine.now() };
    expect(a).toMatchObject({ cpu: { busy: 160, total: 1000 }, load: 0.25, limitMb: 384 });
    machine.restart();
    files["/proc/stat"] = "cpu  130 0 60 1050 50 0 0 10 0 0\n"; // 300 more, of which 40 busy
    const b = { ...a, ...machine.now(), clockMs: a.clockMs + 3000, botCpuMs: a.botCpuMs + 45 };
    expect(usageBetween(a, b)).toEqual({ botUse: 1.5, serverUse: 13.3 });
  });

  test("none from the first answer, over a restart or where it can't be read", () => {
    const none = { botUse: null, serverUse: null };
    const at = (clockMs: number, startedAt = 1) => ({ startedAt, clockMs, botCpuMs: clockMs / 10, cpu: null, load: null, rssMb: 1, limitMb: null, streams: 0 });
    expect(usageBetween(null, at(5))).toEqual(none);
    expect(usageBetween(at(9000), at(20, 2))).toEqual(none);
    expect(usageBetween(at(20), at(9000, 2))).toEqual(none);
    expect(usageBetween(at(20), at(20))).toEqual(none);
    expect(usageBetween(at(0), at(1000))).toEqual({ botUse: 10, serverUse: null });
  });
});

test("only an admin gets them, and watching them live isn't counted in them", async () => {
  const w = setup();
  const { history, traffic, load } = world(undefined);
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: "https://kili.test", adminIds: [1], loadHistory: history, traffic, load });
  try {
    const cookieOf = (telegramId: number) => {
      const { id } = w.services.accounts.register(tg(telegramId), { name: "x", weight: 80, height: 180, gender: "mies" }).profile;
      return `__Host-kili=${w.services.webSessions.createSession(id, w.services.identities.key({ platform: "telegram", platformUserId: telegramId })).sessionToken}`;
    };
    const ask = (cookie?: string, path = "/api/admin/load") => app(new Request(`https://kili.test${path}`, { headers: cookie ? { cookie } : {} }));
    expect((await ask()).status).toBe(401);
    expect((await ask(cookieOf(2))).status).toBe(404);
    const answer = await ask(cookieOf(1));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ everyMs: LOAD_EVERY_MS, samples: [], jobs: [], snapshotAt: null });
    const { requests } = history.view(0).current;
    expect(requests).toBe(3);
    const now = await ask(cookieOf(1), "/api/admin/load/now");
    expect(await now.json()).toMatchObject({ startedAt: START, streams: 0, rssMb: expect.any(Number), botCpuMs: expect.any(Number) });
    expect(history.view(0).current).toMatchObject({ requests: 3, workMs: { request: { n: 3 } } });
    expect((await ask(cookieOf(2), "/api/admin/load/now")).status).toBe(404); // a refused one is
    expect(history.view(0).current.requests).toBe(4);
  } finally {
    app.close();
  }
});
