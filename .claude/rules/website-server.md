---
paths:
  - "src/server/**"
  - "shared/api.ts"
  - "shared/chartwire.ts"
  - "test/helpers.ts"
  - "test/web.test.ts"
  - "test/wronguser.test.ts"
  - "test/server.test.ts"
  - "test/live.test.ts"
---

# Website: server and API

- `web/` is a SvelteKit 3 SPA (adapter-static, own `package.json`; `bun run web:build`, `web:check`, `web:demo`), served with the JSON API by the bot's process from `src/server/`: `server.ts`, `static.ts` (files and headers), and the API, where `app.ts` merges the route tables of `api/*.ts` (one module per area) into `Bun.serve`'s `routes`.
- A route is `"/api/x/:id": { GET: user((c) => …) }`: handlers are wrapped in the guards they need (`api/guards.ts`: `user`, `admin`, `signedIn`, `screen`, rate limits; area-specific ones like `member` live in their module).
- Bun's `:params` match any segment and arrive decoded, so check them with `c.param(name, regex)`.
- The API takes the account from the session, never from the request; mutating requests need the `Origin` and `X-Kili` headers. The `user` guard also calls `accounts.touch`: using the site keeps an account from being deleted as inactive (written at most hourly).
- Rate limits count `c.ip`, which is `addressKey` of the client's address (`src/lib/addresskey.ts`): an IPv6 client is its /64 network. Never limit by the raw header.
- `Bun.serve`'s body limit is 10 MiB for imports; everything else is held to 4 KiB by `readJsonBody`. Read a body only through it or `readBytes`/`readText` (`src/lib/readbody.ts`), which stop at the limit: a `Content-Length` can be missing, so checking the header alone is not a limit.
- Tests call the API through `serveTestApp` in `test/helpers.ts` (a real server on port 0).
- API types shared with the client are in `shared/api.ts`; keep it dependency-free.
- Request bodies are read with `c.parse(schema)` (schemas in `src/server/schemas.ts`, Zod; null is a 400 `bad_request`). Where `shared/api.ts` has a type for the body, the schema is `satisfies z.ZodType<…>` of it. Zod is for the server only: `shared/` and `src/lib/` stay dependency-free. A value of the right shape that may not be allowed has its own 4xx in the route, so keep it out of the schema (`routeChecked`).
- Routes that stay on `c.body()` and their own checks, because every field has its own error code or the body is signed: `PATCH /api/me`, mixes (`checkMix`, shared with local accounts), Calibrate's measurements, products and sign-up forms, Telegram's widget and launch data, passkey responses, the CSV and zip imports.
- `shared/endpoints.ts` is the table of JSON endpoints (`"POST /api/groups/:id/jams"` → body, query, answer). The client's `call()` in `web/src/lib/api.ts` is typed from it; `test/endpoints.test.ts` checks every key in it against the server's real routes. A new route with a JSON answer goes in the table and in `server` there; its body, if validated, gets a schema.
- `test/wronguser.test.ts` tries every route as the wrong person, and fails for a route that isn't in its `ROUTES` table. List a new one there with who it is for; if it takes an id in the body or query, give someone else's id (`hers`) too, as the test can't find those by itself.
- The CSP forbids inline styles and scripts; `static.ts` hashes the one SvelteKit bootstrap script and the theme script in `app.html` into it. It allows only our own images: images from elsewhere (Alko product photos, Telegram group photos, Discord server icons) are fetched by the server in `src/server/photos.ts` (`GroupPictures` picks the group's) and served from `/api`, so browsers never contact those hosts.
- A stream asked with `?chart=packed` gets its chart in the small form of `shared/chartwire.ts`, which pages read with `readView`; without it, plain `ChartData` as from the JSON routes, which pages and Cast receivers opened before a deploy still need. A new field in `ChartData` or `ChartLine` passes through both; a change to the points' times goes in `chartTimes`, used by `src/lib/chart.ts` too. `viewJson` (`api/live.ts`) writes a group's chart out once for all its viewers, so keep per-viewer data out of `chart`.
- A stream whose last push hasn't gone out yet (a stalled connection) gets nothing queued behind it: `send` in `api/live.ts` returns false, and the newest data goes when the stream has drained (`pull`). Never enqueue to a stream past that check, or stalled phones fill the bot's memory.
- The tick pushes to all channels in slices of about 10 ms (`deliverAll`), so other work gets its turn; in one go, 1,000 pages held up the bot for 1–2 s and took three times the memory. `bun run scripts/bench.ts live` measures it with real connections.
- A stream stalled for 2 minutes (`stallMs`) is closed at the next tick so its place among the 1,000 (`maxTotal`) is freed. It gets no `end` event: `end` tells the page there is nothing to come back to, and a page that wakes up should reconnect.
- A stream whose data is gone (account deleted, left the group, screen link revoked) gets `end` and is closed by the server at the next push, so its place is free even if the client never leaves.
- Live streams (`src/server/sse.ts`) opened with a session are bound to it: `/api/auth/logout` ends that browser's streams, and every tick ends streams whose session expired or was revoked or whose account is suspended (the admin page's suspension ends them at once).
- Favourites are `api/favorites.ts`; backdated drinks are `at` in `LogDrinkRequest`, at most a week back; a logged one moves to any past time with `PATCH /api/drinks/:id` (`movedTime`). Its `key` (the site's offline outbox) is kept in `drinks.client_key`: the same key again answers 200 with the drink already logged, however old; `DELETE /api/drinks/key/:key` takes that drink back and answers `deleted: false` when there is none. A deleted drink's key (deleted any way, the bots' too, or taken back before the drink got here) stays in `deleted_drink_keys` for eight days, as long as the outbox may send it: the drink sent again is 410 `taken_back`, never logged anew. So delete drinks through `Drinks`, not with SQL of your own. Both take the `outboxTag` of the account the page means (`owner`, optional, as older pages send none) and answer 409 `other_account` when the session is another's; it never chooses the account. Export, import and account deletion are in `api/account.ts` (see `data-io.md`).
- `/.well-known/`: files are in `web/static/.well-known/`, `passkey-endpoints` is a route in `api/passkeys.ts`, and anything else there is a 404, never the SPA shell.
- Related rules: sign-in, sessions and admin in `website-auth.md`; groups and screens in `groups.md`; local accounts in `local-accounts.md`; link previews in `link-previews.md`; PWA and `/api/app/*` in `pwa.md`; Discord routes in `discord.md` and `discord-activity.md`; Mini App sign-in in `telegram-miniapp.md`; Cast policies in `cast.md`; client errors in `ops.md`; restrictions in `restrictions.md`.
