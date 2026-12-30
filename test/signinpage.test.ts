// The sign-in page's first paint: what app.html draws before the app has loaded, and what the server
// writes into the page so that it doesn't grow afterwards (src/server/static.ts).

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebApp } from "../src/server/app.ts";
import { serveWebApp } from "../src/server/server.ts";
import { StaticSite, withConfig, withPagePreloads } from "../src/server/static.ts";
import auth from "../web/src/lib/i18n/auth.ts";
import { setup } from "./helpers.ts";

const PAGE = '<html><head><link href="/_app/a.js" rel="modulepreload"></head><body></body></html>';
const configIn = (html: string) => JSON.parse(/<script id="kili-config" type="application\/json">(.*?)<\/script>/.exec(html)![1]!);

describe("the sign-in page's first paint", () => {
  test("app.html's top says what the page itself says, in each language", () => {
    const html = readFileSync("web/src/app.html", "utf8");
    const intro = html.slice(html.indexOf('id="intro"'), html.indexOf("%sveltekit.body%"));
    for (const lang of ["fi", "en", "sv"] as const) expect(intro).toContain(`<p lang="${lang}">${auth[lang].tagline}</p>`);
  });

  test("the config in the page is /api/config's, and can't end its script element", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kili-signin-"));
    writeFileSync(join(dir, "index.html"), PAGE);
    const app = createWebApp({ services: setup().services, botToken: "1:x", botUsername: "b", origin: "https://kili.test" });
    const server = serveWebApp(app, { port: 0, site: new StaticSite(dir, app.meta, undefined, false, undefined, app.config) });
    try {
      const get = (path: string) => fetch(`http://127.0.0.1:${server.port}${path}`);
      const inPage = configIn(await (await get("/login")).text());
      expect(inPage).toEqual(await (await get("/api/config")).json());
      expect(inPage.loginProviders).toContain("telegram");
    } finally {
      app.close();
      await server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
    const odd = { name: "</script><b>$& $'" };
    const html = withConfig(PAGE, odd);
    expect(html).not.toContain("</script><b>");
    expect(configIn(html)).toEqual(odd);
  });

  test("/ and /login preload their pages' code, once each, and other pages don't", async () => {
    const preloads = { home: ["_app/a.js", "_app/both.js", "_app/home.js"], login: ["_app/a.js", "_app/both.js", "_app/login.js"] };
    const links = (html: string) => [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
    const added = (path: string) => links(withPagePreloads(PAGE, path, preloads).replace(/<template.*?<\/template>/g, ""));
    const either = (html: string) => Object.fromEntries([...html.matchAll(/<template id="kili-preloads-(\w+)">(.*?)<\/template>/g)].map((m) => [m[1], links(m[2]!)]));
    expect(added("/")).toEqual(["/_app/both.js"]);
    expect(either(withPagePreloads(PAGE, "/", preloads))).toEqual({ home: ["/_app/home.js"], login: ["/_app/login.js"] }); // app.html's script picks
    expect(either(withPagePreloads(PAGE, "/login", preloads))).toEqual({});
    expect(added("/login")).toEqual(["/_app/both.js", "/_app/login.js"]);
    expect(added("/help")).toEqual([]);
    expect(withPagePreloads(PAGE, "/", {})).toBe(PAGE); // a build without the list

    const dir = mkdtempSync(join(tmpdir(), "kili-signin-"));
    try {
      writeFileSync(join(dir, "index.html"), PAGE);
      mkdirSync(join(dir, "_app"));
      writeFileSync(join(dir, "_app/preloads.json"), JSON.stringify(preloads));
      expect(await (await new StaticSite(dir).serve("/login")).text()).toContain('href="/_app/login.js"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
