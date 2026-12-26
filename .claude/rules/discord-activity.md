---
paths:
  - "web/src/routes/discord/**"
  - "web/src/lib/components/drinks/ActivityDrinks.svelte"
  - "web/src/lib/screen/activity.ts"
  - "web/src/hooks.ts"
  - "src/server/api/discord.ts"
  - "src/server/api/activitydrinks.ts"
  - "src/services/screens.ts"
  - "test/discordactivity.test.ts"
---

# Discord Activity

`DISCORD_ACTIVITY`, needs the bot; RUNBOOK §10. The server's group's screen in a voice channel, page `web/src/routes/discord` with `@discord/embedded-app-sdk`.

- **Serving.** Discord serves it from `https://<app id>.discordsays.com` through its proxy (URL mapping `/` → our host). `StaticSite` redirects the mapping's root with launch parameters to `/discord`, but Discord's proxy follows that redirect itself and the address stays `/?frame_id=…`, so the site's `reroute` hook (`web/src/hooks.ts`) renders `/discord` for it and the root layout tells the Activity by `page.route.id`. The server serves only that path with `frame-ancestors` for Discord (`activityFrameAncestors`); everything else stays `'none'`.
- **Sign-in** is `POST /api/discord/activity { code, instanceId }` (`src/server/api/discord.ts`): `DiscordClient.activity` exchanges the code (no redirect URI or PKCE), `WebAppOptions.discordActivity.instance` asks Discord with the bot token who is in the instance and on which server (never trust the page's guild id), and `Screens.createActivity` mints an hour's token in `activity_screens` (one per person per instance, `MAX_ACTIVITY_SCREENS_PER_GROUP`, not counted against `MAX_SCREENS_PER_TARGET`, gone with the group); `Screens.byHash` resolves both tables.
- **Origin.** The sign-in and drink routes are marked `fromActivity`, which lets `sameOrigin` accept exactly the Activity's origin there (still with `X-Kili`); no other route accepts it.
- **"Lisää juoma"** (`web/src/lib/components/drinks/ActivityDrinks.svelte`, `src/server/api/activitydrinks.ts`): the token's row holds its holder's identity key (`Screens.activityViewer`), the account is looked up per request, and with it they may only read their quick drinks, log a preset, custom, favourite or repeat (dated now, through `addDrink` in `api/drinks.ts`) and take back a drink at most `ACTIVITY_UNDO_MS` old. Screen links can't, and nothing else of the account may be added to these answers.
- **No cookies.** Cookies don't reach Discord's iframe, so the `screen` guard also takes `Authorization: Bearer <token>` (rate limited per token: all viewers share Discord's proxy addresses), and the page reads `/api/screen/events` with fetch (`#lib/screen/activity.ts`, backoff, polling after three silent streams) since EventSource can't send headers.
- **Service worker** is registered by the root layout (`#lib/app/serviceworker.ts`, SvelteKit's own registration is off) and never on `*.discordsays.com`; it doesn't cache `/discord` as the shell.
- **Commands.** With it on, `commandPayload` adds the Entry Point command (`ENTRY_POINT_COMMAND`), which launches the Activity, the server's listings get an "Avaa näyttö" button (`activityRow`, custom_id `act`, answered `LAUNCH_ACTIVITY`) once the server has a group, and the page's "Kutsu" opens the SDK's `openInviteDialog`. Without it, `putCommands` keeps whatever Entry Point Discord has, as Discord refuses a bulk overwrite that drops one.
