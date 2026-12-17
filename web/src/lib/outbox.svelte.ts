/**
 * Logging a drink without a connection, as a phone's own apps do: a drink that can't reach the
 * server (no network, the bot restarting, no answer in time) waits in this browser's IndexedDB
 * (#lib/outbox-store.ts) with the time it was tapped, and is sent when the connection is back:
 * when the page comes online or into view, every half a minute while some wait, and on Chromium
 * through Background Sync even with the app closed (src/service-worker).
 *
 * Every drink this sends carries a random key (LogDrinkRequest.key), so sending one again after
 * an answer was lost doesn't log it twice: the server answers with the drink it logged. A drink is
 * sent only while the account it was logged for is signed in (Me.outboxTag). A local account's
 * drinks never leave the browser anyway, so nothing of it is queued.
 */
import type { DrinkItem, LogDrinkRequest } from "../../../shared/api.ts";
import { api, ApiError, errorText } from "./api.ts";
import { showNote } from "./drinknote.svelte.ts";
import { clearQueue, dequeue, enqueue, queued, type QueuedDrink } from "./outbox-store.ts";
import { session } from "./session.svelte.ts";
import { showError } from "./toasts.svelte.ts";

/** No answer in this time: the drink waits (and if the first try got through after all, the key makes the second a no-op). */
const ANSWER_MS = 12_000;
const RETRY_MS = 30_000;
/** The server takes drinks at most a week back: older ones of another account can only go. */
const WEEK_MS = 7 * 24 * 3600_000;
export const SYNC_TAG = "kili-outbox";

/** The signed-in account's drinks that wait, oldest first. */
export const outbox = $state<{ waiting: QueuedDrink[]; sending: boolean }>({ waiting: [], sending: false });

const owner = () => (session.local ? undefined : session.me?.outboxTag);

function newKey(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
}

/** The request never got an answer of ours: no network, Cloudflare's 502-504 while the bot restarts, or no answer in time. */
const lostConnection = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && e.code === "network") || (e instanceof Error && e.message === "timeout");

function timeout(ms: number): Promise<never> {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

/**
 * Logs a drink, or queues it when it can't be sent now. `label` is what the note calls a queued
 * drink (the server names a logged one).
 */
export async function logDrink(drink: LogDrinkRequest, label: string): Promise<{ drink: DrinkItem; queued?: undefined } | { queued: QueuedDrink; drink?: undefined }> {
  const tag = owner();
  if (!tag) return { drink: await api.log(drink) };
  const sent = { ...drink, at: drink.at ?? Date.now(), key: drink.key ?? newKey() };
  // A drink tapped "now" is sent without `at`, so the server's clock dates it as before; queued, it keeps the tap's time.
  const now = drink.at === undefined ? { ...sent, at: undefined } : sent;
  try {
    return { drink: await Promise.race([api.log(now), timeout(ANSWER_MS)]) };
  } catch (e) {
    if (!lostConnection(e)) throw e;
    const waiting: QueuedDrink = { key: sent.key, owner: tag, request: sent, label };
    await enqueue(waiting);
    outbox.waiting = [...outbox.waiting, waiting].sort((a, b) => a.request.at - b.request.at);
    void askBackgroundSync();
    return { queued: waiting };
  }
}

/** Takes a waiting drink back (the note's Kumoa); false if it was sent meanwhile. */
export async function cancel(key: string): Promise<boolean> {
  const was = outbox.waiting.some((d) => d.key === key);
  await dequeue(key);
  outbox.waiting = outbox.waiting.filter((d) => d.key !== key);
  return was;
}

async function reload() {
  const tag = owner();
  const all = await queued();
  // Another account's drinks that the server would no longer take go; the rest wait for their account.
  for (const d of all) if (d.owner !== tag && d.request.at < Date.now() - WEEK_MS) await dequeue(d.key);
  outbox.waiting = tag ? all.filter((d) => d.owner === tag) : [];
}

/** Sends what waits, in order; stops at the first that can't get through. */
export async function flush(): Promise<void> {
  if (outbox.sending) return;
  if (!owner()) {
    outbox.waiting = []; // signed out: another account's drinks aren't shown or sent
    return;
  }
  outbox.sending = true;
  let sent = 0;
  try {
    await reload();
    for (const d of [...outbox.waiting]) {
      try {
        await api.log(d.request);
        sent++;
      } catch (e) {
        if (lostConnection(e)) break;
        if (e instanceof ApiError && (e.status === 401 || e.status === 429 || e.status >= 500)) break;
        // The server won't take it (a week old, a favourite since removed…): say so, don't keep trying.
        showError(`${d.label} jäi kirjaamatta: ${errorText(e)}`);
      }
      await dequeue(d.key);
      outbox.waiting = outbox.waiting.filter((w) => w.key !== d.key);
    }
  } catch {
    // IndexedDB unavailable: nothing waits here then
  } finally {
    outbox.sending = false;
  }
  if (sent > 0) {
    showNote(sent === 1 ? "Odottanut juoma lähetetty." : `${sent} odottanutta juomaa lähetetty.`);
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "outbox" }));
  }
}

/** Chromium sends the outbox from the service worker when the connection is back, even with the app closed. */
async function askBackgroundSync() {
  try {
    const reg = (await navigator.serviceWorker?.ready) as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } };
    await reg?.sync?.register(SYNC_TAG);
  } catch {}
}

let started = false;

/** From the layout once signed in: loads what waits and keeps trying while something does. */
export function startOutbox() {
  if (started) return void flush();
  started = true;
  const tryNow = () => void (outbox.waiting.length && flush());
  window.addEventListener("online", tryNow);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && tryNow());
  setInterval(() => navigator.onLine && tryNow(), RETRY_MS);
  // the service worker's Background Sync with this page open: the page sends (its errors show here)
  navigator.serviceWorker?.addEventListener("message", (e) => e.data?.type === SYNC_TAG && void flush());
  void flush();
}

/** The account was deleted: nothing of it may stay behind. */
export async function forgetOutbox() {
  outbox.waiting = [];
  await clearQueue().catch(() => {});
}
