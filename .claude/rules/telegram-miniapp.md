---
paths:
  - "web/src/routes/tg/**"
  - "web/src/lib/app/miniapp.ts"
  - "web/src/lib/ui/theme.ts"
  - "src/server/telegram.ts"
  - "src/server/api/auth.ts"
  - "shared/startapp.ts"
  - "test/startapp.test.ts"
  - "src/server/downloads.ts"
  - "src/server/api/downloads.ts"
  - "src/server/api/telegramshare.ts"
  - "web/src/lib/app/download.ts"
---

# Telegram Mini App

RUNBOOK §12; nothing to configure on the server.

- **Entry.** The /start menu's *Web* (node `w`) has *Avaa sivusto*, a `web_app` button to `/tg` in private chats (`platform.miniApp`; a link on Discord), and BotFather can add it to the bot's profile and menu button. Telegram's apps open `/tg` (`MINI_APP_PATH` in `src/server/static.ts`, page `web/src/routes/tg`) with launch parameters in the fragment.
- **Sign-in.** The root layout takes them out of the address (`takeLaunch` in `#lib/app/miniapp.ts`) and posts `tgWebAppData` to `POST /api/auth/telegram/miniapp` (`src/server/api/auth.ts`), which checks it with `verifyMiniAppInitData` (`src/server/telegram.ts`: HMAC under `HMAC("WebAppData", bot token)`, `signature` accepted inside or outside the hash, `MINI_APP_MAX_AGE_S`, only `user.id` used) and signs in that Telegram login's account: a launch sent again works only in the webview that used it first, `website-auth.md`; a session of the same login is kept (the launch confirms it, `website-auth.md`: provider pages can't open here, so to confirm again people close the app and open it), anyone else's is ended, and a person without an account gets `not_registered` and no session. `session.miniApp` hides sign-out.
- **No Telegram script.** `telegram-web-app.js` is never loaded (the CSP stays `'self'`): `#lib/app/miniapp.ts` speaks the protocol itself (`postEvent` through `TelegramWebviewProxy`, events back through `window.Telegram.WebView.receiveEvent`) for:
  - Telegram's theme (as `data-theme`, through `setPlatformTheme` in `#lib/ui/theme.ts`, which a light or dark choice in Asetukset overrides), and the header and bottom bar in the page's colour, dimmed under an open sheet (`barColor`);
  - insets (`--tg-inset-*`, folded into `--inset-*` in `app.css`: use `var(--inset-bottom)` etc., not `env(safe-area-inset-*)`);
  - the back button and the ⋯ menu's Settings entry (layout, shown when signed in);
  - links (`t.me` in Telegram, other sites and `_blank` in the browser);
  - haptics (`haptic()`: Telegram's in the app, `navigator.vibrate` elsewhere, a hidden switch's tick on iPhones; use it rather than vibrate);
  - Telegram's home screen shortcut (Asetukset, `watchHomeScreen`);
  - confirmation before closing while a form holds typed input (`holdClose()` from an `$effect`, as `CustomProductForm` and `/signup` do).
  - downloads (Bot API 8.0): the webviews ignore `<a download>`, so save files with `saveFile(path)` from `#lib/app/download.ts`, never a blob link of your own. In the Mini App it POSTs the GET route, which `asDownloadLink` (`src/server/api/downloads.ts`) turns into a link held five minutes in memory (`Downloads`, `src/server/downloads.ts`; per account, dropped with it) that Telegram fetches without our cookie: `GET /api/download/<token>`. Give a new downloadable route a POST the same way, under the same guards;
  - Telegram's QR reader (`scanQr`, Bot API 6.4): "Lue QR-koodi" on `/groups` opens a pikakutsu's or a screen's code (`invitePathFromUrl`, nothing else); outside the Mini App the same button is the browser's reader (`CodeReader`, `groups.md`);
  - minimising: Telegram's `visibility_changed` makes `document.visibilityState` read `hidden` and sends a `visibilitychange`, so listen to that as anywhere else;
  - a sent form closes the keyboard (`web_app_hide_keyboard`, Bot API 9.1).
- **`startapp` links.** `t.me/<bot>?startapp=<param>` links name a page (`shared/startapp.ts`: a few pages (`year` is the year review, `data` the downloads in Asetukset), `g_<group id>`, `y_<group id>` (its year review), `j_<pikakutsu code>`; nothing else, and never a credential); `/tg` goes there once signed in. The bot makes them for `/web` in a group (`platform.appLink`, only when `getMe` says `has_main_web_app`, read at start). A `web_app` button names a page the same way, as `/tg?tgWebAppStartParam=<param>` (`/tiedot`).
- **Sharing a pikakutsu** as a prepared message: `POST /api/groups/:group/jams/:ref/share` (`WebAppOptions.prepareMessage` = the bot's `savePreparedInlineMessage` for the account's Telegram login; the site's invite card as the link preview, a button into the app, or to the site without a Main Mini App; Telegram's share dialog sends it, Bot API 8.0+). "Jaa Telegramiin" shows only in the Mini App; elsewhere "Jaa" is the device's share sheet or a menu of WhatsApp, email and SMS.
- **Sharing a chart** ("Jaa kuvana", `ShareChart`) in the Mini App: `POST /api/chart/share` or `/api/groups/:group/chart/share` (`src/server/api/telegramshare.ts`). A photo has to be on Telegram before it can be prepared, so `uploadPhoto` sends it silently to the person's own chat with the bot, deletes it at once and keeps the file id; then the photo is prepared with /kuvaaja's caption. When Telegram refuses (the bot may not message them), the page downloads the picture instead.
- Not used, on purpose: Telegram's popups for `ask()` (the site's own sheet stays), its main button (forms keep their own), fullscreen (the header doesn't use `--inset-top`; `/screen` never starts the Mini App: the layout returns before `startMiniApp` on screen pages, and a screen link is copied to another device anyway), and Telegram's storage, biometrics, location and contact.
- **Without an account** the route answers `not_registered` and holds a sign-up ticket carrying their Telegram names (`SignupTicket.names`), so `/signup` takes no name and the account is named as the bot names it; afterwards the page asks Telegram for write access if the bot may not message them.
- **Telegram Web** frames the page, where the `SameSite=Lax` cookie can't reach: `/tg` is the only page it may frame (`MINI_APP_FRAME_ANCESTORS`), and framed it only offers the site in a browser and links nowhere in the frame.
- The privacy text (website part) says what Telegram passes.
