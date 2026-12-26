// Which groups the tab bar's hold menu offers (#lib/groups/recentgroups.ts): kept apart from the browser's
// APIs so test/recentgroups.test.ts can check it.

export const MENU_GROUPS = 5;
/** Remembered for the list's "last opened" order; the menu shows only the first of them. */
export const KEPT_GROUPS = 50;

/** What was stored, or nothing if it isn't a list of ids. */
export function parseRecent(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, KEPT_GROUPS) : [];
}

/** `id` opened now: first, once. */
export const withOpened = (recent: readonly string[], id: string): string[] => [id, ...recent.filter((r) => r !== id)].slice(0, KEPT_GROUPS);

/** The latest opened first, then the list's own order; an id no longer in the list is skipped. */
export function menuGroups<G extends { id: string }>(groups: readonly G[], recent: readonly string[]): G[] {
  const opened = recent.flatMap((id) => groups.find((g) => g.id === id) ?? []);
  return [...opened, ...groups.filter((g) => !recent.includes(g.id))].slice(0, MENU_GROUPS);
}
