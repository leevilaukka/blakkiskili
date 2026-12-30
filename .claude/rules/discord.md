---
paths:
  - "src/discord/**"
  - "src/server/api/discord.ts"
  - "docs/discord-parity.md"
  - "scripts/discord-commands.ts"
  - "test/discord.test.ts"
---

# Discord bot

On with `DISCORD_BOT_TOKEN` + `DISCORD_PUBLIC_KEY`; needs the website and the Discord sign-in of the same application. Setup is RUNBOOK §9; feature by feature parity is in `docs/discord-parity.md`, keep it current. `test/discord.test.ts` drives it against a fake Discord with real signatures.

## Transport

- HTTP interactions at `POST /api/discord/interactions` (`src/server/api/discord.ts`, marked `external` so `sameOrigin` skips it), Ed25519-checked with `discord-interactions`' `verifyKey`, ±5 min timestamps and interaction ids deduped.
- Webhook events at `POST /api/discord/events` (`handleEvent`, same checks, answered 204): installs are only counted (`recordCommand`), and `APPLICATION_DEAUTHORIZED` ends the website sessions of that Discord login (`WebSessions.revokeIdentity`).
- REST is `@discordjs/rest` wrapped in `DiscordApi` (`src/discord/api.ts`; tests inject `makeRequest`); types from `discord-api-types`.
- Interaction tokens (`aW50ZXJhY3Rpb246…`) are masked by `redact()`; log `describeError(e)`, which prints only method, status and Discord's code for `@discordjs/rest` errors (their `url` holds the token).

## Shared logic with the Telegram bot

It shares the Telegram bot's logic, not its code paths: menu nodes run through `pressNode`/`routeNode` in `menu.ts` and typed input through `flowStep` in `flows.ts`, both on `MenuCtx` (`ctx.kili` with `platform: PlatformHooks` for what differs: login ref, names, admin, inline search, admin alerts, legacy export), and command texts come from the exported `*Text` functions in `src/bot/commands.ts`. So a change to a node or step reaches both bots; keep anything grammY-specific out of those.

## Messages

- Views become Components V2 messages (`IS_COMPONENTS_V2`, `viewMessage` in `src/discord/components.ts`): one container with the text, a product photo beside it, a chart as a media gallery, other files as File components, which V2 needs to show them.
- Telegram HTML → Discord markdown in `markdown.ts`, which escapes values, so build texts with `fmt()` as usual.
- Buttons use the same `m:<node>` callback data (`custom_id` ≤ 100; more than 5 rows fold one-button rows into one select menu `sel`).
- A press on a message sent before V2 keeps it an embed (`legacyOf` in `bot.ts`); edits carry only the V2 flag, never EPHEMERAL.
- Pending typed input becomes modals (`src/discord/forms.ts`, `f:<node>`, each field a Label fed through `flowStep`). A field can be a radio choice, checkbox, file upload or a note, and `presses` turns a field's value into the node Telegram's button would press, as registration's gender and terms do. A form with `submit` is the Discord bot's own, e.g. `/viivakoodi`'s `vk`.
- Inline mode becomes autocomplete on `/juoma` (suggestions are text only; a product's view carries its photo as `View.thumbnail`, `productPhotoUrl` in `servings.ts`, which the message shows and Telegram ignores).
- The app's own emoji (`src/discord/emojis.ts`, uploaded on start by `DiscordApi.syncEmojis`) replaces 🐐 in texts and button labels.
- Every command defers (3 s limit) and is answered by editing the original. On a server and in group DMs answers are ephemeral except group listings, charts and a `/moro` that joins; in the bot's DM they are ordinary messages that stay (`privately` in `bot.ts`).
- One user's interactions run in order (a per-user queue in `bot.ts`), others concurrently.

## Commands

- Commands are `DISCORD_COMMANDS` in `src/discord/commands.ts` (Finnish names, English descriptions with Finnish `description_localizations`; `commandPayload` builds the registration).
- Each interaction runs in the person's language, public answers on a server in Finnish (`localeFor` in `bot.ts`, `languages.md`).
- With `DISCORD_USER_INSTALL` the non-`guildOnly` commands are also user-installable (`commandPayload`): `ctx.guildId` is set only where the server installed the app (`guildOf`, from `authorizing_integration_owners`), so elsewhere a server is like a DM and never a group.
- *Promillet* in a member's apps menu (`MEMBER_COMMAND`, a user command, `memberPermillesText`) shows that member's listing line only to the asker; keep it to what `/promillet` shows.
- Registering commands keeps an Entry Point command Discord already has (`DiscordApi.putCommands`), since a bulk overwrite may not remove it.

## Logins, names, notifications, admins

- Logins are `discord` identities, the same as the website's Discord sign-in, created with `accounts.register`. Each keeps its Discord names (`Identities.setNames`, refreshed on every interaction, and from `guildMember` when joining from the site or in a membership check; the site's Discord sign-in stores none, as the privacy text says).
- A Telegram or Discord group shows its members by their names on that platform (`GROUP_LOGINS`/`GROUP_NAMES` in `src/services/groups.ts`, used wherever a group's names are read), web groups by the account's own. A login whose names aren't known shows as `S.site.discord_user`/`telegram_user`, never by another platform's name (on Telegram a typed name will do), so a server never sees an account's Telegram name.
- The encrypted contact is the user id, for DMs (`dmAccount` in `src/discord/notify.ts`, "closed" when Discord refuses). Notifications try Telegram, then Discord DM, then Web Push (`src/bot/notify.ts`); `push: true` announcements go the same way (`src/bot/announcements.ts`) unless the account turned them off (`ai`).
- Admins: `discord:<id>` entries in `ADMIN_IDS` (`Config.adminDiscordIds`), or an account with an admin Telegram login.

## Servers as groups

- A server is a group of its own, like a Telegram chat: kind `discord`, id `Crypto.guildKey(server id)` from the signed payload's `guild_id`, never a request body; the server id encrypted in `guild_enc`, the name in `name_enc`.
- The first `/moro` there makes it (`Groups.joinDiscord`), it has no owner, and on the website members can view and leave it like a Telegram group.
- Its members are checked with `GET /guilds/{id}/members/{user}` when the group is listed (`GuildMembers` in `src/discord/groups.ts`, cached 5 min) and leavers removed. On the website the member opening the group is checked the same way, in the `member` guard (`GroupJoin.stillMember`, `groups.md`). Only a clear "out" removes anyone: Discord being down, or a server the bot can't see, is "unknown".

The Activity (voice-channel screen) is in `discord-activity.md`.
