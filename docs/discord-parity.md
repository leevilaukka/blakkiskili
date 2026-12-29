# Telegram → Discord feature parity

Every feature of the Telegram bot and what the Discord bot (`src/discord/`) does instead. Built
from the code: `COMMANDS` in `src/bot/commands.ts`, `NODES` in `src/bot/menu.ts` (from `src/bot/menu/`), the typed-input
steps in `src/bot/flows.ts` (`PendingState` in `src/services/pending.ts`), and the other handlers in
`src/bot/`.

Status: **ported** (same behaviour, same shared code), **adapted** (same result, Discord's own way
of doing it), **not applicable** (with the reason).

## How the two bots share code

- Menus: the Discord bot renders the same `View`s as Telegram (`menu.ts`) as Components V2
  messages (`src/discord/components.ts`): one container holding the text (Telegram HTML converted to
  Discord markdown, `src/discord/markdown.ts`), a product's photo beside it, a chart as a picture,
  files as files, and the keyboard as buttons whose `custom_id` is the same callback data
  (`m:<node>[:<arg>]`). Views with more than five rows fold their one-button rows into a select
  menu. A message sent before Components V2 keeps its embed when its buttons update it.
- Typed input: Telegram's `Pending` state is replaced by **modals**. A button whose node asks for
  typed input opens a modal; its fields go through the same `flowStep` (`flows.ts`) one by one, so
  validation and saving are shared. A step Telegram asks with buttons can be a field of the modal
  (registration's gender as a choice, the terms as a checkbox under their text): its value presses
  the same node as the button (`presses` in `forms.ts`). "Tallenna" of the backdated drinks stays a
  button.
- Language: both bots pick it the same way (`personalLocale`, groups Finnish), Discord from the
  interaction's `locale`, Telegram from `language_code`. Command names stay Finnish; descriptions
  are English by default with Finnish localizations.
- Platform bits the menus need (who the sender is, admin, notifying admins, legacy export) come
  from `ctx.kili.platform` (`PlatformHooks` in `src/bot/context.ts`).

## Commands (`COMMANDS` in `src/bot/commands.ts`)

Scopes: Telegram's private-only commands work anywhere on Discord because on a server replies
are **ephemeral** (only the person sees them). Group listings (`/promillet`, `/annokset`, `/kuvaaja`, `/yhteenveto`,
`/stats`, `/stats2` in a server) and a `/moro` that joins are the only public replies, as they are public in
Telegram groups. In the bot's DM, replies are ordinary messages that stay in the chat, as the
Telegram bot's private replies do (ephemeral ones there would vanish on reload).

| Telegram | Discord | Status | Notes |
|---|---|---|---|
| `/start` (+ deep links `juo`, `tunnus`) | `/start` | adapted | Opens the same menu tree. Deep links come from Telegram's inline mode, which Discord replaces with autocomplete, so they aren't needed. |
| `/promillet` | `/promillet` | ported | DM: personal summary. Server: the server's group's listing (public). |
| `/annokset` | `/annokset` | ported | As above. |
| `/kuvaaja` (+ ‹ › pages) | `/kuvaaja` | ported | Same SVG (`chart.ts`) rendered to PNG (`render.ts`), sent as an attachment shown in the message; ‹ › buttons swap the attachment. Same colours. |
| `/moro` | `/moro` | ported | Joins the server's group, made on the first `/moro` like a Telegram chat's (`Groups.joinDiscord`, kind `discord`, named after the server). Telegram's registration button that joins the chat afterwards isn't ported: register first, then `/moro`. |
| `/poistu` | `/poistu` | ported | Leaves the server's group; the leaver's screen links of it are revoked (`Groups.leaveGroup`). The group stays, as a Telegram chat's does. |
| `/nimeton` | `/nimeton` | ported | Same view (per group: by name, "Nimetön" or not at all on screens). |
| `/yhteenveto` | `/yhteenveto` | ported | Server only, public. Same text and chart (`nightRecap` in `commands.ts`, `src/lib/recap.ts`); the chart goes into the message. |
| `/stats [päivät]` | `/stats paivat:` | ported | Integer option instead of a typed argument. |
| `/stats2 [päivät]` | `/stats2 paivat:` | ported | |
| `/juoma` | `/juoma [tuote:] [maara:]` | adapted | No options: the Juo menu. `tuote` autocompletes from the Alko catalogue (replaces inline mode); picking a serving logs it. |
| `/kalja033` | `/kalja033` | ported | |
| `/kalja05` | `/kalja05` | ported | |
| `/jalkikellotus` | `/jalkikellotus` | adapted | A modal (hours + drinks) instead of two typed messages; then the same "Tallenna" button. |
| `/laatta` | `/laatta` | ported | |
| `/tunnus` | `/tunnus` | adapted | One modal: weight, height, gender (a choice) and the terms, in full, with a checkbox. The gender and terms go through the same nodes as Telegram's buttons (`r:g`, `r:t`). |
| `/tuo` | `/tuo tiedosto:` | adapted | One CSV per command as an attachment (like the website). Needs a Telegram login on the account: the original bot's files are tied to a Telegram id (`no_telegram` otherwise, as on the website). |
| `/data` | `/data` | adapted | CSV files as attachments; needs a Telegram login on the account (`no_telegram` otherwise). |
| `/tiedot` | `/tiedot` | ported | The GDPR zip as an attachment. |
| `/yhdista KOODI` | `/yhdista koodi:` | ported | Links this Discord login to an existing account (e.g. a Telegram one). Only with `ACCOUNT_LINKING`, like Telegram. |
| `/web` | `/web` | ported | DM: a single-use sign-in link. Server: the server's group's page. |
| `/mittaus [lukema / oma / kokeile / oletus]` | `/mittaus [lukema:]` | ported | Same parser (`parseReadingText`) and service. |
| `/whoami` | `/whoami` | ported | |
| `/help` | `/help` | ported | |
| `/komennot` | `/komennot` | ported | Lists the Discord commands. |
| `/terms` | `/terms` | ported | |
| `/about` | `/about` | ported | |
| `/admin_kuvaaja` | `/admin kuvaaja` | ported | Subcommand; admin check as below. |
| `/admin_stats` | `/admin stats` | ported | |
| — | `/viivakoodi [numero:] [kuva:]` | adapted | Replaces typed barcode digits and barcode photos (see Barcodes). Without options it opens a modal with both: the number, or a photo upload. |

## Menu nodes (`NODES` in `src/bot/menu.ts`)

All nodes are rendered by the same handlers. The ones that ask for typed input open a modal on
Discord (marked *modal*).

| Node | What | Discord |
|---|---|---|
| `s` | start view | ported |
| `j` | Juo | ported |
| `jc:<cat>` | drink category | ported |
| `d:<preset>` | log a preset | ported |
| `jl:<id>` | log a recent drink again | ported |
| `jf`, `jfv`, `jfl`, `jfa`, `jfr` | favourites | ported |
| `jm`, `jml` | mixed drinks (made on the website), logged with a tap | ported |
| `jh` | typed product search | *modal* (search text), then the same results view; refining opens it again |
| `p:<id>` | product | ported |
| `ps:<id>:<key>` | log a serving | ported |
| `pc:<id>` | custom amount | *modal* (amount) → `flowStep` `productAmount` |
| `bn:<ean>` | add/edit a user-added product: kind | ported |
| `bk:<ean>:<kind>` | name, size + ABV, energy | *modal* with three fields → `flowStep` `customProduct` steps in order |
| `bs` | skip energy | not needed: the energy field of the modal is optional (empty = skip, the same as `bs`) |
| `bd`, `bdy` | delete a user-added product | ported |
| `br:<ean>` | report an error | *modal* (message) → `flowStep` `productReport` |
| `jo` | custom drink | *modal* (`33 4.7`) → `flowStep` `customDrink` |
| `jk` | backdated drinks | *modal* (hours, drinks) → `flowStep` `late`, then the same `jks` button |
| `jks` | save backdated drinks | ported |
| `ju`, `juy` | undo the last drink | ported |
| `w` | Web: opens the site, and Ryhmät | ported; the site is a plain link instead of the Mini App |
| `g[:id]` | Web → Ryhmät: the account's web groups and their `/promillet` listing | ported; the page's button is a plain link, as there is no Mini App |
| `t`, `tk[:n]`, `to` | statistics | ported (typed day count: `/stats paivat:`) |
| `a` | settings | ported |
| `am` | profile | ported |
| `amw`, `amh` | weight, height | *modal* → `flowStep` `editWeight` / `editHeight` |
| `amg[:m/f]` | gender | ported |
| `amn` | update name | ported: takes the Discord username and display name; on an account with a Telegram login it says the account's name follows Telegram and servers show the Discord name |
| `amk[:f/u]` | chart name | ported: shows the Discord names to choose between |
| `ax` | download data (CSV) | adapted: as `/data` |
| `an`, `ant:<id>` | anonymity on screens | ported |
| `al`, `alc`, `alu`, `aluy` | linked platforms | ported |
| `ad`, `ad1`, `ad2` | delete account | ported |
| `r` | register | *modal* (weight, height, gender, terms) |
| `r:g`, `r:t` | gender, terms | ported: pressed by the registration modal's choice and checkbox |
| `i`, `i:y` | import | adapted: `/tuo tiedosto:` (see `/tuo`) |
| `h`, `hg`, `hp`, `hf`, `hfj`, `hfr`, `hfk`, `hu` | help and what's new | ported |

## Typed input (`src/bot/flows.ts`, `PendingState`)

| Kind | Discord |
|---|---|
| `register` | one modal (weight, height, gender, terms); the gender and terms fields press `r:g` and `r:t`, which move the `Pending` state exactly as Telegram's buttons do |
| `customDrink` | modal |
| `late` | modal; the collected drinks wait in `Pending` for the `jks` button, as on Telegram |
| `editWeight`, `editHeight` | modal |
| `consumptionDays` | not needed: day buttons and `/stats paivat:` |
| `productSearch` | modal, and `/juoma tuote:` with free text |
| `productAmount` | modal |
| `customProduct` | one modal with name, size + ABV, energy |
| `productReport` | modal |
| `import` | `/tuo tiedosto:` (attachment) |

## Other handlers

| Telegram | Discord | Status | Notes |
|---|---|---|---|
| Inline mode (`inline.ts`): as-you-type search, `chosen_inline_result` logs | autocomplete on `/juoma tuote:` | adapted | Same ranking (`products.search` with recent products first, user-added products included; recent products when empty). A choice with an amount logs at once; a product opens its servings. Suggestions are text only (Discord has no thumbnails there), so the product's photo shows beside its servings' text instead (`View.thumbnail`, the same Alko URL as the inline thumbnails, fetched by Discord's servers). |
| Inline "feedback off" warning | — | not applicable | Discord always delivers the chosen value with the command. |
| Free text in private = product search (`searchFromText`) | `/juoma tuote:` with any text | adapted | Discord bots without the privileged Message Content intent don't see messages. |
| Typed barcode digits (`barcodeFromText`) | `/viivakoodi numero:`, or its modal | adapted | Same `barcodeView`: catalogue EAN → user-added products → Alkometriikka Worker. |
| Barcode photo (`barcode.ts`) | `/viivakoodi kuva:` (attachment), or the modal's upload | adapted | Same zxing decoder; download is injectable for tests (`DiscordBotOptions.barcodeIO`). |
| User-added products, edit/delete/report | same nodes | ported | Admin reports go to admins on both platforms (`notifyAdmins`). |
| Favourites | same nodes | ported | |
| Omat drinkit (mixed drinks) | same nodes; made and edited only on the website | ported | |
| Backdated drinks | `jk` modal | ported | (The website's `at` field is web-only on both bots.) |
| Groups: `/moro` in a chat creates/joins the chat's group | `/moro` in a server creates/joins the server's group | ported | Id `Crypto.guildKey(server id)`, the server id kept encrypted (`guild_enc`) for the membership checks. On the website it is view-and-leave like a Telegram group: no owner, invites or jams. Someone who is in the server but hasn't said `/moro` can join its group from the group's page (`GroupJoin`, `GET`/`POST /api/groups/:group/join`): `DiscordApi.guildMember` is asked first. |
| `adoptLegacyMembers` (imported `groups.csv`) | — | not applicable | Imported memberships are Telegram chat ids (sha256); no Discord server can match them. |
| `left_chat_member`, `chat_member` updates | on-demand check | adapted | No gateway: `GET /guilds/{id}/members/{user}` when the group is shown or counted; people who left are taken out (cached 5 min). |
| `rememberChat` (group photo on the website and screens) | the server icon (`GuildIcons`) | ported | The stored server id is asked for the icon (`DiscordApi.guildIcon`); shown on the group list, group page and screen links. The Activity doesn't show it (its `<img>` can't send the token). |
| `/web` in a group: group page | `/web` in a server | ported | |
| Announcements in private on next use (`announcement_seen`) | follow-up on the next interaction, only for the person | adapted | Marked seen per announcement, as on Telegram. |
| `push: true` announcements (`notifyAccount`) | DM | ported | Order: Telegram → Discord DM → Web Push (`src/bot/announcements.ts`). |
| Inactivity warning DM (`inactivity.ts`, `notifyAccount`) | DM | ported | Order: Telegram → Discord DM → Web Push. Closed DMs count as undeliverable, like a blocked bot. |
| Admin alerts (`createAdminAlerts`) | DM | ported | Sent to Telegram admins and Discord admins (`ADMIN_IDS` entries `discord:<id>`). |
| `notifyAdmins` | DM | ported | Same composite on both bots and the website. |
| `messageAccount` | DM | ported | Telegram first, then Discord. |
| `limitNotice` | shared | ported | |
| Admin check (`ADMIN_IDS`) | same rule as the website | adapted | The account must have an admin login (a Telegram id in `ADMIN_IDS`, or `discord:<id>`), and the Discord login is the one the interaction came from. |
| Command usage stats (`command_usage`) | same table | ported | Same command names, still only totals per command. |
| Rate limit (`ratelimit.ts`) | same limiter per Discord user | ported | With the same cooldowns for repeat floods (`BOT_ESCALATION`); Discord answers every interaction, so each one in a cooldown gets the notice. |
| Suspended account (restriction `all`): middleware in `index.ts` | check in `handle()` before anything is deferred | ported | Same exempt commands and nodes (`src/bot/restricted.ts`); everything else is answered at once with `suspendedView`, autocomplete with nothing, modals refused. Telegram stays silent in groups; Discord answers ephemerally. |
| One user's updates in order (`sequentialize`) | per-user queue | ported | Interactions are acknowledged at once (deferred) and handled in order per user. |
| Account name kept fresh on every update | login names kept fresh on every interaction | adapted | The Discord login's own names (`identities.name_enc`, `Identities.setNames`) are refreshed; the account's name isn't, as it may come from Telegram or the website. A server's group shows members by their Discord names (charts, listings, top 10, its web page and screens), so a server never sees an account's Telegram name. |
| Encrypted contact (`ensureContact`) | same | ported | Stored for DMs. |

## Discord only: the Activity

| Feature | Notes |
| --- | --- |
| The server group's screen in a voice channel | `web/src/routes/discord`, with `DISCORD_ACTIVITY` (RUNBOOK §10). |
| "Lisää juoma" in the Activity | A dialog on the person's own screen: same again, favourites, presets, a custom drink and undo. Needs an account (`/moro`); catalogue search and barcodes stay with `/juoma` and the website. |

## Discord's own

What Discord offers that Telegram has no counterpart for. None of it changes the shared menus.

| Feature | Where | Notes |
|---|---|---|
| Installed to one's own account (`DISCORD_USER_INSTALL`) | `commandPayload`, `guildOf` in `bot.ts` | Every command but `/moro`, `/poistu`, `/yhteenveto` and *Promillet* can be added to a person's account and used on any server and in group DMs, answered only to them. A server is a group only where the app itself is (`authorizing_integration_owners` names the server); elsewhere it is like a DM. The website links to it on the groups page. |
| *Promillet* in a member's apps menu | `MEMBER_COMMAND`, `memberPermillesText` | A user command: that member's line of the server's `/promillet`, only for the person asking; nothing about someone not in the group. |
| "Avaa näyttö" under a server's listings | `activityRow` in `commands.ts` | With `DISCORD_ACTIVITY`, once the server has a group: launches the Activity (`LAUNCH_ACTIVITY`) for whoever presses it. The Activity's "Kutsu" opens Discord's invite dialog. |
| Webhook events | `handleEvent` in `bot.ts`, `POST /api/discord/events` | Installs and removals are only counted. Removing the app from *Authorized Apps* ends the website sessions signed in with that Discord login. |
| The application's emoji | `src/discord/emojis.ts` | `kili` replaces 🐐 in texts and button labels once uploaded (on start, `DiscordApi.syncEmojis`). |
| Link previews of `/liity/<code>` | `discordEmbed` in `src/server/api/og.ts` | Discord draws a pikakutsu's preview as a Components V2 card (`discord:component-embed`): the same text and picture as the Open Graph card, and a button to the page. |
