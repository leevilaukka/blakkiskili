// Tiny in-process scheduler for periodic maintenance jobs (backups, inactivity cleanup).

import type { AdminJob } from "../../shared/api.ts";

export interface Job {
  name: string;
  everyMs: number;
  firstDelayMs: number;
  run: () => unknown | Promise<unknown>;
}

/** A job whose run is still going after this many of its later turns is reported, once per run: a hung one would never run again. */
const STUCK_AFTER = 5;

/** How the jobs' latest runs went, for the admin page. In memory: a restart begins anew. */
export class JobLog {
  private readonly jobs = new Map<string, AdminJob>();

  add({ name, everyMs }: Job): AdminJob {
    const job: AdminJob = { name, everyMs, runs: 0, failures: 0, lastAt: null, lastMs: null, lastFailed: false, running: false };
    this.jobs.set(name, job);
    return job;
  }

  list(): AdminJob[] {
    return [...this.jobs.values()].map((j) => ({ ...j }));
  }
}

/** Starts the jobs: each first after its `firstDelayMs`, then every `everyMs` from there. A run never overlaps the previous one. Returns a stop function. */
export function startJobs(jobs: Job[], onError: (job: string, err: unknown) => void, log = new JobLog()): () => void {
  const timers: Timer[] = [];
  for (const job of jobs) {
    let running = false;
    const seen = log.add(job);
    let missed = 0;
    const tick = async () => {
      if (running) {
        missed += 1;
        if (missed === STUCK_AFTER) onError(job.name, new Error(`Still running after ${STUCK_AFTER} more of its turns: is it stuck?`));
        return;
      }
      running = seen.running = true;
      missed = 0;
      const start = performance.now();
      seen.lastAt = Date.now();
      seen.lastFailed = false;
      try {
        await job.run();
      } catch (err) {
        seen.lastFailed = true;
        seen.failures += 1;
        onError(job.name, err);
      } finally {
        running = seen.running = false;
        seen.runs += 1;
        seen.lastMs = Math.round(performance.now() - start);
      }
    };
    timers.push(
      setTimeout(() => {
        timers.push(setInterval(tick, job.everyMs));
        void tick();
      }, job.firstDelayMs),
    );
  }
  return () => timers.forEach((t) => clearTimeout(t));
}
