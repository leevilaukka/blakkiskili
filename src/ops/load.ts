// How busy the process has been, next to the counts of traffic.ts on the same line of the log: how
// long the event loop kept others waiting, and how long the work that grows with the groups took.
// RUNBOOK §6 says how to read it. Numbers only: never whose group, page or picture it was.

import { monitorEventLoopDelay } from "node:perf_hooks";
import type { LoadCounted, LoadSpread, LoadWork } from "../../shared/api.ts";

/**
 * `request`: an answered API request. `board`: a group's board read and built. `page`: a personal
 * page's data. `picture`: a chart's, its wait for the others included. `telegram`: an update from its
 * arrival until handled, waiting for the same person's earlier one included. `telegramApi`: a call to
 * Telegram. `discord`: until Discord got its answer (it gives up after 3 s). `discordWork`: a command
 * that took longer, from that answer until its result was sent.
 */
export type Work = LoadWork;
/** `errors`: those that nothing handled (errors.ts). `telegramFailed`: calls Telegram didn't answer, or refused as too many or with its own error. */
export type Counted = LoadCounted;
export type Spread = LoadSpread;

export interface LoadSummary {
  loopMs?: Spread;
  workMs: Partial<Record<Work, Spread & { n: number }>>;
  counts: Partial<Record<Counted, number>>;
}

/** Times are kept as counts of how many were about so long, each step 19% longer than the one before: a busy evening takes no more memory than a quiet one. */
const FIRST_MS = 0.05;
const STEPS_TO_DOUBLE = 4;
const STEPS = 100;

class Times {
  private readonly counts = new Uint32Array(STEPS);
  private n = 0;
  private max = 0;

  add(ms: number) {
    const step = ms <= FIRST_MS ? 0 : Math.ceil(Math.log2(ms / FIRST_MS) * STEPS_TO_DOUBLE);
    this.counts[Math.min(step, STEPS - 1)]! += 1;
    this.n += 1;
    this.max = Math.max(this.max, ms);
  }

  summary(): Spread & { n: number } {
    const at = (share: number) => {
      let left = Math.ceil(share * this.n);
      const step = this.counts.findIndex((c) => (left -= c) <= 0);
      return tenths(Math.min(this.max, FIRST_MS * 2 ** (step / STEPS_TO_DOUBLE)));
    };
    return { n: this.n, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: tenths(this.max) };
  }
}

const tenths = (ms: number) => Math.round(ms * 10) / 10;

/** The event loop is looked at this often; its histogram counts this in every delay. */
const LOOK_EVERY_MS = 20;

export class Load {
  private work = new Map<Work, Times>();
  private counts: Partial<Record<Counted, number>> = {};
  private loop: ReturnType<typeof monitorEventLoopDelay> | undefined;

  /** Starts watching the event loop. Without it `take` tells only of the work. */
  watchLoop(): this {
    this.loop = monitorEventLoopDelay({ resolution: LOOK_EVERY_MS });
    this.loop.enable();
    return this;
  }

  took(what: Work, ms: number): void {
    let times = this.work.get(what);
    if (!times) this.work.set(what, (times = new Times()));
    times.add(ms);
  }

  /** Runs `work` and notes how long it took. */
  timed<T>(what: Work, work: () => T): T {
    const start = performance.now();
    try {
      return work();
    } finally {
      this.took(what, performance.now() - start);
    }
  }

  /** Notes how long `work` took until it was done, failed or not. */
  async timedAsync<T>(what: Work, work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await work();
    } finally {
      this.took(what, performance.now() - start);
    }
  }

  count(what: Counted): void {
    this.counts[what] = (this.counts[what] ?? 0) + 1;
  }

  /** What there is since the last `restart()`: milliseconds, and counts. */
  peek(): LoadSummary {
    const summary: LoadSummary = { workMs: Object.fromEntries([...this.work].map(([what, times]) => [what, times.summary()])), counts: { ...this.counts } };
    const { loop } = this;
    if (!loop) return summary;
    const late = (ns: number) => tenths(Math.max(0, ns / 1e6 - LOOK_EVERY_MS)) || 0;
    return { loopMs: { p50: late(loop.percentile(50)), p95: late(loop.percentile(95)), p99: late(loop.percentile(99)), max: late(loop.max) }, ...summary };
  }

  /** Starts again from zero. */
  restart(): void {
    this.work = new Map();
    this.counts = {};
    this.loop?.reset();
  }

  /** `peek()`, starting again. */
  take(): LoadSummary {
    const summary = this.peek();
    this.restart();
    return summary;
  }

  stop(): void {
    this.loop?.disable();
  }
}
