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
- **Service worker** `web/src/service-worker/`, registered by `#lib/serviceworker.ts` (SvelteKit's own registration is off), which also calls back when a deploy's worker takes over: the layout offers Päivitä. It caches only the app (built files, `static/`, the index.html shell) and never `/api`, so no server data is stored on the device (a local account's own data is in IndexedDB, not the cache); pages are network first with the shell as the offline/5xx fallback. `static.ts` serves `service-worker.js` with `no-cache` so a deploy reaches installed apps. Never registered on `*.discordsays.com`, and never keeps `/discord` or the Cast pages as the shell.
- **Installing**: `#lib/install.svelte.ts` holds Chromium's `beforeinstallprompt`, knows how other browsers install (`installMethod`: Safari on iOS and Mac, Firefox on Android) and when to offer it (`popupDue`: use on `MIN_DAYS` days kept in localStorage, "Ei nyt" puts it off longer each time). `#lib/InstallPrompt.svelte` is the popup, its pictures are `#lib/InstallArt.svelte` (inline SVG in the theme's colours, the real icon), and Asetukset offers it too (not in the Mini App, which has Telegram's own shortcut). On iOS the home screen app has its own storage: it starts signed out and doesn't see a local account's data, so the popup isn't shown to local accounts there.
- **Counting** (`src/web/api/app.ts`): an app window posts `/api/app/opened`, which marks the session (`web_sessions.app_seen_at`, gone with the session) so `/admin` counts accounts using the installed app; the popup's events go to `/api/app/install-event` as daily totals without who (`app_install_usage`, `Stats.appUsage`). Chromium may fire `appinstalled` more than once and in every open tab, so one install is counted once: the tab whose button opened the dialog notes its source in localStorage (`kili-install-event`) and the first tab to hear of the install claims it. The privacy text (website part) says so; keep it in step.
- **Share target** (the manifest's `share_target`, GET to `/share?title=&text=&url=`, Android's share sheet for the installed app): `web/src/routes/share` (open signed out) parses it in the browser with `parseShared` (`src/lib/sharetarget.ts`):
  - an invite to this origin's `/liity/<code>`, old `/liity#k=`, `/jam#j=`, `/join#c=`, `/groups/<id>` or a `t.me` `startapp=j_`/`g_` link opens that page, signed out too;
  - else an Alko or Alkometriikka product page's number, else a valid EAN standing alone, else words; a drink sends a signed-out person to sign in first;
  - it opens `/log?tuote=` (shown first as "Jaettu tuote", `GET /api/products/:id`), `/log?ean=` (BarcodePanel's `code`) or `/log?q=`; only those reach the server. Signed out, the layout keeps the query for after the sign-in.
- **A deploy**: `UpdateBanner.svelte` (SvelteKit's `version.pollInterval` on `_app/version.json`, served `no-cache`, or the new service worker) offers Päivitä.
