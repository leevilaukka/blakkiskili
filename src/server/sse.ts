// Server-sent events: pushes fresh data to open pages without them asking.
//
// A channel is one thing people watch (see api/live.ts). Each channel is rendered once per push and
// written out once per format its viewers asked for (and per what they were sent last, for the format
// that sends only changes), and the same text goes to all of them, so the cost grows with the number
// of watched channels, not viewers (the VPS has one CPU).
//
// A push happens (a) when the ChangeBus says something in the channel changed, at most once per
// `minGapMs` (less often when the pushes are big, see notify), and (b) every `tickMs` while anyone is watching, because the estimate falls with
// the clock even when nothing is logged. The tick also keeps idle connections alive.

import { describeError } from "../lib/redact.ts";
import { stackFrames } from "../ops/errors.ts";
import type { Change, ChangeBus } from "../services/changebus.ts";

export interface HubOptions {
  bus: ChangeBus;
  /** The data to send for a channel; null when it no longer exists (viewers are told to stop). */
  render: (channel: string) => unknown | null;
  /**
   * The data as JSON, in the form the viewer asked for; plain JSON by default. `sent`: what this gave
   * with the last message that went to the viewer, for a form that builds on it (undefined: nothing to
   * build on, send all of it).
   */
  encode?: (data: unknown, form: Form, sent: unknown) => Encoded;
  /** Which of the channels people are watching right now a change affects. */
  channelsFor: (change: Change, watched: readonly string[]) => string[];
  tickMs?: number;
  /** A comment line sent to every viewer this often, so a quiet stream is never idle for long. */
  keepAliveMs?: number;
  minGapMs?: number;
  /** A viewer that hasn't taken anything for this long loses its place; its page reconnects if it comes back. */
  stallMs?: number;
  /** Open streams in total, and per owner (an account, or a screen token). */
  maxTotal?: number;
  maxPerOwner?: number;
  /**
   * Whether the sign-in session a stream was opened with still holds; checked every tick, so a
   * stream ends within `tickMs` of its session expiring or being revoked anywhere.
   */
  sessionAlive?: (session: string) => boolean;
}

/** How a viewer wants its data: as the JSON routes give it, with small charts, only what changed, or that even when the hour does (api/live.ts). */
export type Form = "plain" | "packed" | "changes" | "moves";

interface Encoded {
  text: string;
  sent?: unknown;
  /** For the wait before the next push: how much it stands for in characters, when that isn't the text's length. */
  weight?: number;
}

/**
 * Sends `text` to a viewer. False when it wasn't sent because the viewer hasn't taken the previous
 * one yet (a phone with no signal, a sleeping laptop): queued up, updates for connections like that
 * would fill the memory. With `last`, the goodbye, it is sent whatever is waiting.
 */
type Send = (text: string, last?: boolean) => unknown;

/** Stops the stream when called. */
export interface Subscription {
  (): void;
  /** The viewer has taken everything sent to it: if a push was skipped meanwhile, it gets the newest data. */
  drained: () => void;
}

interface Viewer {
  owner: string;
  /** The sign-in session the stream belongs to (an account's page; not event screens). */
  session?: string;
  form: Form;
  /** What its last message left it with (HubOptions.encode). */
  sent?: unknown;
  send: Send;
  /** Since when pushes have been skipped because the one before hasn't left yet (0: none have); the newest data goes when it has. */
  behindSince: number;
  close?: () => void;
}

interface Channel {
  viewers: Set<Viewer>;
  lastPush: number;
  /** How long the last push was, in characters (or its weight): the next change waits longer after a big one. */
  size: number;
  timer?: ReturnType<typeof setTimeout>;
}

/** 100 kB a second: smaller pushes keep to minGapMs. A group's changes count as more than they are (livewire.ts, WORK). */
const GAP_MS_PER_CHAR = 1000 / 100_000;

/** A viewer this far behind no longer has its place kept: what it has would take memory, so it gets everything when it catches up. */
const KEEP_SENT_MS = 30_000;

/** How long pushes to many channels go on before other work gets a turn. */
const SLICE_MS = 10;

export class Hub {
  private readonly channels = new Map<string, Channel>();
  private readonly perOwner = new Map<string, number>();
  private total = 0;
  /** Channels to push to as soon as those before them have been (deliverDue). */
  private readonly due = new Set<string>();
  private delivering = false;
  private ticker?: ReturnType<typeof setInterval>;
  private keeper?: ReturnType<typeof setInterval>;
  private readonly unsubscribe: () => void;
  private readonly tickMs: number;
  private readonly keepAliveMs: number;
  private readonly minGapMs: number;
  private readonly stallMs: number;
  private stalled = 0;
  /** Since the start: `takeStalled` leaves it. */
  stalledTotal = 0;
  private readonly maxTotal: number;
  private readonly maxPerOwner: number;

  constructor(private readonly opts: HubOptions) {
    this.tickMs = opts.tickMs ?? 15_000;
    this.keepAliveMs = opts.keepAliveMs ?? 5_000;
    this.minGapMs = opts.minGapMs ?? 1_000;
    this.stallMs = opts.stallMs ?? 120_000;
    this.maxTotal = opts.maxTotal ?? 2_000;
    this.maxPerOwner = opts.maxPerOwner ?? 5;
    this.unsubscribe = opts.bus.subscribe((change) => {
      if (this.channels.size === 0) return;
      for (const channel of opts.channelsFor(change, [...this.channels.keys()])) this.notify(channel);
    });
  }

  get viewers() {
    return this.total;
  }

  /** Streams closed since the last time this was asked because nothing got through to them (stallMs). */
  takeStalled(): number {
    const n = this.stalled;
    this.stalled = 0;
    return n;
  }

  hasRoom(owner: string): boolean {
    return this.total < this.maxTotal && (this.perOwner.get(owner) ?? 0) < this.maxPerOwner;
  }

  /**
   * Starts sending to `send`, beginning with the current data. `close` ends the response (used by
   * endOwner and endSession). Returns how to stop, or null when full.
   */
  subscribe(channel: string, owner: string, send: Send, close?: () => void, session?: string, form: Form = "plain"): Subscription | null {
    if (!this.hasRoom(owner)) return null;
    const viewer: Viewer = { owner, session, form, send, close, behindSince: 0 };
    let ch = this.channels.get(channel);
    if (!ch) this.channels.set(channel, (ch = { viewers: new Set(), lastPush: 0, size: 0 }));
    ch.viewers.add(viewer);
    this.total += 1;
    this.perOwner.set(owner, (this.perOwner.get(owner) ?? 0) + 1);
    if (!this.ticker) this.ticker = setInterval(() => this.tick(), this.tickMs);
    if (!this.keeper) this.keeper = setInterval(() => this.keepAlive(), this.keepAliveMs);

    this.deliver(channel, viewer);
    return Object.assign(() => this.remove(channel, viewer), {
      drained: () => {
        if (viewer.behindSince && this.channels.get(channel)?.viewers.has(viewer)) this.deliver(channel, viewer);
      },
    });
  }

  /** Tells every stream of `owner` to stop and closes them (the account signed out everywhere). */
  endOwner(owner: string): number {
    return this.endWhere((v) => v.owner === owner);
  }

  /** Tells every stream opened with `session` to stop and closes them (that browser signed out). */
  endSession(session: string): number {
    return this.endWhere((v) => v.session === session);
  }

  private endWhere(match: (v: Viewer) => boolean): number {
    let ended = 0;
    for (const [channel, ch] of [...this.channels]) {
      for (const v of [...ch.viewers]) {
        if (!match(v)) continue;
        this.end(channel, v);
        ended += 1;
      }
    }
    return ended;
  }

  /** Tells a viewer there is nothing to come back to, and closes its stream: its place is free even if it never leaves. */
  private end(channel: string, viewer: Viewer) {
    this.remove(channel, viewer);
    try {
      viewer.send("event: end\ndata: {}\n\n", true);
      viewer.close?.();
    } catch {
      // already closed
    }
  }

  /** Stops everything (timers and the bus listener). */
  close() {
    this.unsubscribe();
    if (this.ticker) clearInterval(this.ticker);
    if (this.keeper) clearInterval(this.keeper);
    this.ticker = undefined;
    this.keeper = undefined;
    for (const ch of this.channels.values()) if (ch.timer) clearTimeout(ch.timer);
    this.channels.clear();
    this.due.clear();
    this.perOwner.clear();
    this.total = 0;
  }

  private remove(channel: string, viewer: Viewer) {
    const ch = this.channels.get(channel);
    if (!ch?.viewers.delete(viewer)) return;
    this.total -= 1;
    const left = (this.perOwner.get(viewer.owner) ?? 1) - 1;
    if (left <= 0) this.perOwner.delete(viewer.owner);
    else this.perOwner.set(viewer.owner, left);
    if (ch.viewers.size === 0) {
      if (ch.timer) clearTimeout(ch.timer);
      this.channels.delete(channel);
    }
    if (this.total === 0) {
      if (this.ticker) clearInterval(this.ticker);
      if (this.keeper) clearInterval(this.keeper);
      this.ticker = undefined;
      this.keeper = undefined;
    }
  }

  /** What to send for the channel now, by format and by what was sent last, each written out when first asked for; null when the channel is gone. */
  private message(channel: string): ((v: Viewer) => Encoded) | null {
    const failed = (e: unknown) => {
      console.error("SSE render failed:", describeError(e), ...stackFrames(e));
      return ": render failed\n\n"; // keeps the connection alive; the next push tries again
    };
    let data: unknown;
    try {
      data = this.opts.render(channel);
    } catch (e) {
      const text = failed(e);
      return ({ sent }) => ({ text, sent });
    }
    if (data === null) return null; // account deleted, left the group, screen link revoked
    const encode = this.opts.encode ?? ((d: unknown): Encoded => ({ text: JSON.stringify(d) }));
    const written = new Map<Form, Map<unknown, Encoded>>();
    return ({ form, sent }) => {
      let bySent = written.get(form);
      if (!bySent) written.set(form, (bySent = new Map()));
      let message = bySent.get(sent);
      if (!message) {
        try {
          const made = encode(data, form, sent);
          message = { text: `event: update\ndata: ${made.text}\n\n`, sent: made.sent, weight: made.weight };
        } catch (e) {
          message = { text: failed(e), sent };
        }
        bySent.set(sent, message);
      }
      return message;
    };
  }

  private deliver(channel: string, only?: Viewer) {
    const ch = this.channels.get(channel);
    if (!ch) return;
    const messageFor = this.message(channel);
    if (!messageFor) {
      for (const v of only ? [only] : [...ch.viewers]) this.end(channel, v);
      return;
    }
    ch.lastPush = Date.now();
    ch.size = 0;
    for (const v of only ? [only] : [...ch.viewers]) {
      try {
        const { text, sent, weight = text.length } = messageFor(v);
        ch.size = Math.max(ch.size, weight);
        if (v.send(text) === false) {
          v.behindSince ||= Date.now();
          if (Date.now() - v.behindSince > KEEP_SENT_MS) v.sent = undefined;
        } else {
          v.behindSince = 0;
          v.sent = sent;
        }
      } catch {
        this.remove(channel, v); // the connection is already closed
      }
    }
  }

  /**
   * Something in the channel changed: push soon, but not more than once per minGapMs, or per
   * GAP_MS_PER_CHAR of the last push if that is longer. Telegram and Discord groups have no member
   * limit, so on a busy night a huge one would otherwise send its whole page every second to everyone
   * watching. Never later than the next tick, which pushes anyway.
   */
  private notify(channel: string) {
    const ch = this.channels.get(channel);
    if (!ch || ch.timer) return;
    const wait = Math.max(0, ch.lastPush + Math.min(this.tickMs, Math.max(this.minGapMs, ch.size * GAP_MS_PER_CHAR)) - Date.now());
    ch.timer = setTimeout(() => {
      ch.timer = undefined;
      this.due.add(channel);
      // After the other timers that are up by now: one round for them all, or each would be a slice of its own.
      setImmediate(() => void this.deliverDue());
    }, wait);
  }

  /** SSE comment lines are ignored by the browser; they only keep the connection from looking idle. */
  private keepAlive() {
    for (const [channel, ch] of this.channels) {
      for (const v of [...ch.viewers]) {
        try {
          v.send(": keepalive\n\n");
        } catch {
          this.remove(channel, v);
        }
      }
    }
  }

  /** Gives up on viewers that have been stalled for long. No goodbye ("end" means the page has nothing to come back to). */
  private dropStalled() {
    const before = Date.now() - this.stallMs;
    for (const [channel, ch] of [...this.channels]) {
      for (const v of [...ch.viewers]) {
        if (!v.behindSince || v.behindSince > before) continue;
        this.remove(channel, v);
        this.stalled += 1;
        this.stalledTotal += 1;
        try {
          v.close?.();
        } catch {
          // already closed
        }
      }
    }
  }

  /**
   * Pushes to the channels waiting in `due`, in slices: a thousand pages in one go would hold up the
   * bot and every request for a second or two at a tick, and for a tenth of one when everyone in a
   * big group is watching it and one of them drinks. All their data would be in memory at once too.
   */
  private async deliverDue() {
    if (this.delivering) return; // the round going on takes these as well
    this.delivering = true;
    try {
      let since = performance.now();
      for (const channel of this.due) {
        this.due.delete(channel); // first, so a change from here on has it pushed again
        this.deliver(channel); // nothing if everyone left meanwhile
        if (performance.now() - since < SLICE_MS) continue;
        await new Promise((resolve) => setImmediate(resolve));
        since = performance.now();
      }
    } finally {
      this.delivering = false;
    }
  }

  private tick() {
    this.dropStalled();
    const alive = this.opts.sessionAlive;
    if (alive) {
      const sessions = new Set<string>();
      for (const ch of this.channels.values()) for (const v of ch.viewers) if (v.session) sessions.add(v.session);
      for (const s of sessions) if (!alive(s)) this.endSession(s);
    }
    for (const channel of this.channels.keys()) this.due.add(channel);
    void this.deliverDue();
  }
}
