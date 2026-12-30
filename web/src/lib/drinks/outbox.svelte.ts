/**
 * Logging a drink without a connection, as a phone's own apps do: a drink that can't reach the
 * server (no network, the bot restarting, no answer in time) waits in this browser's IndexedDB
 * (#lib/drinks/outbox-store.ts) with the time it was tapped, and is sent when the connection is back:
 * when the page comes online or into view, on a retry timer with backoff, and on Chromium through
 * Background Sync even with the app closed (src/service-worker). When and how often it tries is
 * #lib/drinks/outbox-core.ts; this module holds what the page shows.
 *
 * It is put there before the first try: a phone may end the app in the middle of one, when the note
 * has already said Lisätty.
 *
 * Every drink this sends carries a random key (LogDrinkRequest.key), so sending one again after
 * an answer was lost doesn't log it twice: the server answers with the drink it logged, or says it
 * was deleted since. A drink is
 * sent only while the account it was logged for is signed in (Me.outboxTag), and says which that
 * is: another tab may have signed in to another account since. A local account's
 * drinks never leave the browser anyway, so nothing of it is queued.
 *
 * Nothing that runs inside a $effect may read this module's state before its first await, or the
 * effect reruns whenever it changes: that is how the layout once called flush in a loop.
 */
import type { DrinkItem, LogDrinkRequest } from "#shared/api.ts";
import { fill, T } from "../i18n.svelte.ts";
import { api, ApiError, errorText } from "../api.ts";
import { showNote } from "./drinknote.svelte.ts";
import { ANSWER_MS, createCourier, OUTBOX_LOCK, outcomeOf, undoOf, type Trigger } from "./outbox-core.ts";
import { clearQueue, dequeue, enqueue, queued, replace, type QueuedDrink, type QueuedItem } from "./outbox-store.ts";
import { forgetCopy, noteLogged } from "../offline/copy.ts";
import { session } from "../session.svelte.ts";
import { showError } from "../ui/toasts.svelte.ts";

/** The server takes drinks at most a week back: older ones of another account can only go. */
const WEEK_MS = 7 * 24 * 3600_000;
export const SYNC_TAG = "kili-outbox";

/** The signed-in account's drinks that wait, oldest first, and how many taken back only the server has yet to hear of. */
export const outbox = $state<{ waiting: QueuedDrink[]; undoing: number; sending: boolean }>({ waiting: [], undoing: 0, sending: false });

/** Keys of drinks whose first try is under way: in the storage already, but not waiting. */
const onTheirWay = new Set<string>();

const owner = () => (session.local ? undefined : session.me?.outboxTag);

function newKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

/** The request never got an answer of ours: no network, Cloudflare's 502-504 while the bot restarts, or aborted for taking too long. */
const lostConnection = (e: unknown) =>
  e instanceof TypeError || (e instanceof ApiError && e.code === "network") || (e instanceof DOMException && e.name === "AbortError");

/**
 * Logs a drink, or queues it when it can't be sent now. `label` is what the note calls a queued
 * drink (the server names a logged one), `standardDrinks` how much it is, if known, for the estimate meanwhile.
 */
export async function logDrink(drink: LogDrinkRequest, label: string, standardDrinks?: number): Promise<{ drink: DrinkItem; queued?: undefined } | { queued: QueuedDrink; drink?: undefined }> {
  const tag = owner();
  if (!tag) return { drink: await api.log(drink) };
  const sent = { ...drink, at: drink.at ?? Date.now(), key: drink.key ?? newKey() };
  // A drink tapped "now" is sent without `at`, so the server's clock dates it as before; queued, it keeps the tap's time.
  const now = drink.at === undefined ? { ...sent, at: undefined } : sent;
  const waiting: QueuedDrink = { key: sent.key, owner: tag, request: sent, label, standardDrinks };
  onTheirWay.add(sent.key);
  const kept = enqueue(waiting); // beside the request, not before it: the tap isn't slower for it
  const drop = () => void kept.then(() => dequeue(sent.key)).catch(() => {}).finally(() => onTheirWay.delete(sent.key));
  // No answer in time: the request is aborted and the drink waits (if it got through after all, the key makes the next send a no-op).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ANSWER_MS);
  try {
    const logged = await api.log({ ...now, owner: tag }, abort.signal);
    if (typeof logged.id !== "number") throw new TypeError("the answer was cut off");
    noteLogged(tag, logged);
    drop();
    return { drink: logged };
  } catch (e) {
    if ((!abort.signal.aborted && !lostConnection(e)) || owner() !== tag) {
      drop();
      throw e;
    }
    await kept;
    onTheirWay.delete(sent.key);
    outbox.waiting = [...outbox.waiting.filter((d) => d.key !== sent.key), waiting].sort((a, b) => a.request.at - b.request.at);
    courier.failed();
    void askBackgroundSync();
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "queued" })); // the estimate counts it
    return { queued: waiting };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Takes back a drink that was queued (the note's Kumoa). It waits only because no answer came, so
 * the server may have it after all, be getting it right now, or have got it since: it is told to
 * delete what it logged under the drink's key, now or when the connection is back.
 */
export async function cancel(drink: { key: string; label: string }): Promise<void> {
  const tag = owner();
  if (!tag) return;
  const waiting = outbox.waiting.find((d) => d.key === drink.key);
  outbox.waiting = outbox.waiting.filter((d) => d.key !== drink.key);
  outbox.undoing++;
  await replace(drink.key, undoOf(waiting ?? { ...drink, owner: tag, request: { at: Date.now() } }));
  // Twice: a pass already running was loaded before this and knows nothing of it.
  void flush("manual").then(() => flush("start"));
  void askBackgroundSync();
}

/** What waits for the signed-in account; another account's that the server would no longer take go. */
async function reload(): Promise<QueuedItem[]> {
  const tag = owner();
  const all = await queued();
  for (const d of all) if (d.owner !== tag && d.request.at < Date.now() - WEEK_MS) await dequeue(d.key);
  const own = tag ? all.filter((d) => d.owner === tag && !onTheirWay.has(d.key)) : []; // signed out: another account's drinks aren't shown or sent
  outbox.waiting = own.filter((d): d is QueuedDrink => d.undo === undefined);
  outbox.undoing = own.length - outbox.waiting.length;
  return own;
}

type Locks = { request(name: string, options: { ifAvailable: boolean }, work: (lock: unknown) => Promise<boolean>): Promise<boolean> };
const locks = (): Locks | undefined => (navigator as Navigator & { locks?: Locks }).locks;

const courier = createCourier({
  load: reload,
  send: async (d, signal) => {
    // signed out, or in to another account, in the middle of a pass: the rest wait for theirs
    if (owner() !== d.owner) throw new ApiError(401, "unauthorized");
    if (d.undo !== undefined) await api.unlog(d.undo, d.owner, signal);
    else {
      const logged = await api.log({ ...d.request, owner: d.owner }, signal);
      if (typeof logged.id === "number") noteLogged(d.owner, logged);
    }
  },
  remove: async (key) => {
    await dequeue(key);
    outbox.waiting = outbox.waiting.filter((w) => w.key !== key);
  },
  classify: (e, d) => outcomeOf(e instanceof ApiError ? e.status : null, e instanceof ApiError ? e.code : undefined, d, Date.now()),
  refused: (d, e) => void (d.undo || showError(fill(T.parts.outbox.refused, { drink: d.label, error: errorText(e) }))),
  delivered: (sent) => {
    if (sent) showNote(T.parts.outbox.sent(sent));
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "outbox" }));
  },
  sending: (on) => {
    outbox.sending = on;
  },
  // One tab (or the service worker) sends at a time; where Web Locks are missing the server's key still logs a drink once.
  lock: locks()
    ? (work) =>
        locks()!.request(OUTBOX_LOCK, { ifAvailable: true }, async (lock) => {
          if (!lock) return false;
          await work();
          return true;
        })
    : undefined,
  now: () => Date.now(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  // Shown only with the console's verbose/debug level: keys are random and nothing leaves the browser.
  log: (event, fields) => console.debug(`[${event}]`, fields),
});

/**
 * Sends what waits, in order; stops at the first that can't get through. `trigger` says why:
 * automatic ones wait for the backoff after a failure, "manual" (a button) and "online" don't.
 */
export function flush(trigger: Trigger): Promise<void> {
  if (!owner()) {
    outbox.waiting = [];
    outbox.undoing = 0;
    // Nobody signed in: only what has waited here for over a week goes, whoever's it was.
    return reload().then(() => {}, () => {});
  }
  return courier.flush(trigger);
}

/** Chromium sends the outbox from the service worker when the connection is back, even with the app closed. */
async function askBackgroundSync() {
  try {
    const reg = (await navigator.serviceWorker?.ready) as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } };
    await reg?.sync?.register(SYNC_TAG);
  } catch {}
}

const somethingWaits = () => outbox.waiting.length + outbox.undoing > 0;

let started = false;

/** From the layout once signed in (inside untrack): loads what waits and keeps trying while something does. */
export function startOutbox() {
  if (started) return void flush("account");
  started = true;
  window.addEventListener("online", () => void (somethingWaits() && flush("online")));
  document.addEventListener("visibilitychange", () => void (document.visibilityState === "visible" && somethingWaits() && flush("visible")));
  // the service worker's Background Sync with this page open: the page sends (its errors show here)
  navigator.serviceWorker?.addEventListener("message", (e) => e.data?.type === SYNC_TAG && void flush("sync"));
  void flush("start");
}

/** Before signing out: sends what can be sent, drinks and undoings both. */
export async function sendBeforeLeaving() {
  if (somethingWaits()) await flush("manual");
}

/** The signed-in account signs out or was deleted: nothing of it may stay behind. Call it while it is still in `session`. */
export async function forgetOutbox() {
  const tag = owner();
  outbox.waiting = [];
  outbox.undoing = 0;
  courier.reset();
  forgetCopy();
  if (tag) await clearQueue(tag).catch(() => {});
}
