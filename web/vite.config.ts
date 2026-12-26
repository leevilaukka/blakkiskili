import adapter from "@sveltejs/adapter-static";
import tailwindcss from "@tailwindcss/vite";
import { sveltekit } from "@sveltejs/kit/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// In development the app runs on :5173 and forwards /api to the bot's web server. Set
// WEB_ORIGIN=http://localhost:5173 in the bot's .env so its same-origin check accepts the browser.
export default defineConfig({
  plugins: [
    tailwindcss(),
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
