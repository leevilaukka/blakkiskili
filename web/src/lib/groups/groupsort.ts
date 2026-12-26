// The orders the groups list can be in (routes/groups, and the tab bar's menu after the latest
// opened). Pure, so test/groupsort.test.ts can check it; the choice is kept by #lib/groups/recentgroups.ts.

import type { GroupSummary } from "#shared/api.ts";

export const GROUP_SORTS = ["joined", "recent", "name", "members", "own"] as const;
export type GroupSort = (typeof GROUP_SORTS)[number];

export const isGroupSort = (v: unknown): v is GroupSort => (GROUP_SORTS as readonly unknown[]).includes(v);

type Sortable = Pick<GroupSummary, "id" | "name" | "memberCount" | "position">;

/** Without a choice in this browser: one's own order once there is one (on any device), else the newest joined first. */
export const defaultSort = (groups: readonly Sortable[]): GroupSort => (groups.some((g) => g.position != null) ? "own" : "joined");

/** `groups` as the server lists them, newest joined first, which is also the order among equals. */
export function sortGroups<G extends Sortable>(groups: readonly G[], sort: GroupSort, recent: readonly string[], locale: string): G[] {
  const list = [...groups];
  if (sort === "own") return list.sort((a, b) => (a.position ?? -1) - (b.position ?? -1)); // one without a place first: joined since
  if (sort === "name") return list.sort((a, b) => a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: "base" }));
  if (sort === "members") return list.sort((a, b) => b.memberCount - a.memberCount);
  if (sort === "recent") {
    const place = (g: G) => (recent.includes(g.id) ? recent.indexOf(g.id) : recent.length);
    return list.sort((a, b) => place(a) - place(b));
  }
  return list;
}

/** `ids` with the one at `from` moved to `to`. */
export function moved(ids: readonly string[], from: number, to: number): string[] {
  const out = [...ids];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** Where a row dragged from `from` lands: past every other row whose middle its own middle has passed. */
export function landing(middles: readonly number[], from: number, middle: number): number {
  return middles.filter((m, i) => i !== from && m < middle).length;
}
