# Bläkkiskili

Bläkkiskili estimates your blood alcohol concentration (‰) from the drinks you log. It runs as a Telegram bot, a Discord bot and a website (blakkiskili.party), which also opens as a Telegram Mini App, a Discord Activity and a Google Cast screen. One account works on all of them. Friends join groups (a Telegram chat, a Discord server or a group made on the website) to see each other's estimates, charts and the night's recap.

Bläkkiskili is a Bun + TypeScript project based on the original [BläkkisVuohi](https://gitlab.com/ultsi-projects/blakkisvuohi) by Joonas Ulmanen, which shuts down in November 2026. It is an independent project and isn't maintained by or affiliated with the original author. The BAC math is ported unchanged, so estimates match the old bot exactly (checked against the original code). Users can bring their history over from the old bot's `/data` export.

## Features

### Telegram bot

- `/start` menu (private chat):
  - **Juo:** presets (Miedot, Viinit, Shotit), custom drink, Alko search, favourites, mixed drinks made on the website (*Omat drinkit*, shown once there is one), late logging (*Jälkikellotus*), undo, quick buttons for the two latest drinks.
  - **Tilastoja:** consumption (alcohol and energy) over N days, the last 72 h (*Otinko*).
  - **Asetukset:** profile, chart name, visibility on screens, linked services, data export, deleting the account.
  - **Web:** the website as a Mini App, already signed in, and *Ryhmät*, the permilles of your web groups.
  - **Help.**
- Group commands: `/moro`, `/poistu`, `/promillet`, `/annokset`, `/stats [days]`, `/stats2 [days]`, `/web` (the group's page on the website).
- `/kuvaaja`: a chart image of everyone's estimated ‰ over the last hours plus a 12 h forecast, in a group or for yourself.
- `/yhteenveto`: the group's night for the morning after (noon to noon, Helsinki time): the night's chart, total drinks, the busiest hour and the drinks at least two had (when at least three drank).
- `/mittaus 0,45`: a breathalyzer reading next to the estimate (see Calibration below).
- **Inline mode** (`@blakkiskili_bot karhu`) searches the Alko catalogue as you type.
- Shortcuts kept from the old bot: `/juoma`, `/kalja033`, `/kalja05`, `/jalkikellotus`, `/laatta`, `/tunnus`, `/whoami`.
- `/data` gives the old bot's CSV format as a zip and `/tiedot` everything stored as a zip (pages to browse offline and JSON): a single-use link to the website's downloads, or the file itself when the website is off. `/tuo` imports CSVs, loose or zipped, from the old bot or from this one.
- `/moro` from someone without an account offers registration and joins the chat once it's done.

Every command of the original is here. Its runtime `/loglevel` admin command and New Relic monitoring were dropped on purpose.

### Discord bot

The same features as slash commands (Finnish names) and buttons, in DMs and on servers (`src/discord/`, on with `DISCORD_BOT_TOKEN` and `DISCORD_PUBLIC_KEY`). It shares the Telegram bot's menus and logic: views become Components V2 messages, typed input becomes modals, and inline search becomes autocomplete on `/juoma`. A server is a group of its own, made by the first `/moro` there. On a server only group listings, charts and the recap are public; everything else is visible to you alone. A member's apps menu has *Promillet* (their line of the listing), and with `DISCORD_USER_INSTALL` people can add the app to their own account and use their personal commands anywhere. Feature by feature: [docs/discord-parity.md](docs/discord-parity.md).

**Discord Activity** (`DISCORD_ACTIVITY`): the server's group's live screen inside a voice channel, where each person can also log drinks. The server's listings have a button that opens it.

### Website

A SvelteKit single-page app (`web/`) served by the bot's own process (`src/server/`), installable as a PWA:

- Home page with the estimate and chart, the drink log (*Päiväkirja*), logging (presets, catalogue, barcodes, favourites, backdated drinks up to a week), settings, data export and import, deleting the account.
- On phones a bottom tab bar; holding *Juo* opens an arc of quick drinks.
- **Mixed drinks** (*Omat drinkit*): a drink built from parts (Alko products or typed ones such as tonic) on *Lisää juoma*, saved and logged with one tap as one drink of its total alcohol and energy; the bots' Juo menu lists them too. Local accounts keep theirs in the browser.
- **Mornings after** (*Aamut*, `/hangovers`): optionally rate how the morning after a night felt. The home page asks once, the morning after a night with drinks (never by notification), and the page lists the last 30 days' nights with their drinks and peak estimate; with enough ratings it tells after what kind of nights the bad mornings usually came. Ratings are stored encrypted and shown only to the person; accounts only.
- **Groups**: Telegram and Discord groups show up here too. Web groups have roles (owner, admin, inviter, member) and are joined with a **pikakutsu**: a link and QR code that works for the time you choose (30 minutes to a year) or until it is ended. A group can have several, and the QR codes can be shown full screen, printed as a poster or a sheet of table cards (in one or more languages), shown on an event screen or downloaded for an event map. Its end and name can be changed without changing the code, and each invite counts how many joined with it.
- **Screens**: read-only live links for an event's big screen (members can show up as "Nimetön" or not at all), castable to a TV with **Google Cast** (`CAST_APP_ID`).
- **Calibration** (*Kalibrointi*, see below).
- **Last night, notice and event**: in the morning a group's page shows the night's numbers and chart, as `/yhteenveto`. In a web group the owner and admins can pin a notice (with bold, italic, links and lists; also on the screens, if chosen) and, with `GROUP_EVENTS=1` (off by default), give an event a start and an end: members can add it to their calendar, the screens count down to it for a day, and quick invites tell the time if so chosen; afterwards the group gets a recap without names (`/groups/<id>/event`), which its screens show for two hours. Screens and casts also count down to the New Year, and can make sounds (a clink for a drink, ticks for a countdown), off by default.
- **Year review** (*Vuosikatsaus*, `/year`): the year in drinks as full-screen cards that play like stories: drinks and standard drinks, nights and a calendar of them, days without drinks and the longest break, months, weekdays, the favourite kind of drink as a ring, the top five, the biggest night, the latest drink, energy, the change from last year and a drinker type, ending in a summary that shares as a picture drawn in the browser. Worked out when opened, never stored; no money and no ‰. The home page offers it January 1-14 for the year that just ended, until this browser has seen it; Asetukset always. A group with at least three members who logged drinks has one too (`/groups/<id>/year`, offered on its page January 1-14, and told of once in its Telegram chat on 1 January): the members' year together without names, with the most shared night and drink and a group type.
- Sign-in with Telegram, Discord, Google, Microsoft or a passkey, each on only when configured. Optionally **local accounts** (`LOCAL_ACCOUNTS`): no server account, data only in the browser, movable online later.
- **Telegram Mini App** at `/tg`: the website inside Telegram, signed in with the Telegram login, with Telegram's theme, back button and haptics. `t.me/<bot>?startapp=…` links open a page, and a pikakutsu can be shared to a Telegram chat.
- Link previews: a pikakutsu link shows the group, who invites and until when; other pages show the site's card.
- **Installing as an app**: after a few days of use the home page offers it once (Chromium's own install dialog, or the steps for Safari on iPhone, iPad and Mac and Firefox on Android); *Asetukset* offers it any time. Chromium's dialog shows the manifest's screenshots (`scripts/pwa-screenshots.ts`). An open app offers to reload when a deploy arrives. The admin page counts the accounts that use the installed app and the prompt's outcomes per day, without who.
- **Share to Bläkkiskili** (the installed app on Android): sharing an invite (a pikakutsu, a group page or the bot's Mini App link to one) opens it, and an Alko or Alkometriikka product link, a barcode number or a product's name opens *Lisää juoma* with that product, barcode or search.

### On every platform

- **Alko product search** in [Alkometriikka](https://alkometriikka.fi)'s catalogue (about 11,000 products, refreshed every 6 h, cached on disk):
  - Every package size of a drink is one entry: Jaloviina's eight bottle sizes become one "2 / 4 / 6 cl" choice, and Karhu offers its 33 cl and 50 cl cans. You pick the amount you drank, not the package.
  - The usual amounts are offered as plain amounts (33 cl, 16 cl, 75 cl, 4 cl), each showing the standard drinks and kcal it equals. *Muu määrä* takes any amount (`3`, `3 cl`, `0,5 l`, `250 ml`), and an amount at the end of a search (`jallu 3 cl`) gives one-tap results.
  - Results show energy and the Alko price of that amount; the product view adds maker, country, kcal/100 ml, the package price, the price per standard drink and a link to Alkometriikka.
  - Nicknames such as *jallu*, *kossu* and *lonkka* work. Search never posts drinks to groups.
- **Barcodes**: a barcode number or photo (Telegram), `/viivakoodi` (Discord) or the camera (website) opens the product. The catalogue's EAN column is checked first, then products added by users, then Alkometriikka's API Worker (`ALKOMETRIIKKA_API_URL`), which asks Alko. Only the barcode number is sent; photos are decoded locally (zxing-wasm on the server, `BarcodeDetector` or zxing-wasm in the browser) and not stored. For barcodes Alko doesn't know (grocery-store beers and the like), any user can add the product (kind, name, size, ABV, optional kcal). It is stored only in our database, opens for everyone who scans the barcode, can be edited by its adder and admins, and others can report errors in it.
- **Energy (kcal):** catalogue drinks use Alko's *Energia kcal/100 ml*, presets a typical value (the median of comparable Alko products, see [`src/lib/catalog.ts`](src/lib/catalog.ts)). Custom drinks and drinks imported from the old bot have none. The current evening's total (drinks with no pause of 6 h or more) and each period's total say how many drinks had no data.
- **Calibration:** breathalyzer readings next to the estimate at the same moment, with statistics on how the estimate compares. With enough readings from at least two evenings, an opt-in **personal model** fits two numbers (a dose factor and the burn rate) to them; it takes effect only from the moment it is chosen. Readings are never shown to groups, screens or admins.
- **Languages:** the bots and the website speak Finnish, English or Swedish: Finnish at first, changeable in the settings (the account keeps one language for both). Groups and public server messages are always Finnish.
- **Notifications** (announcements, inactivity warnings, admin messages) try Telegram, then a Discord DM, then Web Push.
- **Admins** (`ADMIN_IDS`): `/admin_stats` in the bots, and on the website `/admin`: numbers, user-added products and their error reports, verifying product adders, and restricting accounts.

**Announcements:** add an entry to [`src/announcements.ts`](src/announcements.ts) and deploy. Every existing user sees it once, the next time they use a bot or the website. People who register later never see older ones. With `push: true` it is also sent right away: by Telegram, else Discord DM, else a browser notification.

## Running

Requires [Bun](https://bun.sh) ≥ 1.5.

```sh
bun install
cp .env.example .env          # set BOT_TOKEN and APP_SECRET (openssl rand -base64 48)
bun run dev                   # long polling, restarts on file changes
bun test --parallel           # unit + end-to-end tests (fake Telegram and Discord APIs)
bun check                     # type check
```

Everything beyond the Telegram bot is off until configured; `.env.example` lists the variables, and [deploy/RUNBOOK.md](deploy/RUNBOOK.md) the setup of each (website §7, Discord bot §9, Activity §10, Google Cast §11, Mini App §12).

### Website (development)

The website is off unless `WEB_ENABLED=1`.

```sh
bun run web:build             # build web/ into web/build (installs web/ dependencies)
bun run web:demo              # try the UI with a throwaway database and a demo user, no Telegram needed
bun run web:check             # type-check the app
```

With the real dev bot: set `WEB_ENABLED=1` and `WEB_ORIGIN=http://localhost:8081` in `.env`, run `bun run dev`, send the bot `/web` and open the link it gives (it is shown as text because Telegram does not link `localhost`). For hot reload run `bun run web:dev` (port 5173, forwards `/api` to the bot) and use `WEB_ORIGIN=http://localhost:5173`. Telegram's login button only works on the registered domain; locally use `/web`.

### Discord commands

The bot registers its slash commands on start. `bun run scripts/discord-commands.ts` does it by hand (a bulk overwrite), `--print` only prints them.

### Production (VPS, Docker)

Follow **[deploy/RUNBOOK.md](deploy/RUNBOOK.md)**. It covers secrets, the server ([cloud-init](deploy/cloud-init.yml)), off-site backups, the restore drill, incident response and each optional feature. In short:

```sh
cp .env.example .env && cp backup.env.example backup.env && chmod 600 .env backup.env   # fill in
mkdir -m 700 data backups && sudo chown 1000:1000 data backups
docker compose up -d --build
```

By default the bot uses long polling, so it needs no public URL or open ports; the website is reached through a Cloudflare Tunnel (RUNBOOK §7). For webhooks, set:
- `BOT_MODE=webhook`
- `WEBHOOK_URL=https://your.host/telegram`
- `WEBHOOK_SECRET`

Then expose port 8080 on localhost behind a TLS reverse proxy. `GET /healthz` returns `ok`.

### BotFather settings

Set these once for the bot (and for your dev bot):
- `/setinline`: turn inline mode on, with the placeholder `Hae Alkon valikoimasta…`.
- `/setinlinefeedback`: set to **Enabled**. Without it, Telegram doesn't tell the bot which result was picked, so nothing gets logged. The bot detects this and tells the user to use the menu search instead.
- With the website: `/setdomain` (Telegram login) and the Mini App (RUNBOOK §7 and §12).

Without inline mode, the 🔎 button in the Juo menu falls back to typed search automatically. To turn search off entirely, set `ALKOMETRIIKKA_URL=` (empty).

## Migrating users from the old bot

1. Before the old bot shuts down, everyone runs `/data` in the **old** bot and saves the three files.
2. In the new bot, they run `/tuo`, accept the terms and send `user.csv`, `drinks.csv` and `groups.csv`, in any order. The website's settings take the same files.
3. Each row's `userid` must equal `sha256(sender's Telegram id)`. That's how the old bot stored IDs, so a file only imports into the account that downloaded it. An account without a Telegram login can't import them.
4. Drinks are de-duplicated, so importing twice is harmless.
5. `groups.csv` memberships are remembered as old-format group hashes. The first time someone uses a command in that group with the new bot, those members are added automatically, so nobody has to `/moro` again. The file only proves who uploaded it, not that they are in the group, so each member is first checked with Telegram (`getChatMember`); people who aren't in the chat are dropped (`src/bot/groupmembers.ts`).

## Privacy and security

Data minimisation was the reason the original bot was shut down, so:

- Platform user IDs (Telegram, Discord, Google, Microsoft, passkeys), chat IDs and Discord server IDs are stored only as HMAC-SHA256 under a key derived from `APP_SECRET`. The old bot used unsalted sha256, which can be reversed by brute force.
- Names are encrypted with AES-256-GCM, and so is each Telegram and Discord login's user ID, kept so the bots can message the person (inactivity warnings, notifications).
- What is stored: name and the platform names (Telegram, Discord) used in groups and charts, weight, height, gender, drinks (amount, description, time, estimated energy, and for catalogue drinks the Alko product number), favourites, mixed drinks (name and parts encrypted), morning ratings (encrypted), group memberships and roles, breathalyzer readings and the personal model's history if used (both encrypted), and products the person added. No message contents: the Telegram bot only receives commands in groups (privacy mode), and the Discord bot only interactions.
- Groups see each member's estimate and drinks counts; the recap names the drinks at least two had, by how many had them, without saying who. A Discord server never sees an account's Telegram name, nor a Telegram chat its Discord name.
- Deleting the account (*Asetukset → Poista tunnus*, or on the website) removes everything immediately.
- **Inactive accounts are deleted** after `INACTIVE_DELETE_DAYS` (default 730, about 24 months). The user is warned `INACTIVE_WARN_DAYS` (default 30) days before, by Telegram, Discord DM or Web Push, and any use cancels it. An account no channel can reach is treated as warned and deleted after the notice period. A job runs every 6 hours.
  - The notice period is always respected, even if warnings go out late.
  - Network errors are retried on the next run.
  - The terms and privacy texts state the rule automatically. `0` keeps accounts forever and removes the sentence.
- Typed-input state lives in a `pending` table, per login, and expires after 24 h.
- **Restrictions:** admins can suspend an account or bar it from adding products or reports. A suspended person can still export and delete their data. No reason is stored.
- **Backups:**
  - Every hour the bot writes a consistent snapshot of the database (`VACUUM INTO`, integrity-checked, mode 600).
  - The `backup` service uses restic to ship it off-site, encrypted client-side, keeping every one for 43 to 86 days. It never deletes anything younger, so the storage can be set to refuse it.
  - It optionally pings a dead-man's switch, and failures are DMed to `ADMIN_IDS`.
  - The backup service has its own credentials file (`backup.env`) and never sees `APP_SECRET`.
- **Containers:** read-only root filesystem, all capabilities dropped, `no-new-privileges`, non-root user, memory and process limits, and log rotation. The process umask is 077.
- **Bots:** 30 updates per minute per user, with an automatic cooldown for repeated floods. Bot tokens and Discord interaction tokens are masked in all logs.

**Website:**

- **Sign-in:** Telegram's login page (a redirect to oauth.telegram.org, not the widget script, which needs `eval`) or a single-use `/web` link from a bot, both with the token in the URL fragment so it never reaches a log. Discord uses OAuth2 with PKCE and the `identify` scope; Google and Microsoft use OpenID Connect's code flow with PKCE (state, nonce and verifier kept on the server; signature, issuer, audience and nonce checked; only an HMAC of `sub` is stored, never the email); passkeys use WebAuthn (discoverable, user verification required). The Mini App signs in with Telegram's signed launch data, the Discord Activity with Discord's own code exchange. A login without an account goes to a sign-up form. Logins are added and removed in Settings; accounts are never merged, and the last working login can't be removed.
- **Sessions** are random tokens in an HttpOnly cookie; only their HMAC is stored, and they expire after 30 idle days. "Sign out everywhere" ends every session of the account, deletes its API tokens and closes its open live pages.
- **API tokens** (Settings) let a person's own scripts read their estimate, or their drinks, favourites and mixes too, and log drinks (by barcode as well), change favourites or add products for unknown barcodes if the person allowed it, at `/api/v1` ([docs/api.md](docs/api.md)): never changing or deleting anything else, hash stored, expiring in at most a year, ten per account, and no use on any other route.
- **Local accounts:** profile, drinks and favourites stay in the browser's IndexedDB (`web/src/lib/local/`); the estimate and charts are computed there with the bot's own `src/lib` code, so the numbers are the same. Only catalogue searches reach the server, without anything about the person. "Siirrä tiedot verkkoon" moves the data to an account and deletes the local copy.
- **Groups:** joining a Telegram or Discord group on the website needs the platform to confirm you are in that chat or server; until then the group looks the same as one that doesn't exist. A pikakutsu is started only by a web group's owner, admins and inviters, and joining needs an account.
- **Screens** are read-only links (hash stored, expiring in at most 7 days, revocable, revoked when their creator leaves the group); the token is exchanged for a cookie, or sent as a Bearer header from the Activity and Cast, so it is never in a request URL.
- **Admin:** an account with a login listed in `ADMIN_IDS`. The admin API answers 404 to everyone else.
- **Requests:** writes need the site's own `Origin` and a custom header; every API call takes the account from the session, never from the request. The Content-Security-Policy allows no inline styles and only the one hashed bootstrap script; only the Cast pages may load Google's scripts, and only `/tg` and the Activity's page may be framed (by Telegram and Discord), and the Cast sender by the site itself. Images from Alko, Telegram and Discord are fetched by the server, so browsers never contact those hosts.
- **Rate limits:** sign-in 60 per minute and sign-up 60 per hour per address (250 more for those on their way to a pikakutsu, as a whole event may share an address), other calls 120 per minute per account, at most 5 live streams per account or screen link.
- The server is reached only through a Cloudflare Tunnel; see `deploy/RUNBOOK.md` §7.

## Several platforms, one account

An account (`users`) is the person: body data, drinks, groups. Each login is a row in `identities` (HMAC of the platform user ID → account), at most one per platform. Accounts made before this have their Telegram HMAC as their id. New ones get a random id, so an account doesn't depend on any one login.

On the website, logins are added in Settings. Between the bots (on with `ACCOUNT_LINKING=1`): *Asetukset → Yhdistetyt palvelut → Luo yhdistämiskoodi* gives a one-time code (10 min, stored as an HMAC), and `/yhdista KOODI` on the other bot adds that login to the account. Accounts are never merged. A login that already has an account, or a second login on a platform the account already uses, is refused.

Groups are keyed by platform: a Telegram chat, a Discord server or a web group. Each group shows its members by their names on that platform. `/data` and `/tuo` stay Telegram-shaped: the CSV `userid` is the legacy sha256 of the Telegram ID.

## Code layout

```
src/index.ts          entry point: config, DB, bots, website, jobs
src/config.ts         environment variables
src/db/index.ts       opens the SQLite database and runs the migrations (PRAGMA user_version)
src/db/migrations.ts  SQLite schema, as an append-only list of migrations
src/lib/              pure code: alcomath (BAC), calibration, units, catalogue servings, charts, CSV, ids/crypto, formatting
src/services/         domain logic, no platform dependency (accounts, identities, drinks, groups, products, screens, calibration…)
src/bot/              Telegram bot (grammY): menu nodes and typed-input flows shared with Discord, commands
src/discord/          Discord bot: interactions, embeds and modals over the shared menus
src/server/           website server: static files and headers, JSON API (api/*.ts), sign-in, live streams, link previews
src/strings.ts        all user-facing texts (Finnish, Telegram HTML), incl. help, terms and privacy
src/strings.en.ts     the English texts (same keys); src/strings.sv.ts the Swedish ones; src/i18n.ts picks the language per update or request
shared/               types and code shared with the website (API types, chart colours, startapp links)
web/                  the website (SvelteKit SPA): pages, Mini App, Activity, Cast receiver, local accounts
scripts/              Discord command registration, calibration simulation, benchmarks, web demo, VAPID keys
deploy/               runbook, cloud-init, deploy and backup scripts, auto-deploy timer, Mini App images
test/                 bun test, including end-to-end tests against fake Telegram and Discord APIs
```

## License

GPL-3.0-or-later. Derived from BläkkisVuohi © 2017 Joonas Ulmanen (GPL-3.0-or-later); see [LICENSE](LICENSE). Keep the license and the copyright notices.

Running the bot on your own server doesn't oblige you to publish the source; plain GPL only requires that when you give copies of the program to others. Publishing it anyway is good practice. Set `SOURCE_URL` so `/about` links to it.
