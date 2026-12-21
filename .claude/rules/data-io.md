---
paths:
  - "src/lib/csv.ts"
  - "src/services/importer.ts"
  - "src/server/api/account.ts"
  - "test/csv.test.ts"
  - "test/importer.test.ts"
---

# Import, export, account deletion

- CSV parsing (`src/lib/csv.ts`) enforces `CSV_LIMITS` while reading (columns, rows × columns, cell length); `Importer.peek` reads only the header.
- The installed app on a computer opens `.csv` files at `/settings` (the manifest's `file_handlers`, `pwa.md`) and imports them as the file picker would.
- On the website, data export (zips), import (one raw CSV per request; `Bun.serve`'s body limit is 10 MiB for imports) and account deletion are in `api/account.ts`.
- The personal-data export (`/tiedot` on both bots, Asetukset → Lataa kaikki tiedot) is view-only: `accounts.exportGdpr` gives one JSON document per file (`account.json` lists them all), and `exportGdprZip` packs them with `Bun.Archive` (`format: "zip"`). Anything new stored about an account goes into one of the files, or a new one. The website zips the CSV export (Asetukset) the same way; the bots send the CSV files as they are (`/data`).
- The CSV export and import use the legacy sha256 format, so they need the Telegram id behind the session's account, which is read from the encrypted contact (`identities.contacts`); an account with no Telegram login gets `no_telegram`.
- Imported `groups.csv` memberships are adopted only after Telegram confirms them (`groups.md`).
- A suspended account must still be able to export and delete (`restrictions.md`).
- In the Telegram Mini App the exports download through Telegram: a POST to the same route answers a short-lived link (`asDownloadLink`, `telegram-miniapp.md`). The site saves them with `saveFile` from `#lib/download.ts`, in Asetukset and on the suspended page alike.
