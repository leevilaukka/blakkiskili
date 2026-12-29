---
paths:
  - "src/i18n.ts"
  - "src/strings.ts"
  - "src/strings.en.ts"
  - "src/strings.sv.ts"
  - "src/bot/language.ts"
  - "test/i18n.test.ts"
  - "test/web-i18n.test.ts"
  - "web/src/lib/i18n.svelte.ts"
  - "web/src/lib/i18n/**"
  - "web/texts-by-page.ts"
---

# Languages: Finnish, English and Swedish

The bots, the website, the Mini App, the Discord Activity and the Cast receiver speak Finnish (`fi`, the source), English (`en`) and Swedish (`sv`, Finland's Swedish register, informal *du*; `Intl` locale `sv-FI`). `LOCALES` and `INTL_LOCALES` are in `src/i18n.ts`.

Adding a language touches: `Locale` (`shared/api.ts`), `LOCALES`/`isLocale`/`platformLocale`/`INTL_LOCALES`, a `localized` table per bot text file, the command descriptions, `users.locale`'s CHECK (a migration that rebuilds `users`: migration 42 added `sv`), the site's `messages(fi, en, sv)` areas, the link-preview texts (`og.ts`, `ogimage.ts`) and the tests.

## The bots' texts

- `S`, `D` and `PLATFORM_NAMES` (`src/strings.ts`) are `localized({ fi, en, sv })` proxies (`src/i18n.ts`): each read picks the table of the language in force. The Finnish table (`FI`, `D_FI`) is the source and defines the type (`Strings = Widen<typeof FI>`); the English one is `src/strings.en.ts` and the Swedish `src/strings.sv.ts`, which must have every key. `STRINGS`/`DISCORD_STRINGS` give a fixed language's table.
- Read `S.x` when the text is built, never into a module-level constant: that would freeze Finnish. A text one language needs to recognise in both (e.g. late entries' description in `recentUnique`) uses `LOCALES.map(l => STRINGS[l]…)`.
- `test/i18n.test.ts` checks the tables have the same keys, placeholders, tags and line counts, that every text is valid Telegram HTML, and that English has no Finnish letters outside its allow list. Add a text to all three files.
- Command descriptions: `fi`/`en`/`sv` on `CommandDef` and `description`/`en`/`sv` on Discord commands and options. Finnish is the default list on both, so existing users saw no change: Telegram's `language_code: "en"` and `"sv"` and Discord's `en-US`/`en-GB` and `sv-SE` get theirs (`publishCommandMenus`, `describedIn`; `test/commandmenus.test.ts`). Other languages get Finnish. On Telegram a person whose account language differs from what their Telegram language shows gets their private chat's own list (`src/bot/personalmenus.ts`: after each private update, and at once when chosen on the site through `WebAppOptions.telegramMenu`; in memory per run, so the first update of a run sets or removes it once). The privacy text says so. Command names stay Finnish on both; the *Promillet* member command gets English and Swedish `name_localizations`.
- Chart images take their words from `chartLabels()` (`src/chartimage.ts`); `src/lib/chart.ts` defaults to Finnish.
- Drink descriptions are stored in the language they were logged in. The presets named in words have `nameEn` and `nameSv` (`presetName` in `src/lib/catalog.ts`, which falls back to the Finnish name; `PresetItem.nameEn`/`nameSv` for the site, `presetLabel` in `i18n.svelte.ts`), and the Finnish group recap counts them as the Finnish ones (`FINNISH_PRESET_NAMES` in `SHORTCUT_NAMES`, `src/lib/recap.ts`). A custom drink is `S.juo.oma.description`; a local account names both the same way (`logDrink`'s `locale` in `web/src/lib/local/core.ts`).
- Announcements may carry `textEn` and `textSv`; without one, that language gets the Finnish `text` (`announcementIn`).
- Calibrate's algorithm descriptions have `descriptionEn` and `descriptionSv` (`algorithmDescription` in `src/lib/bac.ts`).

## Which language (server)

- Each update runs inside `withLocale(locale, …)` (AsyncLocalStorage): Telegram's middleware in `src/bot/index.ts`, Discord's `handle` in `src/discord/bot.ts` (and the queued command task, re-entered with the same language).
- In a group everyone reads the answer, so it is Finnish (`DEFAULT_LOCALE`): any Telegram chat that isn't private, a public answer on a Discord server (`isPublic`), a press on a public message there.
- Registration offers the choice: its first screen (`registerStartView`, node `r:l`; Discord's `/tunnus` shows it before the form, which has no room for a sixth field) and the site's sign-up form.
- Otherwise `personalLocale`: the account's `users.locale` (migration 36; set at registration and from *Asetukset → Kieli*, node `kl`, or the site's Settings), then a choice made before registering (in memory for a day, `rememberLanguage`), then Finnish. The platform's language (`language_code`, Discord `locale`) doesn't decide; `platformLocale` is only for the flood warning, sent before the account is read.
- The website's signed-in requests run in the account's language (the `user` guard in `src/server/api/guards.ts`), and so do the Activity's drink requests (`activitydrinks.ts`): a preset logged there is saved by its name in it, and `S` read there (research consent text) comes in it.
- Outside that (jobs) it is Finnish unless you wrap the work in `withLocale(accounts.localeOf(id), …)`, as notifications to one account do (inactivity warnings, announcements, admin restriction and verification notices). Admin alerts are always Finnish.
- Help, terms and privacy: the bots send them in the person's language; the site asks `/api/docs/:page?lang=fi|en|sv` (`docsByLocale` in `src/bot/context.ts` builds both). The English and Swedish terms say the Finnish version is the one that applies.

## The website's texts

- Which language: the account's (`Me.locale`) once signed in; before that this browser's choice (`kili-lang`, Settings or a signed-in account's saved by the layout: a choice always wins over an address), then an address's `?lang=fi|en|sv`, then Finnish (not the browser's languages). `?lang=` (search results, the server's `hreflang` addresses, `link-previews.md`) is taken after every navigation by the layout (`takeUrlLocale`), kept for the tab only (`kili-lang-tab` in sessionStorage; choosing a language clears it) and taken off the address with a `goto` that replaces it.

- `T.area.key` from `#lib/i18n.svelte.ts`, reactive: read it in markup or `$derived`, never into a constant at the top of a script (it would not follow a switch). `fill(text, { name })` fills `{name}`; `around(text, "name")` splits a text at one placeholder so markup or a value goes between (use it instead of putting a user's value into `{@html}`). `intlLocale()` is the locale for `Intl` and `toLocale*String` (`fi-FI`, `en-GB`, `sv-FI`); `#lib/format.ts` and `#lib/ui/fidate.ts` already follow it.
- The texts are per area in `web/src/lib/i18n/<area>.ts`, `export default messages(fi, en, sv)`, listed in `i18n/index.ts`: Finnish defines the shape, English and Swedish must match (the type checker). The admin area reuses the English texts for Swedish (`messages(fi, en, en)`): only the maintainers see it. Plurals are functions `(n: number) => string`. Keys ending `_html` hold our own markup only and go to `{@html}`.
- **A page loads only the areas it reads.** In a build (`web/texts-by-page.ts`, a Vite plugin) each module that has `T.area` imports that area's file, in all three languages, instead of all of them hanging off `i18n/index.ts`; `vite dev` and the tests use `index.ts` as it is. So `T` may only be used as `T.area…`: `T[area]`, `const { home } = T` or passing `T` on stops the build. One text read in the layout or on the home page brings its whole area to every first visit: put such a text in `layout` or `home` (page titles the menu shows are in `T.layout.nav`), not in the area of the page it is about.
- `test/web-i18n.test.ts` checks English and Swedish have the same keys, placeholders, list lengths and function arities as Finnish, that markup is only in `_html` keys with the same tags, and that English has no ä/ö outside its allow list (Swedish has its own).
- Which language: signed in, the account's `Me.locale` (the layout applies it; Settings → Kieli · Language saves it with `PATCH /api/me`); signed out, this browser's choice (`kili-lang` in localStorage, the links to the other languages at the top of the sign-in card and of an invite's page, `#lib/components/ui/LanguageLinks.svelte`) otherwise Finnish. A sign-up sends the language on screen (`SignupRequest.locale`). `<html lang>` follows it. Local accounts have no `locale` and keep this browser's.
- The Cast receiver's is chosen on the sender page, by default the sender's (`cast.md`).
- The admin page has Finnish and English (area `admin`; Swedish shows the English); `admin-export.ts` reads that area's `export` directly (not `T`, so bun's tests can import it) and takes the locale, so the CSV and Excel come in the language on screen. Admin alerts from the bots stay Finnish.
- Stay Finnish: link previews and `app.html`'s meta (`link-previews.md`), the manifest (its name, description and shortcuts are one static file), names the server makes for screens ("Nimetön n", "Ryhmä"), Alko's product data and drinks people added.
