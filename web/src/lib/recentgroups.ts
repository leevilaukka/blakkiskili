// The groups opened last in this browser, for the tab bar's hold menu (GroupsTab.svelte). Only ids,
// only in localStorage, never sent; the layout forgets them when the account is signed out.

import { parseRecent, withOpened } from "./recentgroups-core.ts";

const KEY = "kili-groups-recent";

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
  } catch {
    // storage off: nothing was kept
  }
}
