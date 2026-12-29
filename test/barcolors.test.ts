// The colours given to Telegram's header and bars (web/src/lib/app/miniapp.ts) must be #rrggbb.

import { expect, test } from "bun:test";
import { longHex } from "../web/src/lib/ui/accents.ts";

test("a colour the build shortened is written out in full", () => {
  expect(longHex("#fff")).toBe("#ffffff");
  expect(longHex(" #000")).toBe("#000000");
  expect(longHex("#1aF")).toBe("#11aaFF");
  for (const other of ["#52000a", "Canvas", ""]) expect(longHex(other)).toBe(other);
});
