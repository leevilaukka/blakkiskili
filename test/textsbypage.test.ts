// The build step that gives each page only the texts it reads (web/texts-by-page.ts).

import { expect, test } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { AREAS } from "../web/src/lib/i18n/index.ts";
import { areasRead } from "../web/texts-by-page.ts";
import { hasSvelte } from "./support/sveltemodules.ts";

// Needs web/node_modules for a parser (`cd web && bun install`); skipped without, and CI installs it first.
const ACORN = "../web/node_modules/acorn/dist/acorn.mjs";
const { parse } = hasSvelte ? await import(ACORN) : { parse: null };
const read = (code: string) => areasRead(parse(code, { ecmaVersion: "latest", sourceType: "module" }));
const T = 'import { T, fill } from "#lib/i18n.svelte.ts";';

test.if(hasSvelte)("finds the areas a module reads", () => {
  expect(read(`${T} fill(T.home.title, { a: T.auth.x[T.errors.y] }); const f = () => T.home.z;`)).toEqual(["auth", "errors", "home"]);
  expect(read('import { T as Q } from "../i18n.svelte.ts"; Q.year.a; other.T.group; T.party;')).toEqual(["year"]);
  expect(read('import { AREAS } from "#lib/i18n/index.ts"; AREAS.group[locale];')).toEqual(["group"]);
  expect(read("T.home.title; const T = 1;")).toEqual([]); // not the texts' T
});

test.if(hasSvelte)("stops at a use it can't follow", () => {
  for (const use of ["T[area].title", "const { home } = T", "show(T)", "const o = { T }", "({ ...T })"]) expect(() => read(`${T} ${use};`)).toThrow("T is used other than as T.area");
});

test("the website's own files name only areas that exist", async () => {
  const known = new Set(Object.keys(AREAS));
  const unknown: string[] = [];
  for await (const file of new Glob("web/src/**/*.{svelte,ts}").scan(".")) {
    const source = readFileSync(file, "utf8");
    if (/import \{[^}]*\bT\b[^}]*\} from "[^"]*i18n\.svelte\.ts"/.test(source)) for (const m of source.matchAll(/(?<![\w.$])T\.(\w+)/g)) if (!known.has(m[1]!)) unknown.push(`${file}: T.${m[1]}`);
  }
  expect(unknown).toEqual([]);
});
