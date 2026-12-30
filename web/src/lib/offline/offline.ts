// Answers from this device while the server can't be reached (api.ts asks here), and keeping the
// copy they come from fresh. An online account only: a local one has everything here anyway, and
// the Mini App can't start without a connection, so it keeps no copy.

import type { Dashboard } from "#shared/api.ts";
import { api, ApiError, onUnreachable } from "../api.ts";
import type { QueuedDrink, QueuedItem } from "../drinks/outbox-core.ts";
import { queued } from "../drinks/outbox-store.ts";
import { session } from "../session.svelte.ts";
import { forgetCopy, readCopy, saveCopy } from "./copy.ts";
import { offlineDashboard } from "./core.ts";

/** The signed-in account's own copy, never another's. */
function ownCopy() {
  const copy = session.local ? null : readCopy();
  return copy && copy.me.outboxTag === session.me?.outboxTag ? copy : null;
}

async function waiting(owner: string | undefined): Promise<QueuedDrink[]> {
  const all: QueuedItem[] = await queued().catch(() => []);
  return all.filter((d): d is QueuedDrink => d.undo === undefined && d.owner === owner);
}

/** The server's dashboard with the drinks it hasn't got yet, while some wait. */
export async function withWaiting(dash: Dashboard): Promise<Dashboard> {
  const copy = ownCopy();
  if (!copy) return dash;
  const drinks = await waiting(copy.me.outboxTag);
  return drinks.length ? offlineDashboard(copy, drinks, Date.now(), dash.session.drinks) : dash;
}

onUnreachable({
  dashboard: async () => {
    const copy = ownCopy();
    return copy && offlineDashboard(copy, await waiting(copy.me.outboxTag), Date.now());
  },
  favorites: () => ownCopy()?.favorites ?? null,
  mixes: () => ownCopy()?.mixes ?? null,
  lastDrink: () => {
    const copy = ownCopy();
    return copy && { drink: copy.last };
  },
});

let asking = false;
let again = false;

/** Takes a fresh copy. Called again meanwhile (another drink logged), it takes one more after. */
export async function refreshCopy(): Promise<void> {
  if (session.local || session.miniApp || !session.me) return;
  if (asking) return void (again = true);
  asking = true;
  try {
    const copy = await api.offline(AbortSignal.timeout(30_000));
    if (copy.me.outboxTag === session.me?.outboxTag) saveCopy(copy); // not signed out meanwhile
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) forgetCopy();
  } finally {
    asking = false;
  }
  if (again) {
    again = false;
    void refreshCopy();
  }
}
