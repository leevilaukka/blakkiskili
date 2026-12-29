# Bläkkiskili

Telegram and Discord BAC-estimation bot with a website (SvelteKit SPA in `web/`), a Discord Activity, a Telegram Mini App and a Cast receiver. Bun + TypeScript + grammY + bun:sqlite. See README.md; operations (backups, secrets, server, incidents) are in `deploy/RUNBOOK.md`.

## Commands

- `bun test --parallel` (or `bun run test`): unit tests plus `test/bot.test.ts`, which drives the real bot against a fake Telegram API and checks that every message is valid Telegram HTML
- `bun check`: type check (use this rather than `tsc`)
- `bun run sql:types`: write the row types of the SQL in `src/` (`src/db/queries.gen.ts`); run it after changing a query or the schema
- `bun run dev`: run locally with long polling (needs `.env`)
- `bun run web:build`, `web:check`, `web:demo`: build, type check or demo the website (`web/` has its own `package.json`)
- `bun run scripts/discord-commands.ts [--print]`: register (bulk overwrite) or print the Discord slash commands; the bot also registers them on start

## Area rules

Each area's details are in `.claude/rules/`. A rule file loads by itself when you open a file its `paths:` frontmatter lists; when a change to an area starts somewhere else, read its file first.

| File | Area |
| --- | --- |
| `telegram-bot.md` | menu nodes, concurrency, notifications, announcements, `/moro` |
| `languages.md` | Finnish, English and Swedish: the bots' `S`/`D` tables, the site's `T`, which language an update or page gets |
| `discord.md` | the Discord bot: interactions, Components V2, modals, servers as groups |
| `discord-activity.md` | the Discord Activity (voice-channel screen) |
| `telegram-miniapp.md` | the Telegram Mini App and `startapp` links |
| `cast.md` | Google Cast receiver and sender |
| `spotify-test.md` | the private Spotify player on `/screen/music`: testers only, no hints to others |
| `groups.md` | web group roles, pikakutsu (jam), joining from the site, membership, screen links |
| `products-barcodes.md` | Alko catalogue, barcodes, user-added products |
| `calibration.md` | Calibrate, the personal model, `estimateFor`, research opt-in |
| `charts.md` | `/kuvaaja`, `/yhteenveto`, line colours, chart motion |
| `website-server.md` | the site's API: routes, guards, CSP, photos, live streams |
| `website-auth.md` | sign-in methods, sessions, site admins |
| `website-frontend.md` | Svelte, Tailwind and tokens, phones, Juo tab, drink note |
| `local-accounts.md` | browser-only accounts; `src/lib` must stay browser-safe |
| `pwa.md` | manifest, service worker, install prompt, share target, update banner |
| `link-previews.md` | Open Graph tags and cards |
| `privacy-texts.md` | privacy, help and terms texts and what must stay in step with them |
| `changelog.md` | what's new: `src/changelog.ts`, `/changelog`, Help → Mitä uutta |
| `restrictions.md` | suspensions, restriction scopes, flood cooldowns |
| `ops.md` | error reporting, crashes, log redaction |
| `data-io.md` | CSV import, export, account deletion, old drinks deleted automatically |

## Conventions that apply everywhere

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): `type(scope): description`, the scope optional (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`). CI checks new ones (`scripts/check-commits.sh`); older history doesn't follow it and stays as it is.
- What people read as "what's new" is written by hand in `src/changelog.ts`, never filled from commits. When a change is one people notice, propose an entry; add one only when asked (`changelog.md`).
- Use Bun APIs: `bun:sqlite`, `Bun.serve`, `bun test`. Bun loads `.env` automatically.
- `src/lib/alcomath.ts` must stay numerically identical to the original Bläkkisvuohi's `alcomath.js`. Users compare estimates, and the height-in-cm quirk is compensated by `MAGIC_NUMBER`.
- Every estimate of an account goes through `estimateFor(body, drinks, now)` (`src/lib/bac.ts`), never `calculateEbac` directly, and the body comes from the account (`PersonBody`), never built from weight, height and gender by hand (see `calibration.md`).
- Services (`src/services/`) take derived keys (HMACs), never raw Telegram IDs, except where the legacy sha256 format is needed for import and export, and an `IdentityRef` where a login is created or linked (it derives the key and stores the encrypted contact). They must not import grammY.
- Accounts vs logins: `profile.id` is the account (drinks, groups, body data). `ctx.kili.identityId` is the Telegram login (`identities` table, see `src/services/identities.ts`), and pending typed input is keyed by it, never by `profile.id`. Create accounts with `accounts.register(ref, …)`; `upsert` alone makes an account no login can reach.
- Both bots share logic, not code paths: menu nodes and typed-input steps (`src/bot/menu.ts` and `src/bot/menu/`, `src/bot/flows.ts`) run on `MenuCtx`, and command texts are the `*Text` functions in `src/bot/commands.ts`. A change there reaches Telegram and Discord; keep grammY-specific code out of them.
- Everything speaks Finnish, English and Swedish. Bot texts go in `src/strings.ts`, `src/strings.en.ts` and `src/strings.sv.ts`, the website's in all three halves of its area in `web/src/lib/i18n/`; `S`/`D`/`T` are read when a text is built, never kept in a module-level constant (`languages.md`).
- All messages use `parse_mode: "HTML"`. Build text with `fmt()` from `src/lib/format.ts`, which escapes values. Use `raw()` only for HTML you built yourself.
- Use `ctx.kili.services.deps.now()` for time, not `Date.now()`, so tests can control the clock.
- Telegram updates are handled concurrently, one user's in order: never block on slow I/O, and never assume two handlers of the same user overlap (`telegram-bot.md`).
- Schema changes: append a new entry to `MIGRATIONS` in `src/db/migrations.ts`. Never edit an existing one. `migrate()` runs them with foreign keys off (and fails one that leaves new violations), so a migration may rebuild a table others reference (create the new one, copy, drop the old, rename) without cascading. A migration that must encrypt existing data is a function `(db, crypto)` instead of SQL (migration 57): `migrate()` then needs `crypto` (`openDatabase(path, crypto)`) and vacuums the file afterwards so no plaintext stays in free pages.
- SQL is typed by its text: `db.query("…")` of a fixed string gives its row type (`src/db/sqltypes.ts`, generated from the migrated schema by `scripts/sql-types.ts`), so don't cast its result unless the type is wider than you know it to be (a TEXT column with a few values, a `NOT NULL` in the WHERE). SQL with `${…}` in it or put together at run time gives `unknown` rows and needs a cast. A helper that takes SQL takes `SqlGiving<Row>`, not `string`.
- Body data (weight, height, gender) is stored encrypted as one value, `body_enc` in `users` and `calibration_observations` (`sealBody`/`openBody` in `src/db/body.ts`), and so is `pending.state`. Every encrypted column is listed in `SEALED` (`src/lib/sealed.ts`) with what its rows are known by; write and read it with `crypto.seal(column, row, value)` and `crypto.open(…)`, never copy a sealed value to another row or column in SQL, and never use `encrypt`/`decrypt` outside old migrations. `WRITES_FORMAT` there says which format is written: raise it only in a release after one that reads the new format. Nothing may filter, sort or group by body data in SQL; read it through the services. A new column that holds body data or other personal details nobody queries should be encrypted the same way.
- Never log a raw Bot API error or URL (they contain the token) or a Discord interaction token: log `describeError(e)` from `src/lib/redact.ts` (`ops.md`).
- The privacy texts in `src/strings.ts` describe what is stored, sent and shown. If you change data retention, the backup policy, the server's provider or location, what a platform stores, what goes to another service or who sees what, update them to match (`privacy-texts.md`).
- A suspended account must always be able to get and delete its data (`restrictions.md`).
- The website API takes the account from the session, never from the request, and the CSP forbids inline styles and scripts (`website-server.md`, `website-frontend.md`).
