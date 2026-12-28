// A build step for the website's texts (src/lib/i18n/). In the source every area hangs off one object,
// AREAS in i18n/index.ts, so any page that reads one text would bring the texts of all of them, in three
// languages: 85 kB of the 230 kB of code a first visit had to load (2026-12-28).
//
// In a build AREAS starts empty instead, and each module that reads `T.group` (or `AREAS.group`)
// imports that area, which puts itself there. An import runs before the module that has it, so the
// texts are there when they are read. Nothing in the source needs to know: `T.area.key` is written
// as ever, and `vite dev`, the tests and the type checker use i18n/index.ts as it is.
//
// It has to see which area is read, so `T` may only be used as `T.area`: anything else stops the build.

import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const I18N = fileURLToPath(new URL("./src/lib/i18n/", import.meta.url));
const INDEX = `${I18N}index.ts`;
const READER = fileURLToPath(new URL("./src/lib/i18n.svelte.ts", import.meta.url));
const VIRTUAL = "virtual:texts/";

interface Node {
  type: string;
  [key: string]: unknown;
}
const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as Node).type === "string";

/** The areas a module (its syntax tree, ESTree) reads through `T` and `AREAS`; throws when it uses one in another way. */
export function areasRead(program: unknown): string[] {
  const names = new Set<string>();
  for (const node of (program as { body: Node[] }).body) {
    if (node.type !== "ImportDeclaration" || !/i18n(\.svelte|\/index)\.ts$/.test((node.source as { value: string }).value)) continue;
    for (const s of node.specifiers as { imported?: { name: string }; local: { name: string } }[]) {
      if (s.imported?.name === "T" || s.imported?.name === "AREAS") names.add(s.local.name);
    }
  }
  const areas = new Set<string>();
  if (!names.size) return [];
  const visit = (node: Node) => {
    if (node.type === "ImportDeclaration") return;
    if (node.type === "Identifier" && names.has(node.name as string)) throw new Error(`${node.name} is used other than as ${node.name}.area`);
    const named = (n: unknown) => isNode(n) && n.type === "Identifier" && names.has(n.name as string);
    if (node.type === "MemberExpression" && !node.computed) {
      if (named(node.object)) areas.add((node.property as { name: string }).name);
      else visit(node.object as Node);
      return; // `x.T` is another T
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "key" && !node.computed && !node.shorthand) continue; // `{ T: 1 }` too
      for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) visit(child);
    }
  };
  visit(program as Node);
  return [...areas].sort();
}

/** After the Svelte plugin in the list: it reads what that compiled. */
export function textsByPage(): Plugin {
  return {
    name: "kili-texts-by-page",
    apply: "build",
    resolveId: (id) => (id.startsWith(VIRTUAL) ? `\0${id}` : undefined),
    load(id) {
      if (id === INDEX) return "export const AREAS = {};";
      if (!id.startsWith(`\0${VIRTUAL}`)) return;
      const area = id.slice(VIRTUAL.length + 1);
      return `import texts from ${JSON.stringify(`${I18N}${area}.ts`)};\nimport { AREAS } from ${JSON.stringify(INDEX)};\nAREAS.${area} = texts;`;
    },
    transform(code, id) {
      const file = id.split("?")[0]!;
      if (id.startsWith("\0") || file === READER || file.startsWith(I18N) || !/\.(svelte|ts)$/.test(file) || !/\b(T|AREAS)\b/.test(code)) return;
      let areas: string[];
      try {
        areas = areasRead(this.parse(code));
      } catch (e) {
        this.error(`${file}: ${(e as Error).message}`);
      }
      if (!areas.length) return;
      // on the first line, so the lines of the source map stay as they are
      return { code: areas.map((a) => `import "${VIRTUAL}${a}";`).join("") + code, map: null };
    },
  };
}
