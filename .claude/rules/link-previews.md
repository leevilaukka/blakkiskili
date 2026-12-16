---
paths:
  - "src/web/api/og.ts"
  - "src/web/ogimage.ts"
  - "src/web/static.ts"
  - "scripts/og-background.sh"
  - "test/og.test.ts"
---

# Link previews (`src/web/api/og.ts`)

- Crawlers don't run the SPA, so `StaticSite` writes each page's Open Graph tags into index.html (`withMeta`, given `app.meta`), and `/api/og/*` draws 1200×630 cards with resvg (`src/web/ogimage.ts`: text over the build's `og-background.jpg`, made by `scripts/og-background.sh` from `deploy/miniapp/logo-512.webp`; text stays left of the goat).
- Only `/liity/<code>` (what its page shows anyone with the link; Discord also gets it as a Components V2 card, `PageMeta.discordEmbed`, a `discord:component-embed` JSON block of at most 3000 bytes) and `/help`, `/terms`, `/privacy` get their own; group pages, screens and personal pages keep the site's card on purpose.
- Keep any new preview to what the page already shows without signing in.
