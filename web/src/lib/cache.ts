/**
 * The last answer each page got, so that going back to a tab draws it at once and the fresh answer
 * replaces it in place (counting, gliding and sliding as any update does) instead of the page
 * flashing "Ladataan…" first. Only in this tab's memory: nothing is written anywhere, and the
 * layout forgets it all when the account changes (signed out, deleted, a local account moved
 * online), so one account's data is never drawn for another.
 */
const answers = new Map<string, unknown>();

/** What `key` was last answered, if anything since the account was signed in. */
export function cached<T>(key: string): T | undefined {
  return answers.get(key) as T | undefined;
}

/** Keeps `value` as the answer to `key` and hands it back, so it can sit in an assignment. */
export function keep<T>(key: string, value: T): T {
  answers.set(key, value);
  return value;
}

/** Drops the answer to `key` (a group left or deleted). */
export function forget(key: string) {
  answers.delete(key);
}

let epoch = 0;

/** Changes whenever everything is forgotten: an answer asked for before must not be kept after. */
export const cacheEpoch = () => epoch;

export function forgetAll() {
  answers.clear();
  epoch++;
}
