// Link previews: each page's Open Graph tags written into index.html, and the cards drawn on the
// fly. Only pikakutsu links and the public texts get their own; private pages keep the site's.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { HOUR_MS } from "../src/lib/units.ts";
import { createWebApp } from "../src/server/app.ts";
import { wrap } from "../src/server/ogimage.ts";
import { serveWebApp } from "../src/server/server.ts";
import { contentSecurityPolicy, inlineScriptHashes, StaticSite, withMeta } from "../src/server/static.ts";
import { setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const SHELL = `<!doctype html><html><head>
    <meta property="og:title" content="Bläkkiskili" />
    <meta property="og:description" content="x" />
    <meta property="og:url" content="https://blakkiskili.party/" />
    <meta property="og:image" content="https://blakkiskili.party/api/og/site" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="description" content="x" />
  </head><body><script>window.x=1</script></body></html>`;

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) f();
});

function world({ indexable = true } = {}) {
  const w = setup();
  const user = (id: number, name: string) => w.services.accounts.register(tg(id), { name, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = user(1, "alice");
  const bob = user(2, "bob");
  const group = w.services.groups.createWeb(alice.id, 'Sauna "ilta" <3');
  if (group === "limit") throw new Error("limit");
  w.services.groups.redeemInvite(w.services.groups.createInvite(group.id, alice.id).code, bob.id);
  const jam = w.services.groups.startJam(group.id, bob.id, 8 * HOUR_MS);
  if (jam === "limit") throw new Error("limit");

  const dir = mkdtempSync(join(tmpdir(), "kili-og-"));
  writeFileSync(join(dir, "index.html"), SHELL);
  const app = createWebApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN, indexable });
  const server = serveWebApp(app, { port: 0, site: new StaticSite(dir, app.meta) });
  cleanup.push(() => {
    app.close();
    void server.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });
  const get = (path: string, ip = "1.2.3.4", headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${server.port}${path}`, { headers: { "cf-connecting-ip": ip, ...headers } });
  const tags = async (path: string) => {
    const html = await (await get(path)).text();
    return Object.fromEntries([...html.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  };
  return { ...w, alice, bob, group, jam, get, tags };
}

const isPng = (b: ArrayBuffer) => Buffer.from(b).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

describe("link previews", () => {
  test("an invite without an end says so, and a far end has its date", async () => {
    const w = world();
    const description = async (durationMs: number | null, lang = "") => {
      const jam = w.services.groups.startJam(w.group.id, w.bob.id, durationMs, "Kartta A3");
      if (jam === "limit") throw new Error("limit");
      const t = await w.tags(`/liity/${jam.code}${lang}`);
      expect(JSON.stringify(t)).not.toContain("Kartta"); // its name is for those who may invite
      expect((await w.get(`/api/og/liity/${jam.code}`)).status).toBe(200);
      return t["og:description"];
    };
    expect(await description(null)).toContain("voimassa toistaiseksi");
    expect(await description(null, "?lang=en")).toContain("no end date");
    expect(await description(30 * 24 * HOUR_MS)).toMatch(/voimassa [a-z]{2} \d+\.\d+\. .*asti/);
  });

  test("a pikakutsu link previews the group, escaped", async () => {
    const w = world();
    const t = await w.tags(`/liity/${w.jam.code}`);
    expect(t["og:title"]).toBe("bob kutsuu sinut ryhmään Sauna &quot;ilta&quot; &lt;3");
    expect(t["og:description"]).toContain("2 jäsentä");
    expect(t["og:image"]).toBe(`${ORIGIN}/api/og/liity/${w.jam.code}`);
    expect(t["og:url"]).toBe(`${ORIGIN}/liity/${w.jam.code}`);
    expect(t["twitter:card"]).toBe("summary_large_image");
    // The build's generic tags are gone, not doubled.
    const html = await (await w.get(`/liity/${w.jam.code}`)).text();
    expect(html.match(/og:title/g)).toHaveLength(1);
    expect(html).not.toContain("blakkiskili.party/");

    const png = await w.get(`/api/og/liity/${w.jam.code}`);
    expect(png.headers.get("content-type")).toBe("image/png");
    expect(isPng(await png.arrayBuffer())).toBe(true);
  });

  test("Discord gets the pikakutsu as a component embed: the card's text and picture and a link to the page", async () => {
    const w = world();
    const html = await (await w.get(`/liity/${w.jam.code}`)).text();
    const m = /<script id="discord:component-embed" type="application\/json">(.*?)<\/script>/.exec(html);
    expect(m).not.toBeNull();
    expect(m![1]).not.toContain("<"); // the name's "<3" can't end the element early
    expect(new TextEncoder().encode(m![1]).length).toBeLessThanOrEqual(3000);
    const { component } = JSON.parse(m![1]!);
    expect(component.type).toBe(17);
    expect(component.components[0].content).toContain("Sauna \"ilta\" <3");
    expect(component.components[1].items[0].media.url).toBe(`${ORIGIN}/api/og/liity/${w.jam.code}`);
    expect(component.components[2].components[0]).toEqual({ type: 2, style: 5, label: "Liity ryhmään", url: `${ORIGIN}/liity/${w.jam.code}` });
    // Nothing of an ended pikakutsu, and no embed for other pages.
    w.services.groups.endJam(w.group.id, w.jam.ref);
    expect(await (await w.get(`/liity/${w.jam.code}`)).text()).not.toContain("discord:component-embed");
    expect(await (await w.get("/help")).text()).not.toContain("discord:component-embed");
  });

  test("the script hash in the CSP still matches: meta tags don't touch scripts", async () => {
    const w = world();
    const res = await w.get(`/liity/${w.jam.code}`);
    expect(res.headers.get("content-security-policy")).toBe(contentSecurityPolicy(inlineScriptHashes(SHELL)));
  });

  test("a starter who is anonymous on screens isn't named; an ended or unknown pikakutsu shows nothing of the group", async () => {
    const w = world();
    w.services.groups.setScreen(w.bob.id, w.group.id, "anonymous");
    expect((await w.tags(`/liity/${w.jam.code}`))["og:title"]).toStartWith("Ryhmän jäsen kutsuu");
    w.services.groups.endJam(w.group.id, w.jam.ref);
    const t = await w.tags(`/liity/${w.jam.code}`);
    expect(t["og:title"]).toBe("Pikakutsu · Bläkkiskili");
    expect(JSON.stringify(t)).not.toContain("Sauna");
    expect(t["og:image"]).toBe(`${ORIGIN}/api/og/site`);
    expect(isPng(await (await w.get(`/api/og/liity/${w.jam.code}`)).arrayBuffer())).toBe(true); // the site's card
    expect((await w.get("/api/og/liity/x")).status).toBe(404);
  });

  test("public texts get their titles; private pages the site's card", async () => {
    const w = world();
    expect((await w.tags("/terms"))["og:title"]).toBe("Käyttöehdot · Bläkkiskili");
    expect((await w.tags("/privacy"))["og:title"]).toBe("Tietosuoja · Bläkkiskili");
    expect((await w.tags("/"))["og:title"]).toBe("Bläkkiskili – promillearvio ja juomapäiväkirja");
    for (const path of [`/groups/${w.group.id}`, "/screen", "/logbook"]) {
      const t = await w.tags(path);
      expect({ path, title: t["og:title"], image: t["og:image"] }).toEqual({ path, title: "Bläkkiskili", image: `${ORIGIN}/api/og/site` });
    }
    expect(isPng(await (await w.get("/api/og/site")).arrayBuffer())).toBe(true);
  });

  test("search engines: only the public pages are indexed, with a canonical link; private ones say noindex", async () => {
    const w = world();
    for (const path of ["/", "/login", "/help", "/terms", "/privacy", "/changelog"]) {
      const html = await (await w.get(path)).text();
      expect({ path, robots: (await w.tags(path))["robots"] }).toEqual({ path, robots: "index, follow, max-image-preview:large" });
      expect(html).toContain(`<link rel="canonical" href="${ORIGIN}${path}" />`);
      expect(html.match(/name="robots"/g)).toHaveLength(1);
    }
    for (const path of [`/groups/${w.group.id}`, "/screen", "/logbook", `/liity/${w.jam.code}`, "/settings", "/help/", "/login/x"]) {
      const html = await (await w.get(path)).text();
      expect({ path, robots: (await w.tags(path))["robots"] }).toEqual({ path, robots: "noindex" });
      expect(html).not.toContain("canonical");
    }
    expect((await w.tags("/privacy"))["description"]).toContain("tallentaa");
  });

  test("the front page names the site for search results (JSON-LD), and the script hashes don't change", async () => {
    const w = world();
    const res = await w.get("/login");
    const html = await res.text();
    const m = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html);
    expect(JSON.parse(m![1]!)).toMatchObject({ "@type": "WebSite", name: "Bläkkiskili", url: `${ORIGIN}/` });
    expect(res.headers.get("content-security-policy")).toBe(contentSecurityPolicy(inlineScriptHashes(SHELL)));
    expect(await (await w.get("/help")).text()).not.toContain("ld+json");
  });

  test("robots.txt and the sitemap list the public pages; the API is noindex, the cards aren't", async () => {
    const w = world();
    const robots = await w.get("/robots.txt");
    expect(robots.headers.get("content-type")).toStartWith("text/plain");
    expect(await robots.text()).toBe(`User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
    const sitemap = await w.get("/sitemap.xml");
    expect(sitemap.headers.get("content-type")).toStartWith("application/xml");
    const xml = await sitemap.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(["/login", "/help", "/terms", "/privacy", "/changelog"].flatMap((p) => [`${p}?lang=fi`, `${p}?lang=en`, `${p}?lang=sv`, p]).map((p) => `${ORIGIN}${p}`));
    expect(xml).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/help"/>`);
    expect((await w.get("/api/me")).headers.get("x-robots-tag")).toBe("noindex");
    expect((await w.get("/api/nothing")).headers.get("x-robots-tag")).toBeNull(); // the fallback isn't wrapped; it is a 404 anyway
    expect((await w.get("/api/og/site")).headers.get("x-robots-tag")).toBeNull();
  });

  test("the API's answers carry the goat, errors and unknown addresses too; pages don't; coffee is a teapot", async () => {
    const w = world();
    for (const path of ["/api/config", "/api/me", "/api/nothing", "/api/og/site"]) expect((await w.get(path)).headers.get("x-goat")).toBe("baa");
    for (const path of ["/", "/robots.txt"]) expect((await w.get(path)).headers.get("x-goat")).toBeNull();
    const coffee = await w.get("/api/coffee");
    expect(coffee.status).toBe(418);
    expect(await coffee.json()).toEqual({ error: "teapot", message: "Bäää. Kili ei keitä kahvia." });
    const brewed = await w.get("/api/coffee", undefined, { "x-http-method-override": "BREW" });
    expect(brewed.status).toBe(418);
    expect(((await brewed.json()) as { message: string }).message).toStartWith("Luit RFC:n.");
    expect((await w.get("/api/tea")).status).toBe(200);
  });

  test("?lang= gives a page's tags, its card and <html lang> in that language; the public pages name each other as alternates", async () => {
    const w = world();
    const en = await (await w.get("/privacy?lang=en")).text();
    const t = await w.tags("/privacy?lang=en");
    expect(t["og:title"]).toBe("Privacy · Bläkkiskili");
    expect(t["og:locale"]).toBe("en_GB");
    expect(en).toContain('<meta property="og:locale:alternate" content="fi_FI" />');
    expect(en).toContain('<meta property="og:locale:alternate" content="sv_SE" />');
    expect(t["og:url"]).toBe(`${ORIGIN}/privacy?lang=en`);
    expect(t["og:image"]).toBe(`${ORIGIN}/api/og/site?lang=en`);
    expect(en).toContain(`<link rel="canonical" href="${ORIGIN}/privacy?lang=en" />`);
    expect(en.match(/og:locale"/g)).toHaveLength(1);
    for (const [l, href] of [["fi", "/privacy?lang=fi"], ["en", "/privacy?lang=en"], ["sv", "/privacy?lang=sv"], ["x-default", "/privacy"]]) {
      expect(en).toContain(`<link rel="alternate" hreflang="${l}" href="${ORIGIN}${href}" />`);
    }
    const sv = await w.tags("/privacy?lang=sv");
    expect(sv["og:title"]).toBe("Integritet · Bläkkiskili");
    expect(sv["og:locale"]).toBe("sv_SE");
    // Without ?lang= (or with anything else): Finnish, the address itself canonical.
    for (const q of ["", "?lang=de"]) {
      const fi = await w.tags(`/privacy${q}`);
      expect(fi["og:title"]).toBe("Tietosuoja · Bläkkiskili");
      expect(fi["og:image"]).toBe(`${ORIGIN}/api/og/site`);
    }
    expect(await (await w.get("/privacy?lang=de")).text()).toContain(`<link rel="canonical" href="${ORIGIN}/privacy" />`);

    // A pikakutsu in English: its words, its card and the Discord embed's button; private pages get no alternates.
    const jam = await w.tags(`/liity/${w.jam.code}?lang=en`);
    expect(jam["og:title"]).toBe("bob invites you to join Sauna &quot;ilta&quot; &lt;3");
    expect(jam["og:description"]).toContain("2 members");
    expect(jam["og:image"]).toBe(`${ORIGIN}/api/og/liity/${w.jam.code}?lang=en`);
    const jamHtml = await (await w.get(`/liity/${w.jam.code}?lang=en`)).text();
    expect(jamHtml).toContain('"label":"Join the group"');
    expect(jamHtml).not.toContain("hreflang");
    w.services.groups.setScreen(w.bob.id, w.group.id, "anonymous");
    expect((await w.tags(`/liity/${w.jam.code}?lang=en`))["og:title"]).toStartWith("A group member invites");
  });

  test("cards in each language: English and Finnish are drawn apart", async () => {
    const w = world();
    const png = async (path: string) => Buffer.from(await (await w.get(path)).arrayBuffer());
    const [fi, en, de] = await Promise.all([png("/api/og/site"), png("/api/og/site?lang=en"), png("/api/og/site?lang=de")]);
    expect(isPng(en.buffer as ArrayBuffer)).toBe(true);
    expect(en.equals(fi)).toBe(false);
    expect(de.equals(fi)).toBe(true);
    const [jfi, jen] = await Promise.all([png(`/api/og/liity/${w.jam.code}`), png(`/api/og/liity/${w.jam.code}?lang=en`)]);
    expect(jen.equals(jfi)).toBe(false);
  });

  test("a server that isn't production (WEB_APP_LABEL) stays out of search", async () => {
    const w = world({ indexable: false });
    expect(await (await w.get("/robots.txt")).text()).toBe("User-agent: *\nDisallow: /\n");
    expect((await w.get("/sitemap.xml")).status).toBe(404);
    for (const path of ["/", "/login", "/help"]) expect((await w.tags(path))["robots"]).toBe("noindex");
    expect(await (await w.get("/login")).text()).not.toContain("canonical");
  });

  test("cards are rate limited per address", async () => {
    const w = world();
    let last = 0;
    for (let i = 0; i < 601; i++) last = (await w.get("/api/og/site", "7.7.7.7")).status;
    expect(last).toBe(429);
  });
});

describe("helpers", () => {
  test("wrap", () => {
    expect(wrap("Teekkarien vappupiknik ja saunailta", 18, 2)).toEqual(["Teekkarien", "vappupiknik ja…"]);
    expect(wrap("Lyhyt", 18, 2)).toEqual(["Lyhyt"]);
    expect(wrap("Ylipitkäsanaeitaivuriville", 10, 1)).toEqual(["Ylipitkäs…"]);
  });

  test("an invite's page never reads the whole group", async () => {
    const w = world();
    let read = 0;
    const members = w.services.groups.members.bind(w.services.groups);
    w.services.groups.members = (...args) => ((read += 1), members(...args));
    expect((await w.tags(`/liity/${w.jam.code}`))["og:title"]).toContain("bob");
    expect((await w.get(`/api/og/liity/${w.jam.code}`)).status).toBe(200);
    expect(read).toBe(0);
  });

  test("invite pages asked for without end get the site's preview, per address, and still open", async () => {
    const w = world();
    const path = `/liity/${w.jam.code}`;
    const title = async (ip: string) => {
      const res = await w.get(path, ip);
      expect(res.status).toBe(200);
      return /<title>([^<]*)/.exec(await res.text())![1];
    };
    const own = await title("9.9.9.9");
    expect(own).toContain("bob");
    for (let i = 1; i < 600; i++) await (await w.get(path, "9.9.9.9")).arrayBuffer();
    expect(await title("9.9.9.9")).toBe("Bläkkiskili");
    expect(await title("8.8.8.8")).toBe(own);
    expect((await w.get("/help", "9.9.9.9")).status).toBe(200);
    w.clock.now += 60_000;
    expect(await title("9.9.9.9")).toBe(own);
  });

  test("a name with a replacement's $ patterns is shown as typed and adds nothing to the page", () => {
    const meta = { description: "d", url: "u", image: "i", imageWidth: 1, imageHeight: 2, imageAlt: "x", index: false };
    const parts = (html: string) => [/<script/g, /<\/head>/g, /<body>/g].map((tag) => html.match(tag)?.length);
    const plain = parts(withMeta(SHELL, { ...meta, title: "Sauna" }));
    for (const title of ["A$'B", "A$`B", "A$&B", "A$$B", "A$1B"]) {
      const html = withMeta(SHELL, { ...meta, title });
      expect(parts(html)).toEqual(plain);
      expect(html).toContain(`<title>${title.replace("&", "&amp;")}</title>`);
    }
  });

  test("withMeta sets the page's language", () => {
    const html = withMeta(SHELL.replace("<html>", '<html lang="fi">'), { title: "t", description: "d", url: "u", image: "i", imageWidth: 1, imageHeight: 2, imageAlt: "x", index: false, lang: "en", ogLocale: "en_GB" });
    expect(html).toContain('<html lang="en"><head>');
    expect(html).toContain('<meta property="og:locale" content="en_GB" />');
  });

  test("withMeta replaces the tags and escapes", () => {
    const html = withMeta(SHELL, { title: 'a"<b>', description: "d", url: "u", image: "i", imageWidth: 1, imageHeight: 2, imageAlt: "x", index: false });
    expect(html).toContain('<meta property="og:title" content="a&quot;&lt;b&gt;" />');
    expect(html).toContain("<title>a&quot;&lt;b&gt;</title>");
    expect(html.match(/og:image"/g)).toHaveLength(1);
  });
});
