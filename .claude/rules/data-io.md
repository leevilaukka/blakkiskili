---
paths:
  - "src/lib/csv.ts"
  - "src/lib/slices.ts"
  - "src/services/importer.ts"
  - "web/src/routes/settings/+page.svelte"
  - "src/server/api/account.ts"
  - "src/services/exports.ts"
  - "src/services/exportpages.ts"
  - "src/exporttexts.ts"
  - "test/exportpages.test.ts"
  - "src/services/olddrinks.ts"
  - "shared/olddrinks.ts"
  - "src/bot/ui.ts"
  - "test/csv.test.ts"
  - "test/importer.test.ts"
---

# Import, export, account deletion

- CSV parsing (`src/lib/csv.ts`) enforces `CSV_LIMITS` while reading (columns, rows × columns, cell length); `Importer.peek` reads only the header.
- `Importer.import` reads and checks a file in slices of about 10 ms (`inSlices`), so the bots and the site answer meanwhile, and writes it in one transaction at the end: all or nothing. Never `yield` or `await` inside a transaction: the database connection is shared, so others' writes would be part of it and go with its rollback. What can change while a file is read (the account may be deleted) is looked up after it. One import at a time, as a big file takes tens of megabytes. `bun run scripts/bench.ts imports` measures it.
- The installed app on a computer opens `.csv` files at `/settings` (the manifest's `file_handlers`, `pwa.md`) and imports them as the file picker would.
- On the website, data export (zips), import (one raw CSV per request; `Bun.serve`'s body limit is 10 MiB for imports) and account deletion are in `api/account.ts`.
- The personal-data export (`/tiedot` on both bots, Asetukset → Lataa kaikki tiedot) is view-only: `accounts.exportGdpr` gives one JSON document per file (`account.json` lists them all), and `exportGdprZip` packs them with `Bun.Archive` (`format: "zip"`) in `json/`, with `README.txt`, `index.html` and the pages in `html/` that show the same documents (`src/services/exportpages.ts`, texts in `src/exporttexts.ts`, in the language in force). Anything new stored about an account goes into one of the files, or a new one; `GdprExport` is inferred from `exportGdpr`, so `bun check` fails until the new field has a label in all three languages (and a new file a page), and until the sample in `test/exportpages.test.ts` has it. Keep its fields typed (never `unknown`), or that check misses them. The pages must open offline from a disk for years: no scripts, nothing loaded, everything escaped. The CSV export (`/data` and Asetukset) is zipped the same way (`accounts.exportCsvZip`).
- **The bots send no file while the website is on**: `/tiedot`, `/data` and Asetukset → Lataa tiedot answer a sign-in link that opens the site's downloads (`exportLinkView` in `src/bot/ui.ts`, `/login#t=…&to=data`), on Telegram with a Mini App button to the same place, as a file would stay in the chat for whoever gets into it later. Without the website they send the file. The answer names the buttons in Asetukset, so a test compares them.
- Hand out an export only through `services.exports` (`csvZip`, `gdprZip`), never `accounts.export…Zip` directly: it holds an account to `EXPORTS_PER_HOUR` across the site and both bots (`"too_many"`) and tells the admins when many accounts export within an hour. It also makes one export at a time, the others waiting their turn, and `exportGdprZip` makes the pages `inSlices` (read from the database in one go first): keep `exportPages` a generator that yields after each row. Deleting an account is never limited.
- The CSV export and import use the legacy sha256 format, so they need the Telegram id behind the session's account, which is read from the encrypted contact (`identities.contacts`); an account with no Telegram login gets `no_telegram`.
- Both bots' `/tuo` and the site (`/api/account/import-zip`) take a loose CSV or a zip of those files as it is (`isZip`, `Importer.importZip`): user.csv, drinks.csv, groups.csv in that order, other and empty files passed over. `Bun.Archive` unpacks every entry at once, so `zipDirectory` reads the declared sizes first and `IMPORT_ZIP_LIMITS` refuses big ones; Bun refuses an entry that inflates past its declared size. Keep that order if you change it: a few KB of zip can unpack into gigabytes.
- Imported `groups.csv` memberships are adopted only after Telegram confirms them (`groups.md`).
- A suspended account must still be able to export and delete (`restrictions.md`).
- In the Telegram Mini App the exports download through Telegram: a POST to the same route answers a short-lived link (`asDownloadLink`, `telegram-miniapp.md`). The site saves them with `saveFile` from `#lib/app/download.ts`, in Asetukset and on the suspended page alike.
- Old drinks can be deleted automatically (`src/services/olddrinks.ts`, `users.delete_old_months`, off unless chosen; Asetukset on the site and node `ao` in the bots, not for local accounts). Choosing an age deletes at once what is older, so both show the counts and ask first, and the site wants a confirmed session (`confirmed`); turning it off needs none. A job deletes the rest as it ages. The readings and mornings' ratings of the same time go too, and the drinks `DRINKS_LATER_MS` after them: what is kept must still have every drink its numbers are worked out from (a test compares them). The ages (`shared/olddrinks.ts`) are in the privacy text, and none is short enough to cut the year review offered in January.
