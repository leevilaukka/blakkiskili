import adapter from "@sveltejs/adapter-static";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { textsByPage } from "./texts-by-page.ts";

/**
 * _app/preloads.json: which files the code of the pages a new visitor lands on is in. The HTML names only the
 * app's own scripts, and a page's code is asked for once those have run; the server adds these to
 * / and /login (src/server/static.ts, `withPagePreloads`), so that it comes along with them.
 */
function pagePreloads(): Plugin {
  const PAGES = { home: "/src/routes/+page.svelte", login: "/src/routes/login/+page.svelte" };
  return {
    name: "kili-page-preloads",
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).filter((f) => f.type === "chunk");
      const files: Record<string, string[]> = {};
      for (const [page, source] of Object.entries(PAGES)) {
        const found = new Set<string>();
        const add = (name: string) => {
          const chunk = chunks.find((c) => c.fileName === name);
          if (!chunk || found.has(name)) return;
          found.add(name);
          chunk.imports.forEach(add);
        };
        const own = chunks.find((c) => c.isEntry && c.moduleIds.some((id) => id.endsWith(source)));
        if (own) add(own.fileName);
        files[page] = [...found];
      }
      // the browser's build only: the server's and the service worker's have no such entries
      if (files.login?.length) this.emitFile({ type: "asset", fileName: "_app/preloads.json", source: JSON.stringify(files) });
    },
  };
}

// In development the app runs on :5173 and forwards /api to the bot's web server. Set
// WEB_ORIGIN=http://localhost:5173 in the bot's .env so its same-origin check accepts the browser.
export default defineConfig({
  plugins: [
    tailwindcss(),
    pagePreloads(),
    sveltekit({
      // A single-page app: the bot's web server answers every route with index.html (src/server/static.ts).
      adapter: adapter({ pages: "build", assets: "build", fallback: "index.html", strict: false }),
      // Registered by the root layout instead, which skips it inside a Discord Activity (#lib/app/serviceworker.ts).
      serviceWorker: { register: false },
      // A deploy is noticed by asking for _app/version.json now and then (and when the page comes
      // back into view, UpdateBanner.svelte): the page offers Päivitä, and the next link it follows
      // loads the new build. This works without the service worker too (its own update is the other
      // sign, #lib/app/serviceworker.ts).
      version: { pollInterval: 5 * 60_000 },
    }),
    textsByPage(),
  ],
  // The server's code the site shares: shared/ (the API's types, colours) as #shared, and the
  // browser-safe src/lib as #core. Named in tsconfig.json too, for TypeScript and bun test.
  resolve: {
    alias: {
      "#shared": fileURLToPath(new URL("../shared", import.meta.url)),
      "#core": fileURLToPath(new URL("../src/lib", import.meta.url)),
    },
  },
  // Chromecast and TV browsers run old Chromium (the cast receiver page crashed on `??=`): compile down.
  // Source maps are written but not linked from the scripts ("hidden") and never served
  // (src/server/static.ts): only the server reads them, to turn browsers' error reports back into
  // source lines (src/server/sourcemaps.ts).
  build: { target: ["chrome68", "safari12"], sourcemap: "hidden" },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:8081" },
    fs: { allow: [".."] },
  },
});
