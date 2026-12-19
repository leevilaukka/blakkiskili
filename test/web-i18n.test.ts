// The website's texts (web/src/lib/i18n/): both languages have the same keys and placeholders.

import { describe, expect, test } from "bun:test";
import { AREAS } from "../web/src/lib/i18n/index.ts";

type Leaf = { path: string; value: unknown };

function leaves(value: unknown, path = ""): Leaf[] {
  if (value && typeof value === "object" && !Array.isArray(value))
    return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [{ path, value }];
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// Words English keeps as they are (names, Finnish words people meet in Finland, the screens' "Nimetön n").
const FINNISH_OK = /Bläkkiskili|Bläkkisvuohi|Päihdelinkki|Bäää|Kuoletettu|Jälkikellotus|lonkero|Lonkero|Nimetön/g;

describe("website texts", () => {
  for (const [area, { fi, en }] of Object.entries(AREAS)) {
    test(`${area}: English matches Finnish`, () => {
      const f = leaves(fi);
      const e = new Map(leaves(en).map((l) => [l.path, l.value]));
      expect([...e.keys()].sort()).toEqual(f.map((l) => l.path).sort());
      for (const { path, value } of f) {
        const other = e.get(path);
        expect(typeof other, path).toBe(typeof value);
        if (typeof value === "string") {
          expect(placeholders(other as string), path).toEqual(placeholders(value));
          expect((other as string).replace(FINNISH_OK, ""), `${path} is in Finnish`).not.toMatch(/[äöÄÖ]/);
          // Markup only in _html texts (shown with {@html}), the same tags in both.
          const tags = (s: string) => s.match(/<\/?[a-z]+>/g) ?? [];
          if (!path.endsWith("_html")) expect(tags(value), `${path} has markup`).toEqual([]);
          expect(tags(other as string), path).toEqual(tags(value));
        }
        if (Array.isArray(value)) expect((other as unknown[]).length, path).toBe(value.length);
        if (typeof value === "function") {
          expect((other as Function).length, path).toBe(value.length);
          for (const n of [0, 1, 2, 5]) expect(typeof (other as (n: number) => unknown)(n), path).toBe("string");
        }
      }
    });
  }
});
