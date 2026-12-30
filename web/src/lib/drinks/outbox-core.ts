// Sending the offline outbox's waiting drinks (#lib/drinks/outbox.svelte.ts): when to try, how often, and
// what one pass does. Plain TypeScript with everything it touches passed in, so test/outbox.test.ts
// can drive it with a fake clock; nothing here reads Svelte state.
//
// The rules that keep it from hammering the server (the request storm of 2026-12-17, when the
// layout's $effect called flush in a loop and a waiting drink was sent thousands of times a second):
// - one pass at a time: a call while one runs shares it;
// - after a pass that couldn't get through, automatic tries wait a backoff (2 s, 5 s, 10 s, 30 s,
//   then every 60 s, each ±20%), with one timer; the browser's "online" and the person's own button
//   go at once ("online" at most every ONLINE_GAP_MS: a flapping connection fires it over and over),
//   and a pass that gets through resets it;
// - a pass that breaks off for any other reason (IndexedDB failing after a send) counts as one that
//   couldn't get through, or the drink still in the queue would be sent again at every trigger;
// - across tabs and the service worker, one pass holds a lock (Web Locks, where there are); a lock
//   held for LOCK_PATIENCE_MS (a tab the phone froze in the middle) is passed by, as the server's
//   key logs a drink once anyway.
//
// And the rules that keep it from getting stuck: every send and every storage call has a time limit,
// an entry that isn't one is dropped (`isQueued`), and an entry only the server can't handle waits
// aside while the rest go (`later`).

import type { LogDrinkRequest } from "#shared/api.ts";

/** What waits in this browser's IndexedDB (#lib/drinks/outbox-store.ts). */
interface Queued {
  /** Its own in the queue; a drink's is the request's too (LogDrinkRequest.key): sending it again logs nothing new. */
  key: string;
  /** Me.outboxTag of the account it was logged for: only sent while that account is signed in, and the server checks it. */
  owner: string;
  /** What the note and the waiting notice call it. */
  label: string;
}

export interface QueuedDrink extends Queued {
  /** With `at` (when it was tapped) and `key`. */
  request: LogDrinkRequest & { at: number; key: string };
  /** How much it is, when the page knew: for this device's own estimate meanwhile (#lib/offline/core.ts), never sent. */
  standardDrinks?: number;
  undo?: undefined;
}

/**
 * A waiting drink the person took back. Its first try may have reached the server with only the
 * answer lost, or another try may be on its way right now, so the server is told to delete whatever
 * it logged under the drink's key.
 */
export interface QueuedUndo extends Queued {
  /** The key of the drink taken back. */
  undo: string;
  /** `at` is the drink's, for its place in the queue. The kind is none the server logs, should an older page or worker send this as a drink. */
  request: { kind: "undo"; at: number; key: string };
}

export type QueuedItem = QueuedDrink | QueuedUndo;

/** What takes the place of a waiting drink that was taken back. */
export function undoOf(drink: Pick<QueuedDrink, "key" | "owner" | "label"> & { request: { at: number } }): QueuedUndo {
  const key = `undo_${drink.key}`;
  return { key, owner: drink.owner, label: drink.label, undo: drink.key, request: { kind: "undo", at: drink.request.at, key } };
}

/** What asked for a pass: automatic ones wait for the backoff, `BYPASS` ones don't. */
export type Trigger = "start" | "account" | "visible" | "timer" | "sync" | "online" | "manual";
const BYPASS: ReadonlySet<Trigger> = new Set(["online", "manual"]);

export const BACKOFF_MS = [2_000, 5_000, 10_000, 30_000, 60_000] as const;
/** "online" goes at once this long after the last time it did; sooner, it waits for the backoff as the rest. */
export const ONLINE_GAP_MS = 2_000;
/** No answer in this time: the request is aborted and counts as a lost connection. */
export const ANSWER_MS = 12_000;
/** The Web Locks name the page and the service worker share. */
export const OUTBOX_LOCK = "kili-outbox";

/** The wait after `failures` passes in a row that couldn't get through (1 or more), ±20%. */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const base = BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1]!;
  return Math.round(base * (0.8 + 0.4 * random()));
}

/** How long another tab may hold the lock before this one sends without it. */
export const LOCK_PATIENCE_MS = 120_000;
/** This many in a row the server can't handle: it isn't the drinks, the pass stops. */
const LATER_MAX = 3;
/** A drink refused for its time this soon after the tap: this device's clock is ahead, and the time will do in a while. */
const CLOCK_AHEAD_MS = 60 * 60_000;

/**
 * What an answer means for the entry:
 * - `retry`: nothing gets through now (no connection, no answer in time, signed out, another
 *   account's session, suspended, 429, the bot restarting): the pass stops, all of it waits;
 * - `later`: this one can't be taken now (a 500 of its own): it waits, the rest go;
 * - `gone`: the server had it and it was deleted since: drop it, nothing to tell;
 * - `refused`: the server won't take it: drop it and say so.
 */
export type Outcome = "retry" | "later" | "gone" | "refused";

/** `status` null: no answer (no network, aborted). `code`: the answer's own error code, if it had one. */
export function outcomeOf(status: number | null, code: string | undefined, item: QueuedItem, now: number): Outcome {
  if (status === null || code === "network") return "retry"; // "network": Cloudflare's own 502-504
  if (status === 401 || status === 429 || code === "other_account" || code === "suspended") return "retry";
  if (status === 410) return "gone";
  if (status === 422 && code === "invalid_time" && item.undo === undefined && item.request.at > now - CLOCK_AHEAD_MS) return "later";
  if (status >= 500) return "later";
  return "refused";
}

/** Whether what the browser's storage gave is an entry this can send: one that isn't would break every pass. */
export function isQueued(v: unknown): v is QueuedItem {
  const item = v as Partial<QueuedItem> | null;
  if (!item || typeof item !== "object" || typeof item.key !== "string" || typeof item.owner !== "string") return false;
  const request = item.request as Partial<QueuedItem["request"]> | undefined;
  if (!request || typeof request !== "object" || typeof request.kind !== "string" || !Number.isFinite(request.at)) return false;
  return item.undo === undefined ? request.key === item.key : typeof item.undo === "string";
}

export interface CourierDeps {
  /** What waits for the signed-in account, oldest first. */
  load(): Promise<QueuedItem[]>;
  /** Sends one; throws when it didn't get logged (or, taken back, deleted). */
  send(item: QueuedItem, signal: AbortSignal): Promise<void>;
  remove(key: string): Promise<void>;
  classify(e: unknown, item: QueuedItem): Outcome;
  /** One the server refused (removed from the queue next). */
  refused(item: QueuedItem, e: unknown): void;
  /** `sent` drinks got through in a pass (0 when only ones taken back did). */
  delivered(sent: number): void;
  sending(on: boolean): void;
  /** Runs `work` holding the outbox lock; false without running it if another tab holds it. Absent: no lock. */
  lock?(work: () => Promise<void>): Promise<boolean>;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  random?(): number;
  /** Diagnostics: event names and counts, never a drink's contents. */
  log?(event: string, fields: Record<string, unknown>): void;
  answerMs?: number;
}

export interface Courier {
  flush(trigger: Trigger): Promise<void>;
  /** A send outside a pass (logging a drink) didn't get through: count it and make sure a retry is due. */
  failed(): void;
  /** Nothing waits any more (the queue cleared): no retry. */
  reset(): void;
}

export function createCourier(deps: CourierDeps): Courier {
  const log = deps.log ?? (() => {});
  const answerMs = deps.answerMs ?? ANSWER_MS;
  let running: Promise<void> | null = null;
  let failures = 0;
  let notBefore = 0;
  let onlineAt = -Infinity;
  /** Since when another tab has held the lock at every try; null when it was free. */
  let lockedSince: number | null = null;
  /** failed() was called while a pass ran: that drink may not have been in it. */
  let failedMeanwhile = false;
  let timer: unknown = null;

  function cancelTimer() {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  }

  function reset() {
    failures = 0;
    notBefore = 0;
    cancelTimer();
  }

  /** One retry timer at most: a later failure doesn't add another. */
  function scheduleRetry(reason: string) {
    if (timer !== null) return;
    const delay = backoffDelay(failures, deps.random);
    notBefore = deps.now() + delay;
    timer = deps.setTimer(() => {
      timer = null;
      void flush("timer");
    }, delay);
    log("outbox.retry.scheduled", { reason, failures, delayMs: delay });
  }

  function failed() {
    failedMeanwhile = true;
    failures++;
    scheduleRetry("send");
  }

  /** Nothing left of what the pass had. A drink queued while it ran still needs its retry. */
  function allGone() {
    const more = failedMeanwhile;
    reset();
    if (more) failed();
  }

  async function pass(trigger: Trigger): Promise<void> {
    failedMeanwhile = false;
    const waiting = await deps.load();
    if (!waiting.length) return allGone();
    log("outbox.flush.start", { trigger, queued: waiting.length, attempt: failures + 1 });
    let sent = 0;
    let undone = 0;
    let dropped = 0;
    let later = 0;
    let laterInARow = 0;
    let stopped = false;
    for (const drink of waiting) {
      const abort = new AbortController();
      const timeout = deps.setTimer(() => abort.abort(), answerMs);
      const started = deps.now();
      log("outbox.request.start", { key: drink.key, attempt: failures + 1 });
      try {
        await deps.send(drink, abort.signal);
        log("outbox.request.success", { key: drink.key, ms: deps.now() - started });
        if (drink.undo) undone++;
        else sent++;
        laterInARow = 0;
      } catch (e) {
        const outcome = abort.signal.aborted ? "retry" : deps.classify(e, drink);
        log("outbox.request.failure", { key: drink.key, ms: deps.now() - started, error: abort.signal.aborted ? "timeout" : errorClass(e), outcome });
        if (outcome === "retry") {
          stopped = true;
          break;
        }
        if (outcome === "later") {
          later++;
          if (++laterInARow < LATER_MAX) continue;
          stopped = true;
          break;
        }
        laterInARow = 0;
        dropped++;
        if (outcome === "refused") deps.refused(drink, e);
      } finally {
        deps.clearTimer(timeout);
      }
      await deps.remove(drink.key);
    }
    if (stopped || later) {
      failures++;
      cancelTimer();
      scheduleRetry("flush");
    } else allGone();
    log("outbox.flush.end", { trigger, sent, left: waiting.length - sent - undone - dropped, stopped });
    if (sent + undone > 0) deps.delivered(sent);
  }

  async function guarded(trigger: Trigger): Promise<void> {
    deps.sending(true);
    try {
      const giveUpOnLock = lockedSince !== null && deps.now() - lockedSince >= LOCK_PATIENCE_MS;
      const ran = deps.lock && !giveUpOnLock ? await deps.lock(() => pass(trigger)) : (await pass(trigger), true);
      if (ran) lockedSince = null;
      else {
        // another tab (or the service worker) is sending: look again once it should be done
        lockedSince ??= deps.now();
        log("outbox.flush.skip", { trigger, reason: "locked" });
        scheduleRetry("locked");
      }
    } catch (e) {
      // IndexedDB failed or the lock was refused. What was sent but couldn't be taken off the queue
      // is sent again later (its key logs it once), after a wait like any other failure.
      log("outbox.flush.skip", { trigger, reason: "error", error: errorClass(e) });
      failures++;
      cancelTimer();
      scheduleRetry("error");
    } finally {
      deps.sending(false);
    }
  }

  function flush(trigger: Trigger): Promise<void> {
    if (running) {
      log("outbox.flush.skip", { trigger, reason: "running" });
      return running;
    }
    const now = deps.now();
    const settled = trigger !== "online" || now - onlineAt >= ONLINE_GAP_MS;
    if (trigger === "online" && settled) {
      onlineAt = now;
      reset(); // the connection is back: the backoff was about it
    }
    if (!(BYPASS.has(trigger) && settled) && now < notBefore) {
      log("outbox.flush.skip", { trigger, reason: "backoff", inMs: notBefore - now });
      return Promise.resolve();
    }
    running = guarded(trigger).finally(() => {
      running = null;
    });
    return running;
  }

  return { flush, failed, reset };
}

export interface BackgroundDeps {
  /** Everything waiting on this device, oldest first. */
  load(): Promise<QueuedItem[]>;
  remove(key: string): Promise<void>;
  /** GET /api/me: the signed-in account's outboxTag, null when signed out; throws when there is no telling (no network, 5xx). */
  signedIn(): Promise<string | null>;
  /** Sends one; the answer's status and error code. Throws when no answer came. */
  send(item: QueuedItem): Promise<{ status: number; code?: string }>;
  now(): number;
}

/**
 * The service worker's pass (Background Sync, no page open): the signed-in account's entries, once
 * each. Throws when the browser should run it again later. What the server refuses stays for the
 * page, which tells of it, and doesn't hold up the rest.
 */
export async function sendInBackground(deps: BackgroundDeps): Promise<void> {
  const waiting = await deps.load();
  if (!waiting.length) return;
  const owner = await deps.signedIn();
  if (!owner) return; // signed out: they wait for their account
  let again = false;
  for (const item of waiting) {
    if (item.owner !== owner) continue;
    const { status, code } = await deps.send(item);
    if (status < 300) {
      await deps.remove(item.key);
      continue;
    }
    const outcome = outcomeOf(status, code, item, deps.now());
    if (outcome === "gone") await deps.remove(item.key);
    else if (outcome === "later") again = true;
    else if (outcome === "retry") {
      if (status === 401 || status === 403 || status === 409) return; // not this account's session any more: trying again won't help
      throw new Error(`outbox: ${status}`);
    }
  }
  if (again) throw new Error("outbox: some left");
}

/** An error's kind for the diagnostics, without its message (which could carry a URL). */
function errorClass(e: unknown): string {
  if (e && typeof e === "object") {
    const status = (e as { status?: unknown }).status;
    const code = (e as { code?: unknown }).code;
    if (typeof status === "number") return `http_${status}${typeof code === "string" ? `_${code}` : ""}`;
    const name = (e as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return typeof e;
}
