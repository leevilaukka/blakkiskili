// Link previews (Open Graph). Crawlers (WhatsApp, Telegram, Discord…) don't run the app, so the
// server writes each page's preview tags into index.html (static.ts withMeta) and draws the images:
//
//   GET /api/og/site           the site's card, for every page without one of its own
//   GET /api/og/liity/:code    a pikakutsu's card: group, who invites, members, until when
//
// Discord also gets a pikakutsu's preview as a Components V2 container (PageMeta.discordEmbed):
// the same text and card with a button to the page.
//
// Search engines: /robots.txt, /sitemap.xml, and per page a robots tag, a canonical link and, on the
// front page, structured data (PUBLIC_PAGES; everything else is noindex).
//
// Only pikakutsu links (/liity/<code>) and the public pages (/, /login, /help, /terms, /privacy) get
// their own previews. Group pages, screen links and personal pages keep the site's card on purpose:
// they are private, and a preview would show their contents to whoever the link reaches.

import { COLOR } from "../../discord/components.ts";
import { escapeMarkdown } from "../../discord/markdown.ts";
import { TIME_ZONE } from "../../lib/format.ts";
import { HOUR_MS, MINUTE_MS } from "../../lib/units.ts";
import { fail } from "../http.ts";
import { inviteCardSvg, OG_HEIGHT, OG_WIDTH, ogPng, siteCardSvg, type CardFrame } from "../ogimage.ts";
import type { PageMeta } from "../static.ts";
import type { Api, Routes } from "./context.ts";
import { limitByIp } from "./guards.ts";
import { isJamCode, pikakutsu } from "./groups.ts";

const SITE_TITLE = "Bläkkiskili";
const SITE_DESCRIPTION = "Promillearvio, juomapäiväkirja ja ryhmät. Telegramissa, Discordissa ja verkossa.";
/** The front page's title and description in search results (and its link preview). */
const HOME_TITLE = "Bläkkiskili – promillearvio ja juomapäiväkirja";
const HOME_DESCRIPTION =
  "Bläkkiskili arvioi promillesi juomiesi perusteella: juomapäiväkirja, Alkon tuotteet viivakoodista ja porukan yhteinen kuvaaja. Telegramissa, Discordissa ja verkossa.";

/**
 * The pages search engines may index: what anyone sees without signing in (/ sends a signed-out
 * visitor to /login, the site's front page). Every other page is noindex: group pages, screens,
 * pikakutsus and personal pages are private, and a signed-out visitor only gets the sign-in there.
 */
const PUBLIC_PAGES: Record<string, { title: string; description: string }> = {
  "/": { title: HOME_TITLE, description: HOME_DESCRIPTION },
  "/login": { title: HOME_TITLE, description: HOME_DESCRIPTION },
  "/help": { title: `Ohje · ${SITE_TITLE}`, description: "Näin Bläkkiskili toimii: juomien kirjaaminen, promillearvio, ryhmät ja komennot Telegramissa, Discordissa ja verkossa." },
  "/terms": { title: `Käyttöehdot · ${SITE_TITLE}`, description: "Bläkkiskilin käyttöehdot: Telegram- ja Discord-botit sekä verkkosivu." },
  "/privacy": { title: `Tietosuoja · ${SITE_TITLE}`, description: "Mitä tietoja Bläkkiskili tallentaa, mihin niitä käytetään ja miten ne poistetaan." },
};
/** In the sitemap: the public pages except /, which sends a signed-out visitor on to /login. */
const SITEMAP_PAGES = Object.keys(PUBLIC_PAGES).filter((p) => p !== "/");
/** A card is drawn once and reused this long (crawlers ask again when the link is shared again). */
const CARD_TTL_MS = 5 * MINUTE_MS;
const CARDS_KEPT = 200;

const until = new Intl.DateTimeFormat("fi-FI", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE });

export function createOg({ services, opts, now }: Api) {
  const frame: CardFrame = { background: opts.ogBackground ?? null, host: new URL(opts.origin).host };
  // Cards are kept as promises, so crawlers asking at once (a link just shared) share one drawing.
  let siteCard: Promise<Uint8Array> | null = null;
  const site = () =>
    (siteCard ??= ogPng(siteCardSvg(frame)).catch((e: unknown) => {
      siteCard = null; // try again next time
      throw e;
    }));
  const cards = new Map<string, { png: Promise<Uint8Array>; at: number; key: string }>();

  /** The pikakutsu's card; a changed name, member count or expiry draws it again. */
  function inviteCard(code: string): Promise<Uint8Array> | null {
    const p = pikakutsu(services, code);
    if (!p) return null;
    const key = JSON.stringify(p.public);
    const hit = cards.get(code);
    if (hit && hit.key === key && now() - hit.at < CARD_TTL_MS) return hit.png;
    const png = ogPng(inviteCardSvg({ ...p.public, inviter: p.public.startedBy }, frame));
    // A failed drawing isn't kept: the next request draws it again.
    png.catch(() => {
      if (cards.get(code)?.png === png) cards.delete(code);
    });
    cards.delete(code);
    cards.set(code, { png, at: now(), key });
    while (cards.size > CARDS_KEPT) cards.delete(cards.keys().next().value!);
    return png;
  }

  const image = async (png: Promise<Uint8Array>, maxAgeS: number) =>
    new Response(await png, { headers: { "content-type": "image/png", "cache-control": `public, max-age=${maxAgeS}` } });

  // Only production is indexed: a development or test server (WEB_APP_LABEL) stays out of search.
  const indexable = opts.indexable ?? false;

  const siteMeta = (url: string, title = SITE_TITLE, description = SITE_DESCRIPTION): PageMeta => ({
    title,
    description,
    url,
    image: `${opts.origin}/api/og/site`,
    imageWidth: OG_WIDTH,
    imageHeight: OG_HEIGHT,
    imageAlt: "Bläkkiskili",
    index: false,
  });

  /** The front page's structured data: the site's name for search results (schema.org WebSite). */
  const website = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_TITLE,
    url: `${opts.origin}/`,
    description: HOME_DESCRIPTION,
    inLanguage: ["fi", "en"],
  };

  /** A page's preview tags, by its path. */
  function meta(pathname: string): PageMeta {
    const url = `${opts.origin}${pathname}`;
    const page = PUBLIC_PAGES[pathname];
    if (page) {
      return {
        ...siteMeta(url, page.title, page.description),
        index: indexable,
        ...(pathname === "/" || pathname === "/login" ? { structuredData: website } : {}),
      };
    }
    const m = /^\/liity\/([^/]+)$/.exec(pathname);
    const code = m?.[1];
    if (code && isJamCode(code)) {
      const p = pikakutsu(services, code);
      if (!p) return siteMeta(url, `Pikakutsu · ${SITE_TITLE}`);
      const { groupName, startedBy, memberCount, expiresAt } = p.public;
      const title = `${startedBy} kutsuu sinut ryhmään ${groupName}`;
      const members = `${memberCount} ${memberCount === 1 ? "jäsen" : "jäsentä"}`;
      const image = `${opts.origin}/api/og/liity/${code}`;
      const imageAlt = `Pikakutsu ryhmään ${groupName}`;
      return {
        title,
        description: `Pikakutsu Bläkkiskiliin: ${members}, voimassa ${until.format(expiresAt)} asti. Liity linkistä.`,
        url,
        image,
        imageWidth: OG_WIDTH,
        imageHeight: OG_HEIGHT,
        imageAlt,
        index: false,
        // Discord draws the same card, with a button to the page: nothing the card doesn't show.
        discordEmbed: {
          type: 17,
          accent_color: COLOR,
          components: [
            { type: 10, content: `### ${escapeMarkdown(title)}\nPikakutsu Bläkkiskiliin · ${members} · voimassa ${escapeMarkdown(until.format(expiresAt))} asti` },
            { type: 12, items: [{ media: { url: image }, description: imageAlt.slice(0, 1024) }] },
            { type: 1, components: [{ type: 2, style: 5, label: "Liity ryhmään", url }] },
          ],
        },
      };
    }
    return siteMeta(url);
  }

  const text = (body: string, type: string) => new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=3600" } });

  const routes: Routes = {
    // Not /api, which the pages need while a crawler draws them: private pages say noindex instead.
    "/robots.txt": {
      GET: () => text(indexable ? `User-agent: *\nAllow: /\n\nSitemap: ${opts.origin}/sitemap.xml\n` : "User-agent: *\nDisallow: /\n", "text/plain"),
    },
    "/sitemap.xml": {
      GET: () =>
        indexable
          ? text(
              `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${SITEMAP_PAGES.map((p) => `  <url><loc>${opts.origin}${p}</loc></url>\n`).join("")}</urlset>\n`,
              "application/xml",
            )
          : fail(404, "not_found"),
    },
    "/api/og/site": { GET: limitByIp("photo", "og:")(() => image(site(), 24 * 3600)) },
    // An ended or unknown pikakutsu gets the site's card, not an error: the link was shared already.
    "/api/og/liity/:code": {
      GET: limitByIp(
        "photo",
        "og:",
      )((c) => {
        const code = c.param("code", /^[A-Za-z0-9_-]{16,64}$/);
        if (!code) return fail(404, "not_found");
        const card = inviteCard(code);
        return card ? image(card, CARD_TTL_MS / 1000) : image(site(), HOUR_MS / 1000);
      }),
    },
  };

  return { routes, meta };
}
