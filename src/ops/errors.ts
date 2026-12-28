// Unexpected errors, reported to the admins (the same channel as admin alerts: Telegram, then
// Discord DMs) besides the log, so a bug is noticed without reading `docker compose logs`.
//
// What a report holds: where it happened (a command, a menu node, an API route's pattern; never
// an id, a callback's argument or a URL), the error's name and message, and stack frames as paths
// in the repository. Everything is redacted (secrets, interaction tokens) before it is logged or
// sent. Reports are grouped by a fingerprint, so a bug hit a hundred times is one message, with
// the count on its next message after `cooldownMs`. Nothing is stored: the groups are in memory.

import type { ClientErrorReport } from "../../shared/api.ts";
import { describeError, redact } from "../lib/redact.ts";
import { escapeHtml } from "../lib/format.ts";

export type ErrorSource = "telegram" | "discord" | "web" | "browser";

const SOURCE_LABELS: Record<ErrorSource, string> = {
  telegram: "Telegram bot",
  discord: "Discord bot",
  web: "website API",
  browser: "website, in a browser",
};

interface Group {
  count: number;
  /** Occurrences since the last message about it. */
  unsent: number;
  firstAt: number;
  lastAt: number;
  sentAt: number | null;
}

export interface ErrorReporterOptions {
  /** Sends an HTML message to every admin. Must not throw. */
  send: (html: string) => Promise<void>;
  /** Masked wherever they appear (bot token, client secrets). */
  secrets?: readonly string[];
  /** The build's short commit, shown in the message. */
  version?: string;
  now?: () => number;
  /** Hears of every error, a repeated one too (the admin page's count). Not of browsers' reports, which anyone can send. */
  counted?: () => void;
  /** A group is messaged again at most this often (with the count since). Default 6 h. */
  cooldownMs?: number;
  /** Messages per hour at most, server errors and browser reports each (a flood mustn't flood the admins). */
  perHour?: { server: number; browser: number };
  /** Groups kept (the least recently seen go first). */
  maxGroups?: number;
}

const HOUR_MS = 3600_000;
const MAX_FRAMES = 8;

export class ErrorReporter {
  private readonly groups = new Map<string, Group>();
  private readonly sent = { server: [] as number[], browser: [] as number[] };
  private readonly now: () => number;
  private readonly cooldownMs: number;
  private readonly perHour: { server: number; browser: number };
  private readonly maxGroups: number;
  /** Messages being sent, for tests to wait on. */
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly opts: ErrorReporterOptions) {
    this.now = opts.now ?? (() => Date.now());
    this.cooldownMs = opts.cooldownMs ?? 6 * HOUR_MS;
    this.perHour = opts.perHour ?? { server: 10, browser: 3 };
    this.maxGroups = opts.maxGroups ?? 300;
  }

  /** An error the server caught where nothing else handled it. `where`: a command, node or route pattern. Never throws. */
  report(source: Exclude<ErrorSource, "browser">, error: unknown, where?: string): void {
    try {
      this.opts.counted?.();
      this.record(source, where ?? null, describeError(error), stackFrames(error));
    } catch (e) {
      console.error("Could not report an error:", describeError(e));
    }
  }

  /** An error a browser reported. Anyone can send one, so the message says it is unverified. Never throws. */
  reportBrowser(r: ClientErrorReport): void {
    try {
      this.record("browser", r.route, `${r.name}: ${r.message}`, r.frames.slice(0, MAX_FRAMES));
    } catch (e) {
      console.error("Could not report an error:", describeError(e));
    }
  }

  /** Resolves when the messages started so far are sent. */
  flush(): Promise<void> {
    return this.pending;
  }

  private record(source: ErrorSource, where: string | null, headline: string, frames: string[]) {
    const secrets = this.opts.secrets ?? [];
    headline = redact(headline, secrets).slice(0, 500);
    frames = frames.map((f) => redact(f, secrets));
    where = where === null ? null : redact(where, secrets).slice(0, 100);
    console.error(`[error:${source}]${where ? ` ${where}:` : ""} ${headline}${frames.map((f) => `\n    at ${f}`).join("")}`);

    const now = this.now();
    const key = fingerprint(source, where, headline, frames);
    let group = this.groups.get(key);
    if (group) {
      // Most recently seen last, so the first key is the one to evict.
      this.groups.delete(key);
    } else {
      group = { count: 0, unsent: 0, firstAt: now, lastAt: now, sentAt: null };
      this.evict();
    }
    this.groups.set(key, group);
    group.count++;
    group.unsent++;
    group.lastAt = now;
    if (group.sentAt !== null && now - group.sentAt < this.cooldownMs) return;
    const budget = source === "browser" ? "browser" : "server";
    const recent = this.sent[budget].filter((t) => now - t < HOUR_MS);
    this.sent[budget] = recent;
    // Over the budget it stays unsent and counted: its next occurrence tries again.
    if (recent.length >= this.perHour[budget]) return;
    recent.push(now);
    const html = this.message(source, where, headline, frames, group);
    group.sentAt = now;
    group.unsent = 0;
    this.pending = this.pending.then(() => this.opts.send(html)).catch(() => {});
  }

  private evict() {
    while (this.groups.size >= this.maxGroups) {
      const oldest = this.groups.keys().next().value;
      if (oldest === undefined) return;
      this.groups.delete(oldest);
    }
  }

  private message(source: ErrorSource, where: string | null, headline: string, frames: string[], group: Group): string {
    const lines = [`🐞 <b>Bläkkiskili: error in the ${SOURCE_LABELS[source]}</b>`];
    if (source === "browser") lines.push("<i>Reported by a browser, unverified.</i>");
    if (where) lines.push(`${source === "browser" ? "Page" : "Where"}: <code>${escapeHtml(where)}</code>`);
    lines.push("", `<code>${escapeHtml(headline)}</code>`);
    if (frames.length > 0) lines.push(`<pre>${escapeHtml(frames.join("\n").slice(0, 2000))}</pre>`);
    if (group.unsent > 1) {
      const since = group.sentAt === null ? new Date(group.firstAt) : new Date(group.sentAt);
      lines.push(`${group.unsent} times since ${since.toISOString().slice(0, 16).replace("T", " ")} UTC.`);
    }
    if (this.opts.version) lines.push(`Version ${escapeHtml(this.opts.version)}`);
    return lines.join("\n");
  }
}

/**
 * The stack's frames as "function (path:line:col)", with paths from the repository's root
 * ("src/bot/menu.ts", "node_modules/grammy/…"), at most MAX_FRAMES. The stack's first line repeats
 * the message, which describeError already gave without any URL, so it is left out.
 */
export function stackFrames(error: unknown): string[] {
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  return stack
    .split("\n")
    .map((line) => /^\s*at (.+)$/.exec(line)?.[1]?.trim())
    .filter((f): f is string => !!f)
    .map(relativePath)
    .slice(0, MAX_FRAMES);
}

/** "/app/src/x.ts" or "file:///home/…/vuohiv2/src/x.ts" → "src/x.ts". */
export function relativePath(frame: string): string {
  return frame.replace(/(?:file:\/\/)?\/[^\s()]*?\/(src|shared|node_modules)\//g, "$1/");
}

/**
 * The same bug gives the same fingerprint: numbers in the message (ids, counts, positions) don't
 * count, and the place is the first frame in our own code, without its column.
 */
export function fingerprint(source: ErrorSource, where: string | null, headline: string, frames: readonly string[]): string {
  const own = frames.find((f) => (f.includes("src/") || f.includes("/_app/")) && !f.includes("node_modules/")) ?? frames[0] ?? "";
  const place = own.replace(/:\d+\)?$/, "");
  return [source, where ?? "", headline.replace(/\d+/g, "#"), place].join("|");
}
