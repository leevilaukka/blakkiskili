// Tiny in-process scheduler for periodic maintenance jobs (backups, inactivity cleanup).

export interface Job {
  name: string;
  everyMs: number;
  firstDelayMs: number;
  run: () => unknown | Promise<unknown>;
}

/** A job whose run is still going after this many of its later turns is reported, once per run: a hung one would never run again. */
const STUCK_AFTER = 5;

/** Starts the jobs. A run never overlaps the previous one. Returns a stop function. */
export function startJobs(jobs: Job[], onError: (job: string, err: unknown) => void): () => void {
  const timers: Timer[] = [];
  for (const job of jobs) {
    let running = false;
    let missed = 0;
    const tick = async () => {
      if (running) {
        missed += 1;
        if (missed === STUCK_AFTER) onError(job.name, new Error(`Still running after ${STUCK_AFTER} more of its turns: is it stuck?`));
        return;
      }
      running = true;
      missed = 0;
      try {
        await job.run();
      } catch (err) {
        onError(job.name, err);
      } finally {
        running = false;
      }
    };
    timers.push(setTimeout(tick, job.firstDelayMs), setInterval(tick, job.everyMs));
  }
  return () => timers.forEach((t) => clearTimeout(t));
}
