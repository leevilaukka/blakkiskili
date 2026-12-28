// How busy the process has been, next to the counts of traffic.ts on the same line of the log: how
// long the event loop kept others waiting, and how long the work that grows with the groups took.
// RUNBOOK §6 says how to read it. Numbers only: never whose group, page or picture it was.

import { monitorEventLoopDelay } from "node:perf_hooks";

/** Answered API requests; a group's board read and built; a personal page's data; a picture, its wait for the others included. */
export type Work = "request" | "board" | "page" | "picture";

export interface Spread {
  p50: number;
  p95: number;
  p99: number;
  max: number;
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

  /** Milliseconds since the last time, which start again from zero. */
  take(): { loopMs?: Spread; workMs: Partial<Record<Work, Spread & { n: number }>> } {
    const workMs = Object.fromEntries([...this.work].map(([what, times]) => [what, times.summary()]));
    this.work = new Map();
    if (!this.loop) return { workMs };
    const { loop } = this;
    const late = (ns: number) => tenths(Math.max(0, ns / 1e6 - LOOK_EVERY_MS)) || 0;
    const loopMs = { p50: late(loop.percentile(50)), p95: late(loop.percentile(95)), p99: late(loop.percentile(99)), max: late(loop.max) };
    loop.reset();
    return { loopMs, workMs };
  }

  stop(): void {
    this.loop?.disable();
  }
}
