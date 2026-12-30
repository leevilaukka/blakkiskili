// Link previews (Open Graph). Crawlers (WhatsApp, Telegram, Discord…) don't run the app, so the
// server writes each page's preview tags into index.html (static.ts withMeta) and draws the images:
//
//   GET /api/og/site           the site's card, for every page without one of its own
//   GET /api/og/liity/:code    a pikakutsu's card: group, who invites, members, until when
//
// Languages: a page's ?lang=fi|en (the site applies it and takes it off the address) gives its
// tags, and the card they point to (the same ?lang=), in that language; without, Finnish. The
// public pages name all three addresses as alternates (hreflang; without ?lang= is x-default,
// which the site shows in the browser's language).
//
// Discord also gets a pikakutsu's preview as a Components V2 container (PageMeta.discordEmbed):
// the same text and card with a button to the page.
//
// Search engines: /robots.txt, /sitemap.xml, and per page a robots tag, a canonical link and, on the
// front page, structured data (PUBLIC_PAGES; everything else is noindex).
//
// Only pikakutsu links (/liity/<code>) and the public pages (/, /login, /help, /terms, /privacy, /changelog) get
// their own previews. Group pages, screen links and personal pages keep the site's card on purpose:
// they are private, and a preview would show their contents to whoever the link reaches.

import { COLOR } from "../../discord/components.ts";
import { escapeMarkdown } from "../../discord/markdown.ts";
import { HOUR_MS, MINUTE_MS } from "../../lib/units.ts";
import { fail } from "../http.ts";
import type { Locale } from "../../../shared/api.ts";
import { cardTexts, inviteCardSvg, OG_HEIGHT, OG_WIDTH, ogPng, siteCardSvg, untilText, type CardFrame } from "../ogimage.ts";
import type { PageMeta } from "../static.ts";
import type { Api, Routes } from "./context.ts";
import { limitByIp, open } from "./guards.ts";
import { isJamCode, pikakutsu } from "./groups.ts";

const SITE_TITLE = "Bläkkiskili";

/** The previews' words in each language. Pikakutsu texts take the card's own (ogimage.ts). */
const TEXTS = {
  fi: {
    description: "Promillearvio, juomapäiväkirja ja ryhmät. Telegramissa, Discordissa ja verkossa.",
    home: {
      title: "Bläkkiskili – promillearvio ja juomapäiväkirja",
      description:
        "Bläkkiskili arvioi promillesi juomiesi perusteella: juomapäiväkirja, Alkon tuotteet viivakoodista ja porukan yhteinen kuvaaja. Telegramissa, Discordissa ja verkossa.",
    },
    help: { title: "Ohje", description: "Näin Bläkkiskili toimii: juomien kirjaaminen, promillearvio, ryhmät ja komennot Telegramissa, Discordissa ja verkossa." },
    terms: { title: "Käyttöehdot", description: "Bläkkiskilin käyttöehdot: Telegram- ja Discord-botit sekä verkkosivu." },
    changelog: { title: "Mitä uutta", description: "Bläkkiskilin uudet ominaisuudet ja parannukset, uusin ensin." },
    privacy: { title: "Tietosuoja", description: "Mitä tietoja Bläkkiskili tallentaa, mihin niitä käytetään ja miten ne poistetaan." },
    jam: "Pikakutsu",
    jamTitle: (name: string, group: string) => `${name} kutsuu sinut ryhmään ${group}`,
    jamAlt: (group: string) => `Pikakutsu ryhmään ${group}`,
    jamDescription: (members: string, until: string) => `Pikakutsu Bläkkiskiliin: ${members}, ${until}. Liity linkistä.`,
    jamLine: "Pikakutsu Bläkkiskiliin",
    join: "Liity ryhmään",
    ogLocale: "fi_FI",
  },
  en: {
    description: "Blood alcohol estimates, a drink diary and groups. On Telegram, Discord and the web.",
    home: {
      title: "Bläkkiskili – blood alcohol estimate and drink diary",
      description:
        "Bläkkiskili estimates your blood alcohol from what you drink: a drink diary, Alko's products by barcode and one chart for your whole group. On Telegram, Discord and the web.",
    },
    help: { title: "Help", description: "How Bläkkiskili works: logging drinks, the blood alcohol estimate, groups and commands on Telegram, Discord and the web." },
    terms: { title: "Terms of use", description: "Bläkkiskili's terms of use: the Telegram and Discord bots and the website." },
    changelog: { title: "What's new", description: "Bläkkiskili's new features and improvements, newest first." },
    privacy: { title: "Privacy", description: "What Bläkkiskili stores, what it is used for and how it is deleted." },
    jam: "Quick invite",
    jamTitle: (name: string, group: string) => `${name} invites you to join ${group}`,
    jamAlt: (group: string) => `Quick invite to ${group}`,
    jamDescription: (members: string, until: string) => `A quick invite to Bläkkiskili: ${members}, ${until}. Join from the link.`,
    jamLine: "Quick invite to Bläkkiskili",
    join: "Join the group",
    ogLocale: "en_GB",
  },
  sv: {
    description: "Promilleuppskattning, dryckesdagbok och grupper. På Telegram, Discord och webben.",
    home: {
      title: "Bläkkiskili – promilleuppskattning och dryckesdagbok",
      description:
        "Bläkkiskili uppskattar din promille utifrån vad du dricker: dryckesdagbok, Alkos produkter via streckkod och ett gemensamt diagram för hela gänget. På Telegram, Discord och webben.",
    },
    help: { title: "Hjälp", description: "Så fungerar Bläkkiskili: loggning av drycker, promilleuppskattningen, grupper och kommandon på Telegram, Discord och webben." },
    terms: { title: "Användarvillkor", description: "Bläkkiskilis användarvillkor: Telegram- och Discord-botarna samt webbplatsen." },
    changelog: { title: "Nyheter", description: "Bläkkiskilis nya funktioner och förbättringar, nyaste först." },
    privacy: { title: "Integritet", description: "Vilka uppgifter Bläkkiskili lagrar, vad de används till och hur de raderas." },
    jam: "Snabbinbjudan",
    jamTitle: (name: string, group: string) => `${name} bjuder in dig till gruppen ${group}`,
    jamAlt: (group: string) => `Snabbinbjudan till gruppen ${group}`,
    jamDescription: (members: string, until: string) => `Snabbinbjudan till Bläkkiskili: ${members}, ${until}. Gå med via länken.`,
    jamLine: "Snabbinbjudan till Bläkkiskili",
    join: "Gå med i gruppen",
    ogLocale: "sv_SE",
  },
} satisfies Record<Locale, unknown>;

/**
 * The pages search engines may index: what anyone sees without signing in (/ sends a signed-out
 * visitor to /login, the site's front page). Every other page is noindex: group pages, screens,
 * pikakutsus and personal pages are private, and a signed-out visitor only gets the sign-in there.
 */
const PUBLIC_PAGES: Record<string, (l: Locale) => { title: string; description: string }> = {
  "/": (l) => TEXTS[l].home,
  "/login": (l) => TEXTS[l].home,
  "/help": (l) => ({ title: `${TEXTS[l].help.title} · ${SITE_TITLE}`, description: TEXTS[l].help.description }),
  "/terms": (l) => ({ title: `${TEXTS[l].terms.title} · ${SITE_TITLE}`, description: TEXTS[l].terms.description }),
  "/privacy": (l) => ({ title: `${TEXTS[l].privacy.title} · ${SITE_TITLE}`, description: TEXTS[l].privacy.description }),
  "/changelog": (l) => ({ title: `${TEXTS[l].changelog.title} · ${SITE_TITLE}`, description: TEXTS[l].changelog.description }),
};
/** In the sitemap: the public pages except /, which sends a signed-out visitor on to /login. */
const SITEMAP_PAGES = Object.keys(PUBLIC_PAGES).filter((p) => p !== "/");
const LOCALES: readonly Locale[] = ["fi", "en", "sv"];
/** A card is drawn once and reused this long (crawlers ask again when the link is shared again). */
const CARD_TTL_MS = 5 * MINUTE_MS;
const CARDS_KEPT = 200;

/** ?lang=fi, ?lang=en or ?lang=sv of a query string; null without (or anything else). */
export function langOf(search: string): Locale | null {
  const l = new URLSearchParams(search).get("lang");
  return l === "fi" || l === "en" || l === "sv" ? l : null;
}

/** "?lang=en" for a card or page address in `lang`; "" without one. */
const langQuery = (lang: Locale | null) => (lang ? `?lang=${lang}` : "");

export function createOg({ services, opts, now }: Api) {
  const frame: CardFrame = { background: opts.ogBackground ?? null, host: new URL(opts.origin).host };
  // Cards are kept as promises, so crawlers asking at once (a link just shared) share one drawing.
  const siteCards = new Map<Locale, Promise<Uint8Array>>();
  function site(locale: Locale): Promise<Uint8Array> {
    let png = siteCards.get(locale);
    if (!png) {
      png = ogPng(siteCardSvg(frame, locale));
      siteCards.set(locale, png);
      png.catch(() => siteCards.delete(locale)); // try again next time
    }
    return png;
  }
  const cards = new Map<string, { png: Promise<Uint8Array>; at: number; key: string }>();

  /** The pikakutsu's card; a changed name, member count or expiry draws it again. */
  function inviteCard(code: string, locale: Locale): Promise<Uint8Array> | null {
    const p = pikakutsu(services, code, locale);
    if (!p) return null;
    const id = `${locale}:${code}`;
    const until = untilText(p.public.expiresAt, locale, now());
    const key = JSON.stringify([p.public, until]);
    const hit = cards.get(id);
    if (hit && hit.key === key && now() - hit.at < CARD_TTL_MS) return hit.png;
    const png = ogPng(inviteCardSvg({ ...p.public, until, inviter: p.public.startedBy }, frame, locale));
    // A failed drawing isn't kept: the next request draws it again.
    png.catch(() => {
      if (cards.get(id)?.png === png) cards.delete(id);
    });
    cards.delete(id);
    cards.set(id, { png, at: now(), key });
    while (cards.size > CARDS_KEPT) cards.delete(cards.keys().next().value!);
    return png;
  }

  const image = async (png: Promise<Uint8Array>, maxAgeS: number) =>
    new Response(await png, { headers: { "content-type": "image/png", "cache-control": `public, max-age=${maxAgeS}` } });

  // Only production is indexed: a development or test server (WEB_APP_LABEL) stays out of search.
  const indexable = opts.indexable ?? false;

  const siteMeta = (url: string, lang: Locale | null, title = SITE_TITLE, description = TEXTS[lang ?? "fi"].description): PageMeta => ({
    title,
    description,
    url,
    image: `${opts.origin}/api/og/site${langQuery(lang)}`,
    imageWidth: OG_WIDTH,
    imageHeight: OG_HEIGHT,
    imageAlt: "Bläkkiskili",
    index: false,
    ...(lang ? { lang, ogLocale: TEXTS[lang].ogLocale, ogLocaleAlternate: LOCALES.filter((l) => l !== lang).map((l) => TEXTS[l].ogLocale) } : {}),
  });

  /** The front page's structured data: the site's name for search results (schema.org WebSite). */
  const website = (l: Locale) => ({
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_TITLE,
    url: `${opts.origin}/`,
    description: TEXTS[l].home.description,
    inLanguage: [...LOCALES],
  });

  /** A public page's three addresses: each language's, and the one without (the browser's language). */
  const alternates = (pathname: string) => [
    ...LOCALES.map((l) => ({ hreflang: l, href: `${opts.origin}${pathname}${langQuery(l)}` })),
    { hreflang: "x-default", href: `${opts.origin}${pathname}` },
  ];

  /** A page's preview tags, by its path and query (only ?lang= counts). */
  function meta(pathname: string, search = ""): PageMeta {
    const lang = langOf(search);
    const l = lang ?? "fi";
    const url = `${opts.origin}${pathname}`;
    const page = PUBLIC_PAGES[pathname];
    if (page) {
      const { title, description } = page(l);
      return {
        // Each language's address is its own page: its own canonical, the others its alternates.
        ...siteMeta(`${url}${langQuery(lang)}`, lang, title, description),
        index: indexable,
        alternates: alternates(pathname),
        ...(pathname === "/" || pathname === "/login" ? { structuredData: website(l) } : {}),
      };
    }
    const t = TEXTS[l];
    const m = /^\/liity\/([^/]+)$/.exec(pathname);
    const code = m?.[1];
    if (code && isJamCode(code)) {
      const p = pikakutsu(services, code, l);
      if (!p) return siteMeta(url, lang, `${t.jam} · ${SITE_TITLE}`);
      const { groupName, startedBy, memberCount, expiresAt } = p.public;
      const card = cardTexts(l);
      const title = t.jamTitle(startedBy, groupName);
      const members = card.members(memberCount);
      const until = untilText(expiresAt, l, now());
      const image = `${opts.origin}/api/og/liity/${code}${langQuery(lang)}`;
      const imageAlt = t.jamAlt(groupName);
      return {
        ...siteMeta(url, lang),
        title,
        description: t.jamDescription(members, until),
        image,
        imageAlt,
        // Discord draws the same card, with a button to the page: nothing the card doesn't show.
        discordEmbed: {
          type: 17,
          accent_color: COLOR,
          components: [
            { type: 10, content: `### ${escapeMarkdown(title)}\n${t.jamLine} · ${members} · ${escapeMarkdown(until)}` },
            { type: 12, items: [{ media: { url: image }, description: imageAlt.slice(0, 1024) }] },
            { type: 1, components: [{ type: 2, style: 5, label: t.join, url: `${url}${langQuery(lang)}` }] },
          ],
        },
      };
    }
    return siteMeta(url, lang);
  }

  const text = (body: string, type: string) => new Response(body, { headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=3600" } });

  /** Each public page's three addresses, each naming all three as alternates. */
  const sitemap = () => {
    const urls = SITEMAP_PAGES.flatMap((p) => {
      const links = alternates(p)
        .map((a) => `    <xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${a.href}"/>\n`)
        .join("");
      return alternates(p).map((a) => `  <url>\n    <loc>${a.href}</loc>\n${links}  </url>\n`);
    });
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("")}</urlset>\n`;
  };

  const routes: Routes = {
    // Not /api, which the pages need while a crawler draws them: private pages say noindex instead.
    "/robots.txt": {
      GET: open(() => text(indexable ? `User-agent: *\nAllow: /\n\nSitemap: ${opts.origin}/sitemap.xml\n` : "User-agent: *\nDisallow: /\n", "text/plain")),
    },
    "/sitemap.xml": { GET: open(() => (indexable ? text(sitemap(), "application/xml") : fail(404, "not_found"))) },
    "/api/og/site": { GET: open(limitByIp("photo", "og:")((c) => image(site(langOf(c.url.search) ?? "fi"), 24 * 3600))) },
    // An ended or unknown pikakutsu gets the site's card, not an error: the link was shared already.
    "/api/og/liity/:code": {
      GET: open(limitByIp(
        "photo",
        "og:",
      )((c) => {
        const code = c.param("code", /^[A-Za-z0-9_-]{16,64}$/);
        if (!code) return fail(404, "not_found");
        const locale = langOf(c.url.search) ?? "fi";
        const card = inviteCard(code, locale);
        return card ? image(card, CARD_TTL_MS / 1000) : image(site(locale), HOUR_MS / 1000);
      })),
    },
  };

  return { routes, meta };
}
