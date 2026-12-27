import { expect, test } from "bun:test";
import { PEOPLE_SHOWN, shortlist } from "../web/src/lib/ui/shortlist.ts";

const people = (n: number) => Array.from({ length: n }, (_, i) => i);

test("a list a little over the limit is shown whole", () => {
  for (const n of [0, 1, PEOPLE_SHOWN, PEOPLE_SHOWN + 2]) expect(shortlist(people(n), () => false)).toEqual(people(n));
  expect(shortlist(people(PEOPLE_SHOWN + 3), () => false)).toEqual(people(PEOPLE_SHOWN));
});

test("one's own row stays, in its place and once", () => {
  expect(shortlist(people(1000), (i) => i === 700, 3)).toEqual([0, 1, 2, 700]);
  expect(shortlist(people(1000), (i) => i === 1, 3)).toEqual([0, 1, 2]);
});
