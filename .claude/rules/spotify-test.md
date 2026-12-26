---
paths:
  - "shared/music.ts"
  - "web/src/lib/screen/spotify-core.ts"
  - "web/src/lib/screen/spotify.svelte.ts"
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
- Songs are picked in the person's own Spotify app; the page only plays and pauses. Titles are shown as Spotify gives them, with its name and a link there (its design rules; they also ask for its logo, which isn't there yet).
- Spotify tells apps nothing about a Jam, so the host pastes its invite link (`jamUrl`: Spotify's addresses only) and the QR code stays until taken off.
- Spotify's Personal tier allows the app's owner and five others, and no commercial use. The Cast receiver can't have this: TVs aren't among the SDK's supported browsers.
