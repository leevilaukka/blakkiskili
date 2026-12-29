import { expect, test } from "bun:test";
import { newPicks, parseSince } from "../web/src/lib/screen/remote.ts";

test("a screen follows each pick once", () => {
  const remote = { board: { value: true, at: 10 }, accent: { value: "minttu", at: 20 } };
  expect(newPicks(remote, 0)).toEqual({ look: { board: true, accent: "minttu" }, since: 20 });
  expect(newPicks(remote, 10)).toEqual({ look: { accent: "minttu" }, since: 20 });
  expect(newPicks(remote, 20)).toEqual({ look: {}, since: 20 });
  // off is a pick too, and the same one pressed again is new
  expect(newPicks({ ...remote, board: { value: false, at: 30 } }, 20)).toEqual({ look: { board: false }, since: 30 });
  expect(newPicks({}, 0)).toEqual({ look: {}, since: 0 });
});

test("another link's picks are all new", () => {
  expect(parseSince("abc:20", "abc")).toBe(20);
  for (const raw of [null, "", "abc", "abc:x", "def:20"]) expect(parseSince(raw, "abc")).toBe(0);
});
