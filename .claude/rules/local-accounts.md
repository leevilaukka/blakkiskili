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
  - "test/localmove.test.ts"
---

# Local accounts and browser-safe `src/lib`

- Local accounts (`LOCAL_ACCOUNTS`, `Config.localAccounts`) have no server account; their data is in the browser's IndexedDB (`web/src/lib/local/store.ts`).
- Several tabs (`test/localtabs.test.ts`): every change goes through `mutate`, and it and `clearLocal` hold the `kili-local` Web Lock, passed by after `LOCK_WAIT_MS` should a stuck tab hold it. Each change is told to the other tabs over a BroadcastChannel (`watchTabs`, in the layout): they take the account anew and dispatch `kili:drinks` with the detail `"other-tab"`, or reload when it is gone.
- Never wait for the network inside `mutate`: a wait past `LOCK_WAIT_MS` lets another tab in, and one of the two changes is lost. `log` asks the catalogue's serving first.
- An online account is the main path (the user's choice, 2026-12-29): `/login` offers this only as a small link under *New here?*'s text, never as a button above it.
- A local account is never written over: `/signup?local` offers to continue with the one on the device or to delete it (asked), and `createLocal` refuses with `local_exists`.
- At the start the device's account is used only when the last one here wasn't an online one (`kili-frame` isn't `1`): with the server down, an online account's drinks must not go to it. The flag stays while the server can't be reached.
- Safari, and every browser on iPhone and iPad, deletes a site's data after 7 days without a visit (`evictsUnused`; not the home screen app). The form and Settings say so, whatever `navigator.storage.persisted()` answers.
- `web/src/lib/local/core.ts` repeats the server's drink, logbook, favourite and dashboard handlers as pure functions on the bot's own `src/lib` code, which must therefore stay browser-safe: no `Bun`, `process` or `node:` in `src/lib` (the Docker web stage copies `src/lib`).
- `test/localaccounts.test.ts` checks it gives the server's answers, so change both together.
- `api.ts` sends a local account's calls there while `session.local` (`withLocal`); calls without a local meaning answer `local_only`.
- Moving online is `web/src/lib/local/migrate.ts` → `POST /api/account/local-import` (`test/localmove.test.ts`). Its answer names what the account didn't take (`refused`: a drink dated in the future, a favourite with no room), and only the rest leaves the device (`takeAway`, under the lock), batch by batch until nothing new is left; what is refused stays and is said. Someone who signs in without asking for the move hears of the drinks still on the device (`finishMove`).
- Counts (`local_account_usage`, `/admin` → features, never who): `started` when the form is sent, `used` once a day per browser (`web/src/lib/local/usage.ts`; the date is in `kili-local-counted`, never sent), `moved` by the import's first batch that adds something (`LocalImportRequest.first`, `LocalData.partlyMoved`). No id or drink count goes with them, and the privacy text (`local`) says what is counted: change them together.
- The year review is `core.year` over the same `src/lib/yearreview.ts`; without the catalogue, a local account's catalogue drinks get their kind from the description (`kindOf`).
- Mixed drinks: `core.mixes`/`saveMix`/`deleteMix` over the same `src/lib/mix.ts`, in `LocalData.mixes` (optional: data stored before them has none; still `version: 1`); they move online with the first batch (`LocalImportRequest.mixes`).
- Calibrate and the mornings after (`/hangovers`) have no local-account version (`calibration.md`). On iOS the installed app has its own storage and doesn't see a local account's data (`pwa.md`).
