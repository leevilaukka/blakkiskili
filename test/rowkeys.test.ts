import { expect, test } from "bun:test";
import { rowKeys } from "../web/src/lib/screen/rowkeys.ts";

test("people with the same name get keys of their own on a screen's board", () => {
  const keys = rowKeys(["Matti", "Aino", "Matti", "Matti", "Matti 2"]);
  expect(new Set(keys).size).toBe(5);
  expect(keys[0]).toBe("Matti");
  expect(keys[1]).toBe("Aino");
});
