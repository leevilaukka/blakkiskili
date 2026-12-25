// Loads the website's `.svelte.ts` modules (runes and all) into `bun test`, compiled by the site's
// own Svelte. Needs `web/node_modules` (`cd web && bun install`); `hasSvelte` tells.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { plugin } from "bun";

const ROOT = join(import.meta.dir, "../..");
const SVELTE = join(ROOT, "web/node_modules/svelte");
export const LIB = join(ROOT, "web/src/lib");
export const hasSvelte = existsSync(join(SVELTE, "package.json"));

/** Extra modules, as if in the site's `src/lib`: import them by the name this returns. */
const virtual = new Map<string, string>();
export const defineModule = (name: string, source: string): string => {
  virtual.set(join(LIB, name), source);
  return `virtual:${name}`;
};

let ready: Promise<void> | null = null;

export function useSvelteModules(): Promise<void> {
  return (ready ??= (async () => {
    const { compileModule } = (await import(join(SVELTE, "src/compiler/index.js"))) as {
      compileModule(source: string, options: { filename: string; generate: "client" }): { js: { code: string } };
    };
    const ts = new Bun.Transpiler({ loader: "ts", target: "browser" });
    await plugin({
      name: "svelte-modules",
      setup(b) {
        b.onLoad({ filter: /[\\/]web[\\/]src[\\/]lib[\\/].*\.svelte\.ts$/ }, async ({ path }) => ({
          loader: "js",
          contents: compileModule(ts.transformSync(virtual.get(path) ?? (await Bun.file(path).text())), { filename: path, generate: "client" }).js.code,
        }));
        b.onResolve({ filter: /^#(shared|core|lib)\// }, ({ path }) => ({
          path: path.replace(/^#shared/, join(ROOT, "shared")).replace(/^#core/, join(ROOT, "src/lib")).replace(/^#lib/, LIB),
        }));
        b.onResolve({ filter: /^virtual:/ }, ({ path }) => ({ path: join(LIB, path.slice("virtual:".length)) }));
        // outside a bundler "svelte" is the server's build, where effects never run
        b.onResolve({ filter: /^svelte$/ }, () => ({ path: join(SVELTE, "src/index-client.js") }));
      },
    });
  })());
}
