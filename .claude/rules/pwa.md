---
paths:
  - "web/static/manifest.webmanifest"
  - "web/src/service-worker/**"
  - "web/src/lib/serviceworker.ts"
  - "web/src/lib/install.svelte.ts"
  - "web/src/lib/InstallPrompt.svelte"
  - "web/src/lib/InstallArt.svelte"
  - "web/src/lib/UpdateBanner.svelte"
  - "web/src/routes/share/**"
  - "src/web/api/app.ts"
  - "src/lib/sharetarget.ts"
  - "scripts/pwa-*.ts"
  - "test/pwa.test.ts"
  - "test/sharetarget.test.ts"
---

# PWA: manifest, service worker, install, share target

- **Manifest** `web/static/manifest.webmanifest`: icons `icon-192.png`, `icon-512.png`, upscaled from `kili-256.jpg`; screenshots for Chromium's install dialog from `scripts/pwa-screenshots.ts` (the demo site in headless Chromium); shortcut icons from `scripts/pwa-icons.ts`; `test/pwa.test.ts` checks the files and sizes.
- **iOS startup images** (`web/static/splash/`, JPEG): iOS shows one while the home screen app starts only when an `apple-touch-startup-image` link in `app.html` matches the screen exactly, so there is one per iPhone and iPad screen (iPads both ways) and theme: the icon on the page's background, as Android draws its own from the manifest. `scripts/pwa-splash.ts` (needs ImageMagick's `magick`) draws them and rewrites the links between the `splash:` markers; add a new device's screen there. The service worker doesn't cache them, and `test/pwa.test.ts` checks each link's file and size.
- **Service worker** `web/src/service-worker/`, registered by `#lib/serviceworker.ts` (SvelteKit's own registration is off), which also calls back when a deploy's worker takes over: the layout offers Päivitä. It caches only the app (built files, `static/` except what no page shows: screenshots, shortcut icons, startup images, the link preview background; the index.html shell) and never `/api`, so no server data is stored on the device (a local account's own data is in IndexedDB, not the cache); pages are network first with the shell as the offline/5xx fallback. `static.ts` serves `service-worker.js` with `no-cache` so a deploy reaches installed apps. Never registered on `*.discordsays.com`, and never keeps `/discord` or the Cast pages as the shell.
- **Installing**: `#lib/install.svelte.ts` holds Chromium's `beforeinstallprompt`, knows how other browsers install (`installMethod`: Safari on iOS and Mac, Firefox on Android) and when to offer it (`popupDue`: use on `MIN_DAYS` days kept in localStorage, "Ei nyt" puts it off longer each time). `#lib/InstallPrompt.svelte` is the popup, its pictures are `#lib/InstallArt.svelte` (inline SVG in the theme's colours, the real icon), and Asetukset offers it too (not in the Mini App, which has Telegram's own shortcut). On iOS the home screen app has its own storage: it starts signed out and doesn't see a local account's data, so the popup isn't shown to local accounts there.
- **Counting** (`src/web/api/app.ts`): an app window posts `/api/app/opened`, which marks the session (`web_sessions.app_seen_at`, gone with the session) so `/admin` counts accounts using the installed app; the popup's events go to `/api/app/install-event` as daily totals without who (`app_install_usage`, `Stats.appUsage`). Chromium may fire `appinstalled` more than once and in every open tab, so one install is counted once: the tab whose button opened the dialog notes its source in localStorage (`kili-install-event`) and the first tab to hear of the install claims it. The privacy text (website part) says so; keep it in step.
- **Share target** (the manifest's `share_target`, GET to `/share?title=&text=&url=`, Android's share sheet for the installed app): `web/src/routes/share` (open signed out) parses it in the browser with `parseShared` (`src/lib/sharetarget.ts`):
  - an invite to this origin's `/liity/<code>`, old `/liity#k=`, `/jam#j=`, `/join#c=`, `/groups/<id>` or a `t.me` `startapp=j_`/`g_` link opens that page, signed out too;
  - else an Alko or Alkometriikka product page's number, else a valid EAN standing alone, else words; a drink sends a signed-out person to sign in first;
  - it opens `/log?tuote=` (shown first as "Jaettu tuote", `GET /api/products/:id`), `/log?ean=` (BarcodePanel's `code`) or `/log?q=`; only those reach the server. Signed out, the layout keeps the query for after the sign-in.
- **Background Sync** (Chromium): the outbox (`website-frontend.md`) registers the `kili-outbox` sync; the worker's `sync` handler tells an open page to send, or with none sends the signed-in account's waiting drinks itself (`/api/me`'s `outboxTag`), throwing on a network failure so the browser tries again. It sends one pass at a time and holds the same `kili-outbox` Web Lock as the pages (skipping if a page holds it); the server's key logs a drink once whatever overlaps.
- **Icon badge** (`#lib/badge.ts`, opt-in in Asetukset, this browser only): the session's drink count while the estimate is above zero, set when the app opens, a drink is logged or taken back (`kili:drinks`) and when the home page's estimate updates, cleared at the sober time while open and on sign-out. Offered only in the installed app where `setAppBadge` exists and not on Android (its Chrome has `setAppBadge` but it does nothing); iPhones need notification permission for it. Closed, the app can't change it, so it keeps the last number until opened. The privacy text says who can see it.
- **iOS status bar**: no `black-translucent`: its white text would vanish on the light theme's header, and iOS reads the style only when the app is added.
- **A deploy**: `UpdateBanner.svelte` (SvelteKit's `version.pollInterval` on `_app/version.json`, served `no-cache`, or the new service worker) offers Päivitä.
