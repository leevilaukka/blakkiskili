---
paths:
  - "web/src/lib/local/**"
  - "web/src/lib/api.ts"
  - "src/lib/**"
  - "src/server/api/drinks.ts"
  - "src/server/api/favorites.ts"
  - "src/server/api/views.ts"
  - "test/localaccounts.test.ts"
  - "test/localtabs.test.ts"
---

# Local accounts and browser-safe `src/lib`

- Local accounts (`LOCAL_ACCOUNTS`, `Config.localAccounts`) have no server account; their data is in the browser's IndexedDB (`web/src/lib/local/store.ts`).
- Several tabs (`test/localtabs.test.ts`): every change goes through `mutate`, and it and `clearLocal` hold the `kili-local` Web Lock, passed by after `LOCK_WAIT_MS` should a stuck tab hold it. Each change is told to the other tabs over a BroadcastChannel (`watchTabs`, in the layout): they take the account anew and dispatch `kili:drinks` with the detail `"other-tab"`, or reload when it is gone.
- `web/src/lib/local/core.ts` repeats the server's drink, logbook, favourite and dashboard handlers as pure functions on the bot's own `src/lib` code, which must therefore stay browser-safe: no `Bun`, `process` or `node:` in `src/lib` (the Docker web stage copies `src/lib`).
- `test/localaccounts.test.ts` checks it gives the server's answers, so change both together.
- `api.ts` sends a local account's calls there while `session.local` (`withLocal`); calls without a local meaning answer `local_only`.
- Moving online is `web/src/lib/local/migrate.ts` → `POST /api/account/local-import`.
- The year review is `core.year` over the same `src/lib/yearreview.ts`; without the catalogue, a local account's catalogue drinks get their kind from the description (`kindOf`).
- Mixed drinks: `core.mixes`/`saveMix`/`deleteMix` over the same `src/lib/mix.ts`, in `LocalData.mixes` (optional: data stored before them has none; still `version: 1`); they move online with the first batch (`LocalImportRequest.mixes`).
- Calibrate and the mornings after (`/hangovers`) have no local-account version (`calibration.md`). On iOS the installed app has its own storage and doesn't see a local account's data (`pwa.md`).
