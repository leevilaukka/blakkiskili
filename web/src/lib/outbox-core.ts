// Sending the offline outbox's waiting drinks (#lib/outbox.svelte.ts): when to try, how often, and
// what one pass does. Plain TypeScript with everything it touches passed in, so test/outbox.test.ts
// can drive it with a fake clock; nothing here reads Svelte state.
//
// The rules that keep it from hammering the server (the request storm of 2026-12-17, when the
// layout's $effect called flush in a loop and a waiting drink was sent thousands of times a second):
// - one pass at a time: a call while one runs shares it;
// - after a pass that couldn't get through, automatic tries wait a backoff (2 s, 5 s, 10 s, 30 s,
//   then every 60 s, each ±20%), with one timer; the browser's "online" and the person's own button
//   go at once, and a pass that gets through resets it;
// - across tabs and the service worker, one pass holds a lock (Web Locks, where there are).

import type { LogDrinkRequest } from "../../../shared/api.ts";

/** A drink waiting in this browser's IndexedDB (#lib/outbox-store.ts). */
export interface QueuedDrink {
  /** The request's own key too (LogDrinkRequest.key): sending it again logs nothing new. */
  key: string;
  /** Me.outboxTag of the account it was logged for: only sent while that account is signed in. */
  owner: string;
  /** With `at` (when it was tapped) and `key`. */
  request: LogDrinkRequest & { at: number; key: string };
  /** What the note and the waiting notice call it. */
  label: string;
}

/** What asked for a pass: automatic ones wait for the backoff, `BYPASS` ones don't. */
export type Trigger = "start" | "account" | "visible" | "timer" | "sync" | "online" | "manual";
const BYPASS: ReadonlySet<Trigger> = new Set(["online", "manual"]);

export const BACKOFF_MS = [2_000, 5_000, 10_000, 30_000, 60_000] as const;
/** No answer in this time: the request is aborted and counts as a lost connection. */
export const ANSWER_MS = 12_000;
/** The Web Locks name the page and the service worker share. */
export const OUTBOX_LOCK = "kili-outbox";

/** The wait after `failures` passes in a row that couldn't get through (1 or more), ±20%. */
export function backoffDelay(failures: number, random: () => number = Math.random): number {
  const base = BACKOFF_MS[Math.min(Math.max(failures, 1), BACKOFF_MS.length) - 1]!;
  return Math.round(base * (0.8 + 0.4 * random()));
}

/** `retry`: try again later (no connection, timeout, 401/429/5xx). `refused`: the server won't take it, drop it. */
export type Outcome = "retry" | "refused";

export interface CourierDeps {
  /** The signed-in account's waiting drinks, oldest first (also what the page shows). */
  load(): Promise<QueuedDrink[]>;
  /** Sends one; throws when it didn't get logged. */
  send(drink: QueuedDrink, signal: AbortSignal): Promise<void>;
  remove(key: string): Promise<void>;
  classify(e: unknown): Outcome;
  /** A drink the server refused (already removed from the queue). */
  refused(drink: QueuedDrink, e: unknown): void;
  /** `sent` drinks got through in a pass. */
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
    failures++;
    scheduleRetry("send");
  }

  async function pass(trigger: Trigger): Promise<void> {
    const waiting = await deps.load();
    if (!waiting.length) {
      reset();
      return;
    }
    log("outbox.flush.start", { trigger, queued: waiting.length, attempt: failures + 1 });
    let sent = 0;
    let stopped = false;
    for (const drink of waiting) {
      const abort = new AbortController();
      const timeout = deps.setTimer(() => abort.abort(), answerMs);
      const started = deps.now();
      log("outbox.request.start", { key: drink.key, attempt: failures + 1 });
      try {
        await deps.send(drink, abort.signal);
        log("outbox.request.success", { key: drink.key, ms: deps.now() - started });
        sent++;
      } catch (e) {
        const outcome = abort.signal.aborted ? "retry" : deps.classify(e);
        log("outbox.request.failure", { key: drink.key, ms: deps.now() - started, error: abort.signal.aborted ? "timeout" : errorClass(e), outcome });
        if (outcome === "retry") {
          stopped = true;
          break;
        }
        deps.refused(drink, e);
      } finally {
        deps.clearTimer(timeout);
      }
      await deps.remove(drink.key);
    }
    if (stopped) {
      failures++;
      cancelTimer();
      scheduleRetry("flush");
    } else reset();
    log("outbox.flush.end", { trigger, sent, left: waiting.length - sent, stopped });
    if (sent > 0) deps.delivered(sent);
  }

  async function guarded(trigger: Trigger): Promise<void> {
    deps.sending(true);
    try {
      const ran = deps.lock ? await deps.lock(() => pass(trigger)) : (await pass(trigger), true);
      if (!ran) {
        // another tab (or the service worker) is sending: look again once it should be done
        log("outbox.flush.skip", { trigger, reason: "locked" });
        scheduleRetry("locked");
      }
    } catch (e) {
      // IndexedDB unavailable or the lock refused: nothing can be sent from here now
      log("outbox.flush.skip", { trigger, reason: "error", error: errorClass(e) });
    } finally {
      deps.sending(false);
    }
  }

  function flush(trigger: Trigger): Promise<void> {
    if (running) {
      log("outbox.flush.skip", { trigger, reason: "running" });
      return running;
    }
    if (trigger === "online") reset(); // the connection is back: the backoff was about it
    if (!BYPASS.has(trigger) && deps.now() < notBefore) {
      log("outbox.flush.skip", { trigger, reason: "backoff", inMs: notBefore - deps.now() });
      return Promise.resolve();
    }
    running = guarded(trigger).finally(() => {
      running = null;
    });
    return running;
  }

  return { flush, failed, reset };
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
