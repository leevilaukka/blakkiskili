---
paths:
  - "web/src/routes/cast/**"
  - "web/src/lib/screen/cast.ts"
  - "web/src/lib/screen/cast-core.ts"
  - "web/postcss.config.js"
  - "test/cast.test.ts"
---

# Google Cast

`CAST_APP_ID`; RUNBOOK §11.

- Our receiver is `web/src/routes/cast` and the sender `web/src/routes/cast/send`, joined by `web/src/lib/screen/cast.ts` and the messages in `web/src/lib/screen/cast-core.ts`.
- Only those two paths may run Google's scripts (`CAST_POLICIES` in `src/server/static.ts`; the service worker never keeps them as the shell), so reach the sender with a full page load and link away from it with `data-sveltekit-reload`.
- The receiver gets the screen token in a Cast message, keeps it in memory and uses it as a Bearer token (`watchScreen`), stores nothing (no service worker) and shows no ranked list. Against burn-in it moves the picture and swaps the heading's side (the sender's *OLED saver* switch, on by default, turns both off), and it always closes after an hour with everyone at zero.
- The TV has no account and stores nothing, so its language comes in the message (`locale`): the sender page's (the account's) unless another is picked there. The receiver uses `showLocale`, never `setLocale`, which saves. Without one (an old sender) it is the TV's own.
- The menu's switches (`LOOK` in `cast-core.ts`: large text, QR code to the group's page or the pikakutsu chosen for the screen, hidden names, OLED saver) go in the same messages; a new one needs a default there, its texts in `T.screen.cast_send.look` and the receiver to follow it. A change while casting sends an `options` message, which leaves the chart running. The browser remembers them for the next cast (`kili-cast-look`), the language only when it isn't the page's own. Hidden names are left out by the receiver only: its answer from the server still has them. Large text is `--size` in the receiver, also inside `--k`. The QR code sits in the footer as on the event screen (`routes/screen`), same size and caption: keep the two alike.
- The TV's theme (`theme`: dark, unless light is picked) and accent colour (`accent`, `#lib/ui/accents.ts`) go in the same messages and are remembered with the switches; the accent is drawn as the event screen's is (`data-screen-accent`, `setScreenAccent`). Casting from `/screen` brings the colour and a fixed theme chosen there (`color=`, `theme=` in the sender's hash), for that cast only. The sender page itself stays red.
- The sender page opened again while the TV is on joins the session (`autoJoinPolicy`, `SESSION_RESUMED`), asks the TV how it shows (`ask`; the answer, `state`, never has the token, only whether the asker's is the one showing, and the group's and link's refs (`showing`) for changing its QR code) and shows the controls.
- While a cast started in this browser is on, the site's header has a cast button (`CastButton.svelte`) whose popup frames the sender page, so Google's SDK stays on that page and loads only when the popup opens. With casting on, our pages may therefore frame `'self'`, and only `/cast/send` lets itself be framed. The button goes by a time in localStorage (`kili-cast`, at most a day, never sent, forgotten at sign-out), as only the sender page can ask the SDK; that page forgets it when it finds no cast, and the header hears it from the `storage` event.
- *Lähetä näytölle* on a group's page makes a screen link of its own (`cast: true`, `screen_tokens.cast_seen_at`), never shown (the group's list names it a cast, `ScreenLinkItem.cast`), that ends with the cast: the receiver ends it on `SHUTDOWN` or when another screen replaces it, the sender's stop does too (`DELETE /api/screen`, `endCast`), and the *ended casts* job ends one no TV has followed for `CAST_IDLE_MS`. The sender gets `once=1` and forgets the token after such a cast. A link someone made themselves (cast from `/screen`) has no `cast_seen_at`, and nothing here ends it.
- Changing what Google gets means updating `S.privacy_cast`.
- The Chromecast runs old Chromium (Chrome 92 on a Chromecast 4K): `web/postcss.config.js` flattens Tailwind's `@layer`s (without it TVs show unstyled pages), so check newer CSS features against that. The receiver covers the whole screen to hide the SDK's unstyled overlay.
- The look is the site's (red top, dark page by default, the chart on a card), in a scope of its own: `data-cast` on `<html>`, `tv` on the receiver and `send` on the sender (`app.html` before the first paint, then the layout; tokens in `app.css`). Text sizes and the chart's place are what they were before it: it is read across a room.
- `#app` is isolated for the sender only: on the receiver that would trap its top z-index under Google's overlay. The red (`.page-red`, and the waiting screen's) reaches past the screen's edges, so the burn-in moves show no gap.
- On the TV the forecast is darker than the card (`--color-surface-2` under `data-cast="tv"`, also `data-screen`); the site's lighter wash can't be told apart from a distance. Line colours are `seriesColor`'s `card` mode (`Chart`'s `onCard`), see `charts.md`.
- The chart's `animate` glides on `requestAnimationFrame` with plain numbers so the Chromecast keeps up (see `charts.md`).
