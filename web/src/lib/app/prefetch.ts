/**
 * The other tabs' first answers, fetched quietly once the front page has drawn: their first tap
 * then draws at once from #lib/cache.ts, as a second visit already does, instead of "Ladataan…".
 * Once per page load, when the browser is idle, never on a data saver, and only what isn't kept.
 */
import { api } from "../api.ts";
import { cacheEpoch, cached, keep } from "../cache.ts";

type DrinksFilter = { from?: number; to?: number; q?: string };

/** The logbook's key for a filter's first page (`/logbook` keeps and reads it). */
export const drinksKey = (f: DrinksFilter) => `drinks:${JSON.stringify(f)}`;

/** The logbook's default view: the last 30 days from local midnight (its `DEFAULT_RANGE`). */
export function logbookDefault(now = new Date()): DrinksFilter {
  return { q: undefined, from: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1 - 30).getTime() };
}

let done = false;

export function prefetchTabs() {
  if (done) return;
  done = true;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  const run = () => {
    // Kept only for the account that asked (the layout forgets everything when it changes), and
    // never over an answer the page itself got meanwhile.
    const epoch = cacheEpoch();
    const ahead = <T>(key: string, ask: () => Promise<T>) => {
      if (cached(key) !== undefined) return;
      ask().then(
        (value) => epoch === cacheEpoch() && cached(key) === undefined && keep(key, value),
        () => {},
      );
    };
    const filter = logbookDefault();
    ahead(drinksKey(filter), () => api.drinks(filter));
    ahead("groups", async () => (await api.groups()).groups);
  };
  if ("requestIdleCallback" in window) requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}
