import { expect, test } from "bun:test";
import { filterGroups, isKind, kindCounts } from "../web/src/lib/groups/groupfilter.ts";

const groups = [
  { name: "Mökkiviikonloppu 2026", kind: "web" as const },
  { name: "Kiltahuone", kind: "telegram" as const },
  { name: "Mökin saunavuorot", kind: "telegram" as const },
];
const names = (query: string, kind: Parameters<typeof filterGroups>[2] = null) => filterGroups(groups, query, kind).map((g) => g.name);

test("the search ignores case and accents, and wants every word in any order", () => {
  expect(names("")).toHaveLength(3);
  expect(names("  MOKKI ")).toEqual(["Mökkiviikonloppu 2026"]);
  expect(names("mö")).toEqual(["Mökkiviikonloppu 2026", "Mökin saunavuorot"]);
  expect(names("sauna mök")).toEqual(["Mökin saunavuorot"]);
  expect(names("sauna kilta")).toEqual([]);
});

test("the kind narrows the search", () => {
  expect(names("", "telegram")).toEqual(["Kiltahuone", "Mökin saunavuorot"]);
  expect(names("mök", "web")).toEqual(["Mökkiviikonloppu 2026"]);
  expect(names("", "discord")).toEqual([]);
});

test("only the kinds there are can be chosen, and only if there are several", () => {
  expect(kindCounts(groups)).toEqual([{ kind: "telegram", count: 2 }, { kind: "web", count: 1 }]);
  expect(kindCounts(groups.slice(1))).toEqual([]);
  expect(kindCounts([])).toEqual([]);
  expect(isKind("web")).toBe(true);
  expect(isKind("irc")).toBe(false);
  expect(isKind(null)).toBe(false);
});
