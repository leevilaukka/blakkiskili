// The numbers of traffic.ts, load.ts and machine.ts for Prometheus (RUNBOOK §14), in its text format:
// https://prometheus.io/docs/instrumenting/exposition_formats/
//
// They are totals since the start, which Prometheus reads now and then and takes the changes of, so
// reading them changes nothing for the admin page or the log. Served on a port of its own
// (METRICS_PORT), never on the website's: the tunnel's way in must not lead here.
//
// Numbers, route patterns and job names only: never whose request, group or picture it was.

import { monitorEventLoopDelay } from "node:perf_hooks";
import { HISTOGRAM_STEPS, LOOK_EVERY_MS, type Load } from "./load.ts";
import type { Machine } from "./machine.ts";
import type { JobLog } from "./scheduler.ts";
import type { Traffic } from "./traffic.ts";

export interface MetricsOptions {
  traffic: Traffic;
  load: Load;
  machine: Machine;
  jobs: JobLog;
  /** Live streams open now, and those given up on since the start; null while the website isn't running. */
  streams?: () => { open: number; stalledTotal: number } | null;
  /** When the latest backup snapshot was written, null when there is none. */
  snapshotAt?: () => number | null;
  /** The commit, short. */
  version?: string;
  now?: () => number;
}

type Labels = Record<string, string | number>;
type Sample = [value: number | null | undefined, labels?: Labels, suffix?: string];

const MB = 2 ** 20;
const escape = (v: string | number) => String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const labelled = (labels: Labels = {}) => {
  const all = Object.entries(labels).map(([k, v]) => `${k}="${escape(v)}"`);
  return all.length ? `{${all.join(",")}}` : "";
};
const seconds = (ms: number) => Number((ms / 1000).toPrecision(6));

/** A window of the event loop's delays shorter than this is left to grow: someone looking by hand must not take it from Prometheus. */
const LOOP_WINDOW_MS = 10_000;

export class Metrics {
  private readonly startedAt: number;
  private readonly loop = monitorEventLoopDelay({ resolution: LOOK_EVERY_MS });
  private loopSince = performance.now();

  constructor(private readonly opts: MetricsOptions) {
    this.startedAt = (opts.now ?? Date.now)();
    this.loop.enable();
  }

  stop(): void {
    this.loop.disable();
  }

  /** The page Prometheus reads. */
  text(): string {
    const { traffic, load, machine, jobs, streams, snapshotAt, version } = this.opts;
    const lines: string[] = [];
    /** A metric with its samples; those that can't be read here are left out, and so is one without any. */
    const metric = (type: "counter" | "gauge" | "histogram", name: string, help: string, samples: Sample[]) => {
      const there = samples.filter(([v]) => v !== null && v !== undefined && Number.isFinite(v));
      if (there.length === 0) return;
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`, ...there.map(([v, labels, suffix = ""]) => `${name}${suffix}${labelled(labels)} ${v}`));
    };

    const look = machine.look();
    const now = machine.now();
    const cpu = machine.cpuSeconds();
    metric("gauge", "kili_build_info", "The running version.", [[1, { version: version ?? "unknown" }]]);
    metric("gauge", "process_start_time_seconds", "When the process started.", [[seconds10(this.startedAt)]]);
    metric("counter", "process_cpu_seconds_total", "The bot's processor time.", [[seconds(now.botCpuMs)]]);
    metric("gauge", "process_resident_memory_bytes", "The bot's memory.", [[look.rssMb * MB]]);
    metric("gauge", "kili_heap_used_bytes", "Of it, JavaScript's objects.", [[look.heapMb * MB]]);
    metric("gauge", "kili_container_memory_bytes", "The container's memory, its files' cache included.", [[bytes(look.containerMb)]]);
    metric("gauge", "kili_container_memory_limit_bytes", "What the container is killed at.", [[bytes(look.limitMb)]]);
    metric("counter", "kili_container_oom_kills_total", "Out-of-memory kills in this container.", [[look.oomKills]]);
    metric("counter", "kili_server_cpu_seconds_total", "The whole server's processor time by what it went to. steal: taken by the provider's other customers.", cpu ? Object.entries(cpu).map(([mode, s]): Sample => [s, { mode }]) : []);
    metric("gauge", "kili_server_load1", "The server's load average over a minute.", [[look.load]]);
    metric("gauge", "kili_disk_free_bytes", "Free on the database's disk.", [[bytes(look.diskFreeMb)]]);
    metric("gauge", "kili_disk_used_ratio", "In use of the database's disk, 0 to 1.", [[look.diskUsed === null ? null : Number((look.diskUsed / 100).toFixed(4))]]);
    metric("gauge", "kili_database_bytes", "The database's files.", [[bytes(look.dbMb), { file: "main" }], [bytes(look.walMb), { file: "wal" }]]);

    metric("gauge", "kili_event_loop_delay_seconds", "How late the event loop was since the last reading.", this.loopDelay());
    const { work, counts } = load.totals();
    metric("histogram", "kili_work_duration_seconds", "How long work took, by kind (src/ops/load.ts tells what each is).", work.flatMap(({ what, upTo, n, sumMs }): Sample[] => [
      ...HISTOGRAM_STEPS.map(({ ms }, i): Sample => [upTo[i], { work: what, le: seconds(ms) }, "_bucket"]),
      [n, { work: what, le: "+Inf" }, "_bucket"],
      [seconds(sumMs), { work: what }, "_sum"],
      [n, { work: what }, "_count"],
    ]));
    metric("counter", "kili_errors_total", "Errors nothing handled, in the bots and the server.", [[counts.errors]]);
    metric("counter", "kili_telegram_calls_failed_total", "Calls Telegram didn't answer, or refused as too many or with its own error.", [[counts.telegramFailed]]);
    metric("counter", "kili_http_requests_total", "Answered API requests by route pattern and status.", traffic.totals().map(({ route, status, n }): Sample => {
      const [method, path] = route.split(" ") as [string, string];
      return [n, { method, route: path, code: status }];
    }));
    const live = streams?.() ?? null;
    metric("gauge", "kili_live_streams", "Live streams open now.", [[live?.open]]);
    metric("counter", "kili_live_streams_stalled_total", "Live streams given up on, as nothing got through.", [[live?.stalledTotal]]);

    // "task" and not "job", which is Prometheus's own label for what it reads.
    const tasks = jobs.list();
    metric("counter", "kili_task_runs_total", "Runs of the background jobs.", tasks.map((j) => [j.runs, { task: j.name }]));
    metric("counter", "kili_task_failures_total", "Of them, failed.", tasks.map((j) => [j.failures, { task: j.name }]));
    metric("gauge", "kili_task_last_run_timestamp_seconds", "When a job's latest run began.", tasks.map((j) => [j.lastAt === null ? null : seconds10(j.lastAt), { task: j.name }]));
    metric("gauge", "kili_task_last_duration_seconds", "How long it took.", tasks.map((j) => [j.lastMs === null ? null : seconds(j.lastMs), { task: j.name }]));
    const snapshot = snapshotAt?.() ?? null;
    metric("gauge", "kili_backup_snapshot_timestamp_seconds", "When the latest backup snapshot was written.", [[snapshot === null ? null : seconds10(snapshot)]]);
    return `${lines.join("\n")}\n`;
  }

  private loopDelay(): Sample[] {
    const { loop } = this;
    const late = (ns: number) => seconds(Math.max(0, ns / 1e6 - LOOK_EVERY_MS)) || 0;
    const samples: Sample[] = [
      [late(loop.percentile(50)), { stat: "p50" }],
      [late(loop.percentile(95)), { stat: "p95" }],
      [late(loop.percentile(99)), { stat: "p99" }],
      [late(loop.max), { stat: "max" }],
    ];
    if (performance.now() - this.loopSince >= LOOP_WINDOW_MS) {
      loop.reset();
      this.loopSince = performance.now();
    }
    return samples;
  }
}

const bytes = (mb: number | null) => (mb === null ? null : Math.round(mb * MB));
/** A moment: `seconds` keeps too few digits for one. */
const seconds10 = (at: number) => Math.round(at) / 1000;

/** Serves them at /metrics on `port`. Not reachable from outside the server by itself: see RUNBOOK §14. */
export function serveMetrics(metrics: Metrics, port: number) {
  const server = Bun.serve({
    port,
    routes: {
      "/metrics": { GET: () => new Response(metrics.text(), { headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8", "cache-control": "no-store" } }) },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
  console.log(`Metrics: listening on :${server.port}/metrics`);
  return {
    port: server.port!,
    stop: async () => {
      metrics.stop();
      await server.stop(true);
    },
  };
}
