// The website's texts (web/src/lib/i18n/): English and Swedish have the same keys as Finnish and placeholders.

import { describe, expect, test } from "bun:test";
import { MAX_WEB_GROUP_MEMBERS } from "../src/services/groups.ts";
import { AREAS } from "../web/src/lib/i18n/index.ts";

type Leaf = { path: string; value: unknown };

function leaves(value: unknown, path = ""): Leaf[] {
  if (value && typeof value === "object" && !Array.isArray(value))
    return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [{ path, value }];
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

// Words English keeps as they are (names, Finnish words people meet in Finland, the screens' "Nimetön n").
const FINNISH_OK = /Bläkkiskili|Bläkkisvuohi|Päihdelinkki|Bäää|Kuoletettu|Jälkikellotus|lonkero|Lonkero|Nimetön|Jäger/g;

describe("website texts", () => {
  for (const [area, texts] of Object.entries(AREAS))
    for (const lang of ["en", "sv"] as const) {
      const { fi } = texts;
      const en = texts[lang];
      test(`${area}: ${lang === "en" ? "English" : "Swedish"} matches Finnish`, () => {
      const f = leaves(fi);
      const e = new Map(leaves(en).map((l) => [l.path, l.value]));
      expect([...e.keys()].sort()).toEqual(f.map((l) => l.path).sort());
      for (const { path, value } of f) {
        const other = e.get(path);
        expect(typeof other, path).toBe(typeof value);
        if (typeof value === "string") {
          expect(placeholders(other as string), path).toEqual(placeholders(value));
          // Swedish has ä and ö of its own, so only English is checked for Finnish letters.
          if (lang === "en") expect((other as string).replace(FINNISH_OK, ""), `${path} is in Finnish`).not.toMatch(/[äöÄÖ]/);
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

test("the groups help names the real size of a web group", () => {
  for (const lang of ["fi", "en", "sv"] as const)
    expect(AREAS.groups[lang].how.rows.at(-1)!.web, lang).toContain(String(MAX_WEB_GROUP_MEMBERS));
});
