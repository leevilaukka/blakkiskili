// The groups the website's tab bar offers when Ryhmät is held (web/src/lib/groups/recentgroups.ts).

import { describe, expect, test } from "bun:test";
import { KEPT_GROUPS, MENU_GROUPS, menuGroups, parseRecent, withOpened } from "../web/src/lib/groups/recentgroups-core.ts";

const groups = ["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ id }));
const ids = (recent: string[]) => menuGroups(groups, recent).map((g) => g.id);

describe("the groups menu", () => {
  test("latest opened first, filled from the list", () => {
    expect(ids([])).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(["g", "b"])).toEqual(["g", "b", "a", "c", "d"]);
  });

  test("skips groups that were left or belong to another account", () => {
    expect(ids(["gone", "c"])).toEqual(["c", "a", "b", "d", "e"]);
    expect(menuGroups([], ["a"])).toEqual([]);
  });

  test("a group opened again moves first, and only so many are kept", () => {
    expect(withOpened(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    const many = Array.from({ length: KEPT_GROUPS }, (_, i) => `g${i}`);
    expect(withOpened(many, "f")).toHaveLength(KEPT_GROUPS);
    expect(ids(["g", "f", "e", "d", "c", "b"])).toHaveLength(MENU_GROUPS);
  });

  test("ignores broken storage", () => {
    for (const broken of [null, "a", 5, { a: 1 }]) expect(parseRecent(broken)).toEqual([]);
    expect(parseRecent(["a", 5, null, "b"])).toEqual(["a", "b"]);
  });
});
