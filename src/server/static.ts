// Serves the built SvelteKit app (web/build) with an SPA fallback, and the response headers every
// page and API answer carries.
//
// Content-Security-Policy: SvelteKit's static output has one small inline bootstrap script per
// page. Instead of allowing 'unsafe-inline' scripts, the policy lists the sha256 of exactly the
// inline scripts in the HTML being served, so injected markup can't run.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, normalize, resolve, sep } from "node:path";
import { COVER_HOSTS, MUSIC_META } from "../../shared/music.ts";

const INLINE_SCRIPT = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const m of html.matchAll(INLINE_SCRIPT)) {
    if (m[1]) hashes.push(`'sha256-${new Bun.CryptoHasher("sha256").update(m[1]).digest("base64")}'`);
  }
  return hashes;
}

// SvelteKit's client root creates the route announcer (#svelte-announcer) from a template whose one
// style attribute hides it. A hash only applies to style attributes with 'unsafe-hashes', so the
// pair allows exactly that attribute and nothing else; app.css carries the same rule in case it is
// still refused. Update the hash when a SvelteKit upgrade changes the announcer's style.
const ANNOUNCER_STYLE = "'sha256-S8qMpvofolR8Mpjy4kQvEm7m1q8clzU4dfDH0AmvZjo='";

// Telegram sign-in is a redirect to oauth.telegram.org and back (see web/src/routes/login), so no
// page loads Telegram's widget script: it builds its callback with eval(), which this policy forbids.
export function contentSecurityPolicy(
  scriptHashes: readonly string[],
  frameAncestors = "'none'",
  extra: { script?: string; connect?: string; frame?: string; img?: string } = {},
): string {
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval' lets the barcode scanner compile its WebAssembly decoder (served from
    // here); it does not allow eval() or any other JavaScript from strings.
    `script-src 'self' ${scriptHashes.join(" ")} 'wasm-unsafe-eval' ${extra.script ?? ""}`.trim().replace(/ +/g, " "),
    `style-src 'self' 'unsafe-hashes' ${ANNOUNCER_STYLE}`.replace(/ +/g, " "),
    `img-src 'self' data: ${extra.img ?? ""}`.trim(), // Alko's photos come through our own /api (see photos.ts)
    `connect-src 'self' ${extra.connect ?? ""}`.trim(),
    `frame-src ${extra.frame ?? "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");
}

/** The Discord Activity's page (web/src/routes/discord) is the one page another site may frame. */
export const ACTIVITY_PATH = "/discord";

/**
 * Who may frame the Activity's page: Discord's web and desktop clients (stable, PTB, Canary) and
 * the application's own proxy origin, through which Discord serves it. Mobile clients open it in
 * a web view with no parent.
 */
export function activityFrameAncestors(applicationId: string): string {
  return `https://discord.com https://ptb.discord.com https://canary.discord.com https://${applicationId}.discordsays.com`;
}

/**
 * The bot's Telegram Mini App opens here (RUNBOOK §12, web/src/routes/tg). Telegram's apps open it
 * in their own webview, unframed; Telegram Web (web.telegram.org) frames it, and there the page
 * only offers to open the site in a browser (cookies don't reach a cross-site frame), so this one
 * page may be framed by it. Every other page stays 'none', and /tg links nowhere in the frame.
 */
export const MINI_APP_PATH = "/tg";
export const MINI_APP_FRAME_ANCESTORS = "https://web.telegram.org";

/**
 * Google Cast (CAST_APP_ID): the only two pages that may run Google's scripts, which can't be
 * self-hosted. The receiver's SDK talks to the Cast device it runs on over a local WebSocket. The
 * sender's loader takes its script from Chrome's built-in Cast component (the two extension ids in
 * cast_sender.js) or from gstatic. The site's own pages may frame the sender, and with casting on
 * nothing else: it is the header's popup (web/src/lib/components/layout/CastButton.svelte), and no other
 * page of ours lets itself be framed by us.
 */
export const CAST_POLICIES: Record<string, { script: string; connect?: string; ancestors?: string }> = {
  "/cast": { script: "https://www.gstatic.com", connect: "ws://localhost:8008" },
  "/cast/send": {
    script: "https://www.gstatic.com chrome-extension://pkedcjkdefgpdelpbcmbmeomcjbeemfm chrome-extension://enhhojjnijigcajfphajepfemndkmdlo",
    ancestors: "'self'",
  },
};

/**
 * The Spotify test's page (MUSIC_PATH), for its testers only: Spotify's player is a script that
 * makes one frame, both from sdk.scdn.co (the music plays in the frame, under its own policy), and
 * the page itself asks accounts.spotify.com for its tokens and api.spotify.com for songs and playlists, and shows the covers (COVER_HOSTS).
 * Spotify's scripts can't be self-hosted.
 */
export const SPOTIFY_POLICY = { script: "https://sdk.scdn.co", frame: "https://sdk.scdn.co", connect: "https://accounts.spotify.com https://api.spotify.com", img: COVER_HOSTS.join(" ") };

const BASE_HEADERS: Record<string, string> = {
  // HTTPS only, for a year, on this host (not its subdomains). Browsers ignore it over plain
  // HTTP, so local development isn't affected.
  "strict-transport-security": "max-age=31536000",
  "x-content-type-options": "nosniff",
  // Screen links carry a secret in the URL: never send it on as a referrer.
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  // The camera is for the barcode scanner on our own pages only.
  "permissions-policy": "camera=(self), microphone=(), geolocation=(), payment=()",
};

export function withSecurityHeaders(res: Response, csp?: string): Response {
  for (const [k, v] of Object.entries(BASE_HEADERS)) res.headers.set(k, v);
  if (csp) res.headers.set("content-security-policy", csp);
  return res;
}

/** A page's link preview (Open Graph): crawlers don't run the app, so the server writes these. */
export interface PageMeta {
  title: string;
  description: string;
  url: string;
  image: string;
  imageWidth: number;
  imageHeight: number;
  imageAlt: string;
  /** Search engines may index it: a robots tag says so either way, and an indexed page names its canonical URL. */
  index: boolean;
  /** The page's language when its address names one (?lang=): `<html lang>` and og:locale follow. */
  lang?: "fi" | "en" | "sv";
  ogLocale?: string;
  ogLocaleAlternate?: readonly string[];
  /** The page in each language (hreflang), its own address among them; only on indexed pages. */
  alternates?: { hreflang: string; href: string }[];
  /** schema.org JSON-LD for search engines (the front page's WebSite). */
  structuredData?: Record<string, unknown>;
  /**
   * Discord's link preview drawn as a Components V2 container (Discord's "component embeds"):
   * one Container of text, media and link buttons. Discord falls back to the Open Graph tags.
   */
  discordEmbed?: Record<string, unknown>;
}

/** Discord reads at most this much of a component embed's JSON. */
const DISCORD_EMBED_MAX_BYTES = 3000;

/** The component embed's script element, or "" when there is none or it is too big for Discord. */
function discordEmbedTag(component: Record<string, unknown> | undefined): string {
  if (!component) return "";
  const tag = jsonBlock('id="discord:component-embed" type="application/json"', { component });
  const json = tag.slice(tag.indexOf(">") + 1, -"</script>".length);
  if (new TextEncoder().encode(json).length > DISCORD_EMBED_MAX_BYTES) return "";
  return tag;
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A JSON data block (never run, so the CSP's script hashes don't concern it); "<" can't end it early. */
const jsonBlock = (attrs: string, value: unknown) => `<script ${attrs}>${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;

/** index.html with the build's generic preview and robots tags replaced by `meta`'s. */
export function withMeta(html: string, meta: PageMeta): string {
  let stripped = html.replace(/[ \t]*<meta (?:property="og:(?:title|description|url|image[^"]*)"|name="(?:twitter:card|description|robots)")[^>]*>\n?/g, "");
  if (meta.ogLocale) stripped = stripped.replace(/[ \t]*<meta property="og:locale(?::alternate)?"[^>]*>\n?/g, "");
  if (meta.lang) stripped = stripped.replace(/<html lang="[^"]*"/, `<html lang="${meta.lang}"`);
  const tags = [
    ...(meta.ogLocale ? [`<meta property="og:locale" content="${attr(meta.ogLocale)}" />`] : []),
    ...(meta.ogLocaleAlternate ?? []).map((l) => `<meta property="og:locale:alternate" content="${attr(l)}" />`),
    `<meta name="robots" content="${meta.index ? "index, follow, max-image-preview:large" : "noindex"}" />`,
    ...(meta.index ? [`<link rel="canonical" href="${attr(meta.url)}" />`] : []),
    ...(meta.index ? (meta.alternates ?? []).map((a) => `<link rel="alternate" hreflang="${attr(a.hreflang)}" href="${attr(a.href)}" />`) : []),
    `<meta property="og:title" content="${attr(meta.title)}" />`,
    `<meta property="og:description" content="${attr(meta.description)}" />`,
    `<meta property="og:url" content="${attr(meta.url)}" />`,
    `<meta property="og:image" content="${attr(meta.image)}" />`,
    `<meta property="og:image:width" content="${meta.imageWidth}" />`,
    `<meta property="og:image:height" content="${meta.imageHeight}" />`,
    `<meta property="og:image:alt" content="${attr(meta.imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="description" content="${attr(meta.description)}" />`,
  ];
  const title = `<title>${attr(meta.title)}</title>`;
  const discord = discordEmbedTag(meta.discordEmbed);
  const ld = meta.structuredData ? jsonBlock('type="application/ld+json"', meta.structuredData) : "";
  // As a function: in a plain replacement `$&` and the like in a group's name would put parts of the page there.
  return stripped.replace("</head>", () => `    ${[...tags, title, ...(ld ? [ld] : []), ...(discord ? [discord] : [])].join("\n    ")}\n  </head>`);
}

export class StaticSite {
  private readonly root: string;
  private readonly htmlCache = new Map<string, { modified: number; html: string; csp: string; activityCsp: string | null; hashes: string[]; preloads: PagePreloads }>();

  /**
   * `meta`: a page's link preview by its path and query (src/server/api/og.ts: ?lang=); the build's generic one without.
   * `activity`: the Discord application whose Activity may frame ACTIVITY_PATH (DISCORD_ACTIVITY).
   * `cast`: Google Cast is on (CAST_APP_ID), see CAST_POLICIES.
   * `label`: added to the installed app's name (WEB_APP_LABEL), so a development server's app
   * differs from production's on the home screen and in app lists (see `labelled`).
   * `config`: GET /api/config's answer, written into every page (see `withConfig`).
   */
  constructor(
    distDir: string,
    private readonly meta?: (pathname: string, search: string) => PageMeta,
    private readonly activity?: { applicationId: string },
    private readonly cast = false,
    private readonly label?: string,
    private readonly config?: () => unknown,
  ) {
    this.root = resolve(distDir);
  }

  get available(): boolean {
    return existsSync(join(this.root, "index.html"));
  }

  /**
   * `spotify`: the request is a tester's for the Spotify test's page, and this is the client id for it.
   * `preview`: false gives the page the site's link preview in place of its own (WebApp.previews).
   */
  async serve(pathname: string, search = "", spotify: string | null = null, preview = true): Promise<Response> {
    if (!this.available) return withSecurityHeaders(new Response("The website has not been built (bun run web:build).", { status: 503 }));
    // Discord starts an Activity at the root of its URL mapping, with its launch parameters
    // (frame_id, instance_id…) in the query, which the Embedded App SDK reads: same query, our page.
    if (this.activity && pathname === "/" && isActivityLaunch(search)) {
      return withSecurityHeaders(new Response(null, { status: 302, headers: { location: `${ACTIVITY_PATH}${search}`, "cache-control": "no-store" } }));
    }
    let rel: string;
    try {
      rel = normalize(decodeURIComponent(pathname));
    } catch {
      return withSecurityHeaders(new Response("Bad request", { status: 400 }));
    }
    const file = resolve(join(this.root, rel));
    // A path that escapes the build directory (../, encoded, absolute) is never served.
    if (file !== this.root && !file.startsWith(this.root + sep)) return withSecurityHeaders(new Response("Not found", { status: 404 }));

    // Under /.well-known a client asks whether a file exists: never the app's shell with a 200.
    const wellKnown = rel.startsWith(`${sep}.well-known${sep}`);
    if (rel !== sep && rel !== "." && (wellKnown || /\.[a-z0-9]+$/i.test(rel))) {
      // Source maps are the server's own (src/server/sourcemaps.ts), not for browsers.
      if (file.endsWith(".map")) return withSecurityHeaders(new Response("Not found", { status: 404 }));
      if (!existsSync(file) || !statSync(file).isFile()) return withSecurityHeaders(new Response("Not found", { status: 404 }));
      if (file.endsWith(".html")) return this.page(file, pathname, search, null, preview);
      if (this.label && rel === `${sep}manifest.webmanifest`) {
        const manifest = labelledManifest(await Bun.file(file).text(), this.label);
        return withSecurityHeaders(new Response(manifest, { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } }));
      }
      const immutable = rel.includes(`${sep}_app${sep}immutable${sep}`) || rel.includes(`_app${sep}immutable`);
      // The service worker must be checked for a new version on every visit (also by Cloudflare's
      // edge), and so must the build's version, which open pages poll to notice a deploy.
      const revalidate = rel === `${sep}service-worker.js` || rel === `${sep}_app${sep}version.json`;
      return withSecurityHeaders(
        new Response(Bun.file(file), {
          headers: { "cache-control": immutable ? "public, max-age=31536000, immutable" : revalidate ? "no-cache" : "public, max-age=300" },
        }),
      );
    }
    // Routes of the single-page app all get index.html.
    return this.page(join(this.root, "index.html"), pathname, search, spotify, preview);
  }

  private async page(file: string, pathname: string, search: string, spotify: string | null = null, preview = true): Promise<Response> {
    let cached = this.htmlCache.get(file);
    const modified = Bun.file(file).lastModified; // a rebuild during development is picked up
    if (!cached || cached.modified !== modified) {
      let html = await Bun.file(file).text();
      if (file === join(this.root, "index.html")) html = withFontPreloads(html, this.root);
      const hashes = inlineScriptHashes(html);
      const activityCsp = this.activity ? contentSecurityPolicy(hashes, activityFrameAncestors(this.activity.applicationId)) : null;
      cached = { modified, html, csp: contentSecurityPolicy(hashes, "'none'", this.cast ? { frame: "'self'" } : {}), activityCsp, hashes, preloads: readPagePreloads(this.root) };
      this.htmlCache.set(file, cached);
    }
    const shell = file === join(this.root, "index.html");
    // Only the app's shell gets the page's preview; the meta tags don't change the script hashes.
    let html = this.meta && shell ? withMeta(cached.html, this.meta(preview ? pathname : "", search)) : cached.html;
    // the name under the icon when an iPhone adds the app (the manifest's short_name elsewhere)
    if (this.label && shell) html = html.replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*"/, `$1${attr(appShortName(this.label))}"`);
    if (shell) html = withPagePreloads(html, pathname, cached.preloads);
    if (this.config && shell) html = withConfig(html, this.config());
    let csp = shell && pathname === ACTIVITY_PATH && cached.activityCsp ? cached.activityCsp : cached.csp;
    if (shell && pathname === MINI_APP_PATH) csp = contentSecurityPolicy(cached.hashes, MINI_APP_FRAME_ANCESTORS);
    if (shell && this.cast && Object.hasOwn(CAST_POLICIES, pathname)) {
      const policy = CAST_POLICIES[pathname]!;
      csp = contentSecurityPolicy(cached.hashes, policy.ancestors, policy);
    }
    if (shell && spotify) {
      // Without this the app has no such page (web/src/routes/screen/music).
      html = html.replace("</head>", () => `    <meta name="${MUSIC_META}" content="${attr(spotify)}" />\n  </head>`);
      csp = contentSecurityPolicy(cached.hashes, "'none'", SPOTIFY_POLICY);
    }
    // a tester's page is theirs alone: no cache on the way may hand it to someone else
    return withSecurityHeaders(new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": spotify ? "private, no-store" : "no-cache" } }), csp);
  }
}

/**
 * The shell with a preload of each of the build's fonts, but for the rarer letters' (.ext, app.css). The app draws its text only once its
 * script has run, and a font the CSS names is fetched only when text first needs it, so Inter
 * arrived after the first paint and the text reflowed when it swapped in. Fetched with the HTML,
 * it is there by then. (The service worker caches them in any case, Apple's devices too.)
 */
export function withFontPreloads(html: string, root: string): string {
  let fonts: string[];
  try {
    fonts = readdirSync(join(root, "_app/immutable/assets")).filter((f) => f.endsWith(".woff2") && !f.includes(".ext."));
  } catch {
    return html;
  }
  if (!fonts.length) return html;
  const links = fonts.map((f) => `<link rel="preload" href="/_app/immutable/assets/${attr(f)}" as="font" type="font/woff2" crossorigin>`);
  return html.replace("</head>", `    ${links.join("\n    ")}\n  </head>`);
}

type PagePreloads = Partial<Record<"home" | "login", string[]>>;

/** The files of the landing pages' code, as the build wrote them (web/vite.config.ts, `pagePreloads`). */
function readPagePreloads(root: string): PagePreloads {
  try {
    return JSON.parse(readFileSync(join(root, "_app/preloads.json"), "utf8"));
  } catch {
    return {}; // a build without them: the app finds its pages' code by itself
  }
}

/**
 * / and /login with their code preloaded. / becomes the sign-in page for anyone signed out, which only
 * the browser knows: what both need is preloaded here, and the rest waits in a template for each page
 * (nothing in one is fetched), of which app.html's script puts one's links in the page.
 */
export function withPagePreloads(html: string, pathname: string, preloads: PagePreloads): string {
  if (pathname !== "/" && pathname !== "/login") return html;
  const missing = (page: "home" | "login") => (preloads[page] ?? []).map((f) => `/${attr(f)}`).filter((f) => !html.includes(`"${f}"`));
  const login = missing("login");
  const home = pathname === "/" ? missing("home") : login;
  const links = (files: string[]) => files.map((f) => `<link rel="modulepreload" href="${f}">`);
  const added = links(login.filter((f) => home.includes(f)));
  const only = { home: home.filter((f) => !login.includes(f)), login: login.filter((f) => !home.includes(f)) };
  for (const page of ["home", "login"] as const) if (only[page].length) added.push(`<template id="kili-preloads-${page}">${links(only[page]).join("")}</template>`);
  return added.length ? html.replace("</head>", () => `    ${added.join("\n    ")}\n  </head>`) : html;
}

/**
 * The shell with GET /api/config's answer in it (web/src/lib/api.ts reads it): the sign-in page has its
 * buttons from its first frame, instead of growing by them once an answer arrives. Nothing in it is
 * anyone's own.
 */
export const withConfig = (html: string, config: unknown): string =>
  html.replace("</head>", () => `    ${jsonBlock('id="kili-config" type="application/json"', config)}\n  </head>`);

/** The installed app's short name with a label, e.g. "Kili DEV": short enough for a home screen. */
const appShortName = (label: string) => `Kili ${label}`;

/** The web app manifest with `label` in its names ("Bläkkiskili DEV", "Kili DEV"). */
export function labelledManifest(text: string, label: string): string {
  const manifest = JSON.parse(text) as { name?: string; short_name?: string };
  manifest.name = `${manifest.name ?? "Bläkkiskili"} ${label}`;
  manifest.short_name = appShortName(label);
  return JSON.stringify(manifest);
}

/** The query Discord opens an Activity with (the Embedded App SDK needs frame_id and instance_id). */
function isActivityLaunch(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.has("frame_id") && q.has("instance_id");
}
