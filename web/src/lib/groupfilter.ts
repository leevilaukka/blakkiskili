// The groups list's search and platform filter (routes/groups). Kept apart from the page so
// test/groupfilter.test.ts can check it.

import type { GroupKind, GroupSummary } from "#shared/api.ts";

/** Fewer groups than this are found at a glance: no search or filters. */
export const FILTER_FROM = 6;

const KINDS: readonly GroupKind[] = ["telegram", "discord", "web"];

export const isKind = (v: string | null): v is GroupKind => KINDS.includes(v as GroupKind);

/** Without case or accents, so "mokki" finds "Mökki". */
const plain = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** The groups of `kind` (null: any) whose name has every word of the query, in the list's order. */
export function filterGroups<G extends Pick<GroupSummary, "name" | "kind">>(groups: readonly G[], query: string, kind: GroupKind | null): G[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return groups.filter((g) => {
    if (kind && g.kind !== kind) return false;
    const name = plain(g.name);
    return words.every((w) => name.includes(w));
  });
}

/** The kinds there are, with how many of each; nothing when there is only one to choose. */
export function kindCounts(groups: readonly Pick<GroupSummary, "kind">[]): { kind: GroupKind; count: number }[] {
  const counts = KINDS.map((kind) => ({ kind, count: groups.filter((g) => g.kind === kind).length })).filter((k) => k.count > 0);
  return counts.length > 1 ? counts : [];
}
