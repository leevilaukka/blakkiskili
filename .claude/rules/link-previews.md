---
paths:
  - "src/server/api/og.ts"
  - "src/server/ogimage.ts"
  - "src/server/static.ts"
  - "scripts/og-background.sh"
  - "test/og.test.ts"
---

# Link previews (`src/server/api/og.ts`)

- Crawlers don't run the SPA, so `StaticSite` writes each page's Open Graph tags into index.html (`withMeta`, given `app.meta`), and `/api/og/*` draws 1200×630 cards with resvg (`src/server/ogimage.ts`: text over the build's `og-background.jpg`, made by `scripts/og-background.sh` from `deploy/miniapp/logo-512.webp`; text stays left of the goat).
- Only `/liity/<code>` (what its page shows anyone with the link; Discord also gets it as a Components V2 card, `PageMeta.discordEmbed`, a `discord:component-embed` JSON block of at most 3000 bytes) and the public pages (`/`, `/login`, `/help`, `/terms`, `/privacy`, `/changelog`) get their own; group pages, screens and personal pages keep the site's card on purpose.
- Pages have no rate limit, so a preview must be cheap: an invite's reads its starter alone (`Groups.memberLabel`, never `members`), and past 600 a minute from one address its page gets the site's preview (`previews` in `app.ts`), never an error.
- Keep any new preview to what the page already shows without signing in.

# Search engines

- Only the pages anyone sees signed out are indexed: `PUBLIC_PAGES` in `og.ts` (`/`, `/login`, `/help`, `/terms`, `/privacy`, `/changelog`), each with its own title and description; `withMeta` gives them `robots: index` and a canonical link, every other page `noindex` (`app.html`'s own `noindex` is the fallback when no meta is written). `/` sends signed-out visitors to `/login`, so the sitemap leaves it out; both carry the WebSite JSON-LD that gives search results the site's name.
- `/robots.txt` and `/sitemap.xml` come from `og.ts`. robots.txt blocks nothing on production: Googlebot must fetch `/api` to draw a page (a blocked `/api/me` reads as offline, not signed out), so the API's answers carry `x-robots-tag: noindex` instead (`app.ts`), except the cards.
- Only production is indexed (`WebAppOptions.indexable`, off when `WEB_APP_LABEL` is set): a labelled server's robots.txt disallows everything, it has no sitemap, and every page is `noindex`.
- Languages: `?lang=fi|en` gives a page's tags (`<html lang>`, `og:locale`, titles, descriptions, the pikakutsu's texts and Discord embed) and its card (`/api/og/site?lang=en`, `/api/og/liity/<code>?lang=en`; the cards' words are `CARD_TEXTS` in `ogimage.ts`) in that language; without it, or with any other value, Finnish. The public pages have three addresses each (`?lang=fi`, `?lang=en`, and none as `x-default`, which the site shows in the person's chosen language, else Finnish): each is its own canonical, names all three as `hreflang` alternates, and all three are in the sitemap.
