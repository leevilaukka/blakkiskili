// The machine under the bot, for the admin page's server numbers (loadhistory.ts): the processor,
// the container's memory and its limit, the disk and the database's files. What can't be read
// (another system than Linux, no container) is null, never a guess.

import { readFileSync, statfsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { AdminLoadNow, AdminMachine } from "../../shared/api.ts";

const MB = 2 ** 20;
const read = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};
const tenths = (n: number) => Math.round(n * 10) / 10;

interface CpuTimes {
  total: number;
  idle: number;
  iowait: number;
  steal: number;
}

/** All processors' time by what it went to: /proc/stat's first line. In a container it is the whole server's. */
export function cpuTimes(stat: string | null): CpuTimes | null {
  const n = stat?.split("\n")[0]?.trim().split(/\s+/).slice(1, 9).map(Number);
  if (n?.length !== 8 || n.some((x) => !Number.isFinite(x))) return null;
  return { total: n.reduce((a, b) => a + b, 0), idle: n[3]!, iowait: n[4]!, steal: n[7]! };
}

const busy = (t: CpuTimes) => t.total - t.idle - t.iowait;

/** Bytes from a cgroup file; null for "max" (no limit) and outside a container. */
const bytes = (text: string | null) => (text && /^\d+\s*$/.test(text) ? Number(text) : null);

export class Machine {
  private since: ReturnType<Machine["mark"]>;

  /** `dbPath`: the database's file, ":memory:" for none. `files` replaces reading /proc and /sys in tests. */
  constructor(
    private readonly dbPath: string,
    private readonly files: (path: string) => string | null = read,
  ) {
    this.since = this.mark();
  }

  private mark() {
    return { at: performance.now(), bot: process.cpuUsage(), server: cpuTimes(this.files("/proc/stat")) };
  }

  /** The numbers now; the processor's are averages since the last `restart()`. */
  look(): AdminMachine {
    const { since } = this;
    const now = this.mark();
    const used = now.bot.user + now.bot.system - since.bot.user - since.bot.system; // µs
    const server = since.server && now.server && now.server.total > since.server.total ? { a: since.server, b: now.server } : null;
    const share = (of: (t: CpuTimes) => number) => (server ? tenths((100 * (of(server.b) - of(server.a))) / (server.b.total - server.a.total)) : null);
    const { rss, heapUsed } = process.memoryUsage();
    const mb = (n: number | null) => (n === null ? null : Math.round(n / MB));
    const kills = this.files("/sys/fs/cgroup/memory.events")?.match(/^oom_kill (\d+)/m)?.[1];
    return {
      botCpu: tenths(used / 10 / Math.max(1, now.at - since.at)),
      cpu: share(busy),
      steal: share((t) => t.steal),
      iowait: share((t) => t.iowait),
      load: this.load(),
      rssMb: Math.round(rss / MB),
      heapMb: Math.round(heapUsed / MB),
      containerMb: mb(bytes(this.files("/sys/fs/cgroup/memory.current"))),
      limitMb: mb(bytes(this.files("/sys/fs/cgroup/memory.max"))),
      oomKills: kills === undefined ? null : Number(kills),
      ...this.disk(),
    };
  }

  /** This moment's, without the averages: cheap enough to ask every few seconds. */
  now(): Pick<AdminLoadNow, "clockMs" | "botCpuMs" | "cpu" | "load" | "rssMb" | "limitMb"> {
    const { at, bot, server } = this.mark();
    const limit = bytes(this.files("/sys/fs/cgroup/memory.max"));
    return {
      clockMs: at,
      botCpuMs: (bot.user + bot.system) / 1000,
      cpu: server && { busy: busy(server), total: server.total },
      load: this.load(),
      rssMb: Math.round(process.memoryUsage.rss() / MB),
      limitMb: limit === null ? null : Math.round(limit / MB),
    };
  }

  /** The whole server's processor time since it started, by what it went to (metrics.ts); null when it can't be read. */
  cpuSeconds(): Record<"busy" | "steal" | "iowait" | "idle", number> | null {
    const t = cpuTimes(this.files("/proc/stat"));
    // /proc/stat counts in hundredths of a second (USER_HZ) on every platform the bot runs on.
    return t && { busy: (busy(t) - t.steal) / 100, steal: t.steal / 100, iowait: t.iowait / 100, idle: t.idle / 100 };
  }

  private load(): number | null {
    const load = Number.parseFloat(this.files("/proc/loadavg") ?? "");
    return Number.isFinite(load) ? load : null;
  }

  /** The processor's averages start again from here. */
  restart(): void {
    this.since = this.mark();
  }

  private disk(): Pick<AdminMachine, "diskFreeMb" | "diskUsed" | "dbMb" | "walMb"> {
    const size = (path: string) => tenths((statSync(path, { throwIfNoEntry: false })?.size ?? 0) / MB);
    if (this.dbPath === ":memory:") return { diskFreeMb: null, diskUsed: null, dbMb: null, walMb: null };
    try {
      const { bsize, blocks, bfree, bavail } = statfsSync(dirname(this.dbPath));
      const used = blocks - bfree;
      // As df counts it: of what is there for others than root.
      return { diskFreeMb: Math.round((bavail * bsize) / MB), diskUsed: tenths((100 * used) / Math.max(1, used + bavail)), dbMb: size(this.dbPath), walMb: size(`${this.dbPath}-wal`) };
    } catch {
      return { diskFreeMb: null, diskUsed: null, dbMb: null, walMb: null };
    }
  }
}
