---
paths:
  - "web/src/routes/tg/**"
  - "web/src/lib/miniapp.ts"
  - "web/src/lib/theme.ts"
  - "src/web/telegram.ts"
  - "src/web/api/auth.ts"
  - "shared/startapp.ts"
  - "test/startapp.test.ts"
---

# Telegram Mini App

RUNBOOK §12; nothing to configure on the server.

- **Entry.** The /start menu's "Web" is a `web_app` button to `/tg` in private chats (`platform.miniApp`; a link on Discord), and BotFather can add it to the bot's profile and menu button. Telegram's apps open `/tg` (`MINI_APP_PATH` in `src/web/static.ts`, page `web/src/routes/tg`) with launch parameters in the fragment.
- **Sign-in.** The root layout takes them out of the address (`takeLaunch` in `#lib/miniapp.ts`) and posts `tgWebAppData` to `POST /api/auth/telegram/miniapp` (`src/web/api/auth.ts`), which checks it with `verifyMiniAppInitData` (`src/web/telegram.ts`: HMAC under `HMAC("WebAppData", bot token)`, `signature` accepted inside or outside the hash, `MINI_APP_MAX_AGE_S`, only `user.id` used) and signs in that Telegram login's account: a session of the same login is kept, anyone else's is ended, and a person without an account gets `not_registered` and no session. `session.miniApp` hides sign-out.
- **No Telegram script.** `telegram-web-app.js` is never loaded (the CSP stays `'self'`): `#lib/miniapp.ts` speaks the protocol itself (`postEvent` through `TelegramWebviewProxy`, events back through `window.Telegram.WebView.receiveEvent`) for:
  - Telegram's theme (as `data-theme`, through `setPlatformTheme` in `#lib/theme.ts`, which a light or dark choice in Asetukset overrides), and the header and bottom bar in the page's colour, dimmed under an open sheet (`barColor`);
  - insets (`--tg-inset-*`, folded into `--inset-*` in `app.css`: use `var(--inset-bottom)` etc., not `env(safe-area-inset-*)`);
  - the back button and the ⋯ menu's Settings entry (layout, shown when signed in);
  - links (`t.me` in Telegram, other sites and `_blank` in the browser);
  - haptics (`haptic()`: Telegram's in the app, `navigator.vibrate` elsewhere, a hidden switch's tick on iPhones; use it rather than vibrate);
  - Telegram's home screen shortcut (Asetukset, `watchHomeScreen`);
  - confirmation before closing while a form holds typed input (`holdClose()` from an `$effect`, as `CustomProductForm` and `/signup` do).
- **`startapp` links.** `t.me/<bot>?startapp=<param>` links name a page (`shared/startapp.ts`: a few pages, `g_<group id>`, `j_<pikakutsu code>`; nothing else, and never a credential); `/tg` goes there once signed in. The bot makes them for `/web` in a group (`platform.appLink`, only when `getMe` says `has_main_web_app`, read at start).
- **Sharing a pikakutsu** as a prepared message: `POST /api/groups/:group/jam/share` (`WebAppOptions.prepareMessage` = the bot's `savePreparedInlineMessage` for the account's Telegram login; the site's invite card as the link preview, a button into the app, or to the site without a Main Mini App; Telegram's share dialog sends it, Bot API 8.0+). "Jaa Telegramiin" shows only in the Mini App; elsewhere "Jaa" is the device's share sheet or a menu of WhatsApp, email and SMS.
- **Without an account** the route answers `not_registered` and holds a sign-up ticket carrying their Telegram names (`SignupTicket.names`), so `/signup` takes no name and the account is named as the bot names it; afterwards the page asks Telegram for write access if the bot may not message them.
- **Telegram Web** frames the page, where the `SameSite=Lax` cookie can't reach: `/tg` is the only page it may frame (`MINI_APP_FRAME_ANCESTORS`), and framed it only offers the site in a browser and links nowhere in the frame.
- The privacy text (website part) says what Telegram passes.
