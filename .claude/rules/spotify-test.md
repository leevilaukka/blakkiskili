---
paths:
  - "shared/music.ts"
  - "web/src/lib/screen/spotify-core.ts"
  - "web/src/lib/screen/spotify.svelte.ts"
  - "web/src/lib/screen/spotify-access.ts"
  - "web/src/lib/components/screen/MusicBar.svelte"
  - "web/src/routes/screen/**"
  - "test/spotify.test.ts"
---

# The Spotify test

A private test of a Spotify player on the event screen (`/screen/music`), only for the logins in `SPOTIFY_TESTERS`. RUNBOOK §13.

- **Nobody else may see a sign of it.** The server decides (`Api.spotifyFor`): only a tester's request for `/screen/music` gets the `kili-music` meta with the client id and `SPOTIFY_POLICY`; anyone else gets the answer of an address that doesn't exist, and `+page.ts` then says 404. `Me.music` and the privacy text's last part (`S.privacy_spotify_test`, added in `api/docs.ts`) are left out for them too. Don't mention it in the README, help, announcements or texts others see. The repository and the site's scripts are public, so it is unadvertised, not secret.
- The page comes with a full page load only (`location.assign`): a page opened by the router has neither the meta nor the policy. The service worker never keeps it as the shell.
- It is `/screen` itself with a `music` snippet; the page's own sounds are off then, as Spotify forbids mixing its music with other audio. For the same reason (its policy) nothing on the screen may move to the music.
- Sign-in is PKCE from the browser: no secret, and our server never sees a code's exchange or a token. Tokens are in sessionStorage. Spotify's script loads only after signing in. One renewal at a time, as a new refresh token ends the old one.
- Music is picked in the person's own Spotify app or in `SongSearch` (Web API from the browser, `callApi`): the account's playlists, fetched only when it opens as guests see the screen, and a song search. It searches on submit only: Spotify counts requests per developer account and doesn't publish the limit. "Play now" queues and skips so the playlist goes on (`Music.playNow`), and "continue" moves what the account played last here (`continueHere`), so no other device is needed. A new permission in `SCOPES` needs a new number in `TOKENS_KEY`. Otherwise the page plays, pauses and skips to the next one (off while Spotify's `disallows` says so), and sets this device's volume (`VolumeButton`, a popup on hover or tap; read back with the 5 s check, as the Spotify app changes it too and no event tells). Spotify tells a song's place only when something changes, so the shown time runs on the page's clock and is checked with the player every 5 s. The next song shows for the last `NEXT_MS`. In full screen the row's buttons hide with the screen's own (`controls`).
- The queue (`QueuePanel`) is in the screen's side column, in the board's place while it is open. It is asked for when it opens and when the player tells of another song coming (`queueKey`), not on a timer, so a song added elsewhere further down shows at the next song.
- It is a receiver and a client: with nothing playing here the row shows and controls what the account plays on another device (`Music.remote`, `DevicePicker`), never a private session. Spotify's events tell only of this page's own player, so another device is asked about (`#look`): seldom (`WATCH_…`), after a command, at a song's end, not while the page is hidden, and ever more rarely after a 429. Volume, pause and the rest must handle both cases.
- Covers come straight from Spotify's picture servers (`COVER_HOSTS`, `img` in `SPOTIFY_POLICY`), the one exception to "images only from our own /api"; Spotify wants them whole, with nothing drawn over them.
- Titles are shown as Spotify gives them, with its logo and a link there (its design rules). The logo is that link, and the icon alone, to save room (the user's choice, 2026-12-26), where the rules would have the whole logo with the name.
- Spotify tells apps nothing about a Jam, so the host pastes its invite link (`jamUrl`: Spotify's addresses only) and the QR code stays until taken off. The code is in the footer (`JamCode`), not in the row: the row takes its height from the chart, so keep it to two lines of text and cut long names.
- Spotify's Personal tier allows the app's owner and five others, and no commercial use. The Cast receiver can't have this: TVs aren't among the SDK's supported browsers.
