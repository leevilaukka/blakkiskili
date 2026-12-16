// Crashes, told to the admins on the next start. A crashing process can't be trusted to send a
// message on its way out (the event loop is going down, Telegram may be slow), so the crash is
// written to a small file next to the database, synchronously, and the next start reads it.
//
// The same file says whether the previous run stopped cleanly: a run that neither stopped nor
// crashed was killed (out of memory, `docker kill`, a shutdown that hung, the server going down).
// Docker restarts the process either way, so without this nobody would know.
//
// A crash loop gives one message an hour at most, with the count since the last one. The file
// holds no personal data: the error's description and stack frames, as reported by errors.ts.

import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { escapeHtml } from "../lib/format.ts";
import { describeError, redact } from "../lib/redact.ts";
import { stackFrames } from "./errors.ts";

export const CRASH_FILE = "crashes.json";

interface CrashState {
  /** This run is going: still true at the next start means it didn't stop cleanly. */
  running: boolean;
  /** Crashes and unclean stops since the last message. */
  crashes: number;
  killed: number;
  last: { at: number; event: string; error: string; frames: string[] } | null;
  alertedAt: number | null;
}

const EMPTY: CrashState = { running: false, crashes: 0, killed: 0, last: null, alertedAt: null };
const ALERT_EVERY_MS = 3600_000;

export class CrashLog {
  constructor(
    /** The file; undefined keeps nothing (an in-memory database). */
    private readonly path: string | undefined,
    private readonly opts: {
      secrets?: readonly string[];
      now?: () => number;
      /** Count runs that ended without stopping or crashing. Off in development, where `bun --watch` restarts without a signal. */
      detectKills?: boolean;
    } = {},
  ) {}

  private get now() {
    return (this.opts.now ?? Date.now)();
  }

  /**
   * At start: the admins' message about the runs before this one, or null when there is nothing
   * to tell (or it was told less than an hour ago: then it is counted for the next message).
   * Marks this run as going.
   */
  start(): string | null {
    const state = this.read();
    if (state.running && this.opts.detectKills) state.killed++;
    let html: string | null = null;
    const now = this.now;
    if ((state.crashes > 0 || state.killed > 0) && (state.alertedAt === null || now - state.alertedAt >= ALERT_EVERY_MS)) {
      html = crashMessage(state);
      state.crashes = 0;
      state.killed = 0;
      state.last = null;
      state.alertedAt = now;
    }
    state.running = true;
    this.write(state);
    return html;
  }

  /** In the uncaughtException and unhandledRejection handler, just before exiting. Synchronous; never throws. */
  crashed(event: string, error: unknown): void {
    try {
      const state = this.read();
      const secrets = this.opts.secrets ?? [];
      state.running = false;
      state.crashes++;
      state.last = {
        at: this.now,
        event,
        error: redact(describeError(error), secrets).slice(0, 500),
        frames: stackFrames(error).map((f) => redact(f, secrets)),
      };
      this.write(state);
    } catch (e) {
      console.error("Could not record the crash:", describeError(e));
    }
  }

  /** A clean shutdown (SIGTERM, SIGINT). */
  stopped(): void {
    try {
      this.write({ ...this.read(), running: false });
    } catch (e) {
      console.error("Could not record the shutdown:", describeError(e));
    }
  }

  private read(): CrashState {
    if (!this.path) return { ...EMPTY };
    try {
      return { ...EMPTY, ...(JSON.parse(readFileSync(this.path, "utf8")) as Partial<CrashState>) };
    } catch {
      return { ...EMPTY };
    }
  }

  private write(state: CrashState) {
    if (!this.path) return;
    // Renamed into place, so a crash while writing leaves the old file whole.
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}

function crashMessage(state: CrashState): string {
  const lines: string[] = [];
  if (state.crashes > 0) {
    lines.push(`💥 <b>Bläkkiskili restarted after ${state.crashes === 1 ? "a crash" : `${state.crashes} crashes`}</b>`);
    if (state.last) {
      lines.push(`Last: ${new Date(state.last.at).toISOString().slice(0, 19).replace("T", " ")} UTC (${escapeHtml(state.last.event)})`);
      lines.push("", `<code>${escapeHtml(state.last.error)}</code>`);
      if (state.last.frames.length > 0) lines.push(`<pre>${escapeHtml(state.last.frames.join("\n").slice(0, 2000))}</pre>`);
    }
  }
  if (state.killed > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(
      `💥 <b>Bläkkiskili restarted after ${state.killed === 1 ? "a stop" : `${state.killed} stops`} without a clean shutdown</b>`,
      "Killed, out of memory, a shutdown that hung, or the server went down. See <code>docker compose logs kili</code>.",
    );
  }
  return lines.join("\n");
}
