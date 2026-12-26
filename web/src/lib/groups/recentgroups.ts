// The groups opened last in this browser, for the tab bar's hold menu (GroupsTab.svelte) and the
// list's order, and which order the list was put in here (#lib/groups/groupsort.ts). Only ids and a word,
// only in localStorage, never sent; the layout forgets them when the account is signed out.

import { isGroupSort, type GroupSort } from "./groupsort.ts";
import { parseRecent, withOpened } from "./recentgroups-core.ts";

const KEY = "kili-groups-recent";
const SORT_KEY = "kili-groups-sort";

export function recentGroups(): string[] {
  try {
    return parseRecent(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return [];
  }
}

export function noteGroup(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(withOpened(recentGroups(), id)));
  } catch {
    // storage full or off: the menu keeps the list's order
  }
}

export function forgetRecentGroups(): void {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(SORT_KEY);
  } catch {
    // storage off: nothing was kept
  }
}

/** The order chosen here, null when none was. */
export function groupSort(): GroupSort | null {
  try {
    const kept = localStorage.getItem(SORT_KEY);
    return isGroupSort(kept) ? kept : null;
  } catch {
    return null;
  }
}

export function keepGroupSort(sort: GroupSort): void {
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch {
    // storage full or off: the order lasts until the page is left
  }
}
