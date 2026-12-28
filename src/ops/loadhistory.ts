// How the bots and the site have been doing in the last three days, for the admin page's Palvelin
// tab: every ten minutes traffic.ts's counts, load.ts's times and the machine's numbers together.
//
// Kept in memory and in a small file next to the database (not in it, so not in its backups), so a
// restart, which is when one wants to look, doesn't lose it. Numbers, route patterns and job names
// only: never whose request, group or picture it was.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import type { AdminLoadNow, AdminLoadRoute, AdminLoadSample, AdminLoadView } from "../../shared/api.ts";
import { errorText } from "../lib/errortext.ts";
import { DAY_MS, MINUTE_MS } from "../lib/units.ts";
import type { Load } from "./load.ts";
import type { Machine } from "./machine.ts";
import type { JobLog } from "./scheduler.ts";
import type { Traffic, TrafficSummary } from "./traffic.ts";

export const LOAD_FILE = "load.json";
export const LOAD_EVERY_MS = 10 * MINUTE_MS;
export const LOAD_KEEP_MS = 3 * DAY_MS;
/** The worst routes of the time kept are shown. */
const ROUTES_SHOWN = 30;

export interface StreamCounts {
  open: number;
  stalled: number;
}

/** One period, as the file has it: the page gets the routes added up. */
type Period = AdminLoadSample & Pick<TrafficSummary, "routes" | "slow">;

export interface LoadHistoryOptions {
  /** The file; undefined keeps the numbers only in memory (an in-memory database). */
  path?: string;
  traffic: Traffic;
  load: Load;
  machine: Machine;
  jobs?: JobLog;
  /** When the latest backup snapshot was written, null when there is none. */
  snapshotAt?: () => number | null;
  now?: () => number;
}

export class LoadHistory {
  private readonly now: () => number;
  private readonly startedAt: number;
  private from: number;
  private periods: Period[];

  constructor(private readonly opts: LoadHistoryOptions) {
    this.now = opts.now ?? Date.now;
    this.startedAt = this.from = this.now();
    this.periods = this.read();
  }

  /** Ends the period and keeps it. `floods` as in Traffic.take; `asked`: whether the site had any requests. */
  take(streams: StreamCounts) {
    const taken = this.opts.traffic.take();
    const period = this.period(taken?.summary, streams);
    this.opts.load.restart();
    this.opts.machine.restart();
    this.from = period.at;
    this.periods.push(period);
    this.prune();
    this.write();
    return { period, asked: taken !== null, floods: taken?.floods ?? [] };
  }

  /** What the page shows. The period under way comes beside the ended ones, as its counts aren't comparable yet. */
  view(streams: number): AdminLoadView {
    this.prune();
    const current = this.period(this.opts.traffic.peek()?.summary, { open: streams, stalled: 0 });
    return {
      now: this.now(),
      everyMs: LOAD_EVERY_MS,
      keepMs: LOAD_KEEP_MS,
      samples: this.periods.map(sampleOf),
      current: sampleOf(current),
      routes: worstRoutes([...this.periods, current]),
      jobs: this.opts.jobs?.list() ?? [],
      snapshotAt: this.opts.snapshotAt?.() ?? null,
    };
  }

  /** This moment's numbers, for the tiles that keep up while the page is open. */
  live(streams: number): AdminLoadNow {
    return { startedAt: this.startedAt, ...this.opts.machine.now(), streams };
  }

  private period(summary: TrafficSummary | undefined, streams: StreamCounts): Period {
    const { loopMs, workMs, counts } = this.opts.load.peek();
    const at = this.now();
    const routes = summary?.routes ?? {};
    const answers = (is: (status: number) => boolean) =>
      Object.values(routes).reduce((sum, byStatus) => sum + Object.entries(byStatus).reduce((s, [status, n]) => s + (is(Number(status)) ? n : 0), 0), 0);
    return {
      at,
      ms: at - this.from,
      startedAt: this.startedAt,
      requests: summary?.requests ?? 0,
      refused: answers((s) => s === 429),
      failed: answers((s) => s >= 500),
      streams: streams.open,
      stalled: streams.stalled,
      loopMs: loopMs ?? null,
      workMs,
      counts,
      machine: this.opts.machine.look(),
      routes,
      slow: summary?.slow ?? {},
    };
  }

  private prune() {
    const from = this.now() - LOAD_KEEP_MS;
    if (this.periods.some((p) => p.at < from)) this.periods = this.periods.filter((p) => p.at >= from);
  }

  private read(): Period[] {
    if (!this.opts.path) return [];
    try {
      const { version, periods } = JSON.parse(readFileSync(this.opts.path, "utf8")) as { version: number; periods: Period[] };
      const from = this.startedAt - LOAD_KEEP_MS;
      // The first version ended a second, empty period right after each start's first one.
      return version === VERSION ? periods.filter((p) => p.at >= from && p.at <= this.startedAt && p.ms >= 1000) : [];
    } catch {
      return []; // the first start, or a file cut short: it begins anew
    }
  }

  private write() {
    if (!this.opts.path) return;
    try {
      // Renamed into place, so a stop while writing leaves the old file whole.
      const tmp = `${this.opts.path}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: VERSION, periods: this.periods }), { mode: 0o600 });
      renameSync(tmp, this.opts.path);
    } catch (e) {
      console.error("Could not save the server's numbers:", errorText(e));
    }
  }
}

/** Raised when a period's fields change so that old ones can't be shown: the file then begins anew. */
const VERSION = 1;

const sampleOf = ({ routes: _, slow: __, ...sample }: Period): AdminLoadSample => sample;

/** The routes that failed, were refused or were slow, the worst first. */
function worstRoutes(periods: readonly Period[]): AdminLoadRoute[] {
  const all = new Map<string, AdminLoadRoute>();
  const of = (route: string) => {
    let r = all.get(route);
    if (!r) all.set(route, (r = { route, failed: 0, refused: 0, slow: 0, maxMs: 0 }));
    return r;
  };
  for (const p of periods) {
    for (const [route, statuses] of Object.entries(p.routes)) {
      for (const [status, n] of Object.entries(statuses)) {
        if (Number(status) >= 500) of(route).failed += n;
        else if (status === "429") of(route).refused += n;
      }
    }
    for (const [route, s] of Object.entries(p.slow)) {
      const r = of(route);
      r.slow += s.count;
      r.maxMs = Math.max(r.maxMs, s.maxMs);
    }
  }
  return [...all.values()].sort((a, b) => b.failed - a.failed || b.refused - a.refused || b.slow - a.slow || (a.route < b.route ? -1 : 1)).slice(0, ROUTES_SHOWN);
}
