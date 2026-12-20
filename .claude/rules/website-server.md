---
paths:
  - "src/server/**"
  - "shared/api.ts"
  - "test/helpers.ts"
  - "test/web.test.ts"
  - "test/server.test.ts"
  - "test/live.test.ts"
---

# Website: server and API

- `web/` is a SvelteKit 3 SPA (adapter-static, own `package.json`; `bun run web:build`, `web:check`, `web:demo`), served with the JSON API by the bot's process from `src/server/`: `server.ts`, `static.ts` (files and headers), and the API, where `app.ts` merges the route tables of `api/*.ts` (one module per area) into `Bun.serve`'s `routes`.
- A route is `"/api/x/:id": { GET: user((c) => …) }`: handlers are wrapped in the guards they need (`api/guards.ts`: `user`, `admin`, `signedIn`, `screen`, rate limits; area-specific ones like `member` live in their module).
- Bun's `:params` match any segment and arrive decoded, so check them with `c.param(name, regex)`.
- The API takes the account from the session, never from the request; mutating requests need the `Origin` and `X-Kili` headers. The `user` guard also calls `accounts.touch`: using the site keeps an account from being deleted as inactive (written at most hourly).
- `Bun.serve`'s body limit is 10 MiB for imports; everything else is held to 4 KiB by `readJsonBody`.
- Tests call the API through `serveTestApp` in `test/helpers.ts` (a real server on port 0).
- API types shared with the client are in `shared/api.ts`; keep it dependency-free.
- The CSP forbids inline styles and scripts; `static.ts` hashes the one SvelteKit bootstrap script and the theme script in `app.html` into it. It allows only our own images: images from elsewhere (Alko product photos, Telegram group photos, Discord server icons) are fetched by the server in `src/server/photos.ts` (`GroupPictures` picks the group's) and served from `/api`, so browsers never contact those hosts.
- Live streams (`src/server/sse.ts`) opened with a session are bound to it: `/api/auth/logout` ends that browser's streams, and every tick ends streams whose session expired or was revoked.
- Favourites are `api/favorites.ts`; backdated drinks are `at` in `LogDrinkRequest`, at most a week back. Its `key` (the site's offline outbox) is kept in `drinks.client_key`: the same key again answers 200 with the drink already logged. Export, import and account deletion are in `api/account.ts` (see `data-io.md`).
- Related rules: sign-in, sessions and admin in `website-auth.md`; groups and screens in `groups.md`; local accounts in `local-accounts.md`; link previews in `link-previews.md`; PWA and `/api/app/*` in `pwa.md`; Discord routes in `discord.md` and `discord-activity.md`; Mini App sign-in in `telegram-miniapp.md`; Cast policies in `cast.md`; client errors in `ops.md`; restrictions in `restrictions.md`.
