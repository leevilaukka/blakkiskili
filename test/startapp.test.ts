import { describe, expect, test } from "bun:test";
import { miniAppLink, startParam, startPath } from "../shared/startapp.ts";

describe("Mini App start parameters", () => {
  const group = "ab".repeat(32);
  const jam = "Zx9_-aBcDeFgHiJkLmNoPq";

  test("pages round-trip within Telegram's alphabet and length", () => {
    for (const path of ["/", "/log", "/logbook", "/groups", "/settings", "/settings#tietosi", "/year", `/groups/${group}`, `/groups/${group}/year`, `/liity/${jam}`]) {
      const param = startParam(path)!;
      expect(param).toMatch(/^[A-Za-z0-9_-]{1,512}$/);
      expect(startPath(param)).toBe(path);
    }
    expect(miniAppLink("kili_bot", `/groups/${group}`)).toBe(`https://t.me/kili_bot?startapp=g_${group}`);
  });

  test("anything else opens nothing", () => {
    for (const path of ["/admin", "/screen", "/groups/XYZ", `/groups/${group}/x`, "/liity/short", "//evil.example", "/log?x=1"]) expect(startParam(path)).toBeNull();
    for (const param of ["admin", "g_XYZ", "g_", "y_XYZ", "j_../../x", "toString", "__proto__", "constructor", ""]) expect(startPath(param)).toBeNull();
    expect(miniAppLink("", "/log")).toBeNull();
  });
});
