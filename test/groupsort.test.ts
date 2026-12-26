import { expect, test } from "bun:test";
import { defaultSort, type GroupSort, landing, moved, sortGroups } from "../web/src/lib/groups/groupsort.ts";

// as the server lists them: newest joined first
const groups = [
  { id: "a", name: "Öljy", memberCount: 3, position: null as number | null },
  { id: "b", name: "Aamu 10", memberCount: 9, position: 1 },
  { id: "c", name: "aamu 9", memberCount: 3, position: 0 },
];
const ids = (sort: GroupSort, recent: string[] = []) => sortGroups(groups, sort, recent, "fi-FI").map((g) => g.id).join("");

test("each order, equals staying newest first", () => {
  expect(ids("joined")).toBe("abc");
  expect(ids("name")).toBe("cba"); // case ignored, 9 before 10, Ö last
  expect(ids("members")).toBe("bac");
  expect(ids("recent", ["c", "gone"])).toBe("cab");
  expect(ids("own")).toBe("acb"); // one joined since has no place yet and comes first
  expect(groups.map((g) => g.id).join("")).toBe("abc"); // the list given is left as it was
});

test("one's own order is the default once there is one", () => {
  expect(defaultSort(groups)).toBe("own");
  expect(defaultSort([groups[0]!])).toBe("joined");
  expect(defaultSort([])).toBe("joined");
});

test("a dragged row lands past the rows whose middle it has passed", () => {
  const middles = [30, 100, 170, 240];
  expect(landing(middles, 1, 100)).toBe(1);
  expect(landing(middles, 1, 175)).toBe(2);
  expect(landing(middles, 1, 999)).toBe(3);
  expect(landing(middles, 1, -50)).toBe(0);
  expect(moved(["a", "b", "c", "d"], 1, 3)).toEqual(["a", "c", "d", "b"]);
  expect(moved(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
});
