// The header's estimate kept up to date, without the browser (test/headerestimate.test.ts); the
// store is headerestimate.svelte.ts.

/** Asked again this often on pages with no live estimate of their own. */
export const REFRESH_MS = 30_000;
/** A page change asks at once if the number is older than this. */
export const FRESH_MS = 10_000;
/** Without an answer for this long the number goes: none is better than an old one. */
export const STALE_MS = 5 * 60_000;

/** Whether the header has the number: never at 0,00, on the year reviews, or while the home page shows its own. */
export function inHeader(permille: number | null, path: string, homeScrolledAway: boolean): boolean {
  if (permille === null || permille < 0.005 || /(^|\/)year\/?$/.test(path)) return false;
  return path !== "/" || homeScrolledAway;
}

export interface FeedEnv {
  /** `keep` runs only if the answer still counts. */
  ask: () => Promise<{ permille: number; keep?: () => void }>;
  set: (permille: number | null) => void;
  now: () => number;
}

export function estimateFeed({ ask, set, now }: FeedEnv) {
  let at = -Infinity; // when the number shown was answered
  let turn = 0; // an answer counts only if nothing newer was asked or given meanwhile

  /** A number a page got itself (home and a group's page, from their streams). */
  function take(permille: number) {
    turn++;
    at = now();
    set(permille);
  }
  /** Takes the number away if it is too old to show. */
  function expire() {
    if (now() - at > STALE_MS) set(null);
  }
  async function refresh(olderThan = 0) {
    expire();
    if (now() - at < olderThan) return;
    const mine = ++turn;
    try {
      const answer = await ask();
      if (mine !== turn) return;
      take(answer.permille);
      answer.keep?.();
    } catch {
      if (mine === turn) expire(); // offline or refused: the last number stays for a while
    }
  }
  /** Another account, or none: nothing asked before counts. */
  function reset() {
    turn++;
    at = -Infinity;
    set(null);
  }
  return { take, refresh, reset };
}
