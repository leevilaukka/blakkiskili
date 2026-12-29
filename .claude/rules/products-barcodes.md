---
paths:
  - "src/services/products.ts"
  - "src/services/barcodes.ts"
  - "src/services/customproducts.ts"
  - "src/services/drinks.ts"
  - "src/lib/servings.ts"
  - "src/lib/catalog.ts"
  - "src/lib/ean.ts"
  - "src/bot/inline.ts"
  - "src/bot/barcode.ts"
  - "src/bot/menu/products.ts"
  - "src/bot/menu/customproducts.ts"
  - "src/server/api/barcodes.ts"
  - "src/server/api/products.ts"
  - "web/src/lib/drinks/barcode.ts"
  - "web/src/lib/components/drinks/BarcodePanel.svelte"
  - "web/src/lib/components/drinks/BarcodeScanner.svelte"
  - "web/src/lib/components/ui/CodeReader.svelte"
  - "web/src/lib/components/drinks/CustomProductForm.svelte"
  - "web/src/lib/components/drinks/ProductCard.svelte"
  - "web/src/lib/components/pages/AdminProducts.svelte"
  - "test/barcodes.test.ts"
  - "test/products.test.ts"
---

# Alko catalogue, barcodes, user-added products

## Catalogue

- `src/services/products.ts`: load, refresh and search over Alkometriikka's data.minimal.json, columns looked up by name. Removed products have a null `Tila`: found by number or EAN, never in search. Unknown `Tyyppi` becomes "Muut".
- `src/lib/servings.ts`: product → servings with alcohol, kcal and price, the merging of package sizes into one `CatalogDrink`, and the logged description.
- `src/bot/inline.ts`: inline mode (on Discord, autocomplete on `/juoma`).
- Drinks picked from the catalogue store `product_id`. Every logging path passes `kcal` to `drinks.add` (the serving's or preset's; null for custom drinks).

## Barcodes

- The catalogue's EAN column first (`Products.productIdByEan`), then `src/services/barcodes.ts`, which asks Alkometriikka's API Worker (`GET /gtin/{ean}` → `{id}`, 404 unknown, 429 rate limited per IP, see alkometriikka `docs/api-worker.md`) and caches answers in memory. The request carries `ALKOMETRIIKKA_API_TOKEN` as a bearer token: without the right one the Worker answers 429 to everything but its own site's pages, which looks the same as the rate limit. Nothing user-specific is sent; if you change what is sent to the Worker, update the privacy text in `src/strings.ts`.
- `src/lib/ean.ts` must accept what the Worker accepts (EAN-8/13; UPC-A is padded to 13).
- Menu view is `barcodeView` in `src/bot/menu/products.ts` (adding and reporting products: `customproducts.ts` there); photo decoding is in `src/bot/barcode.ts` and replaced via `BotOptions.barcodeIO` in tests.
- Lookup order in `barcodeView`: catalogue EAN, then user-added products, then the Worker.
- The website does the same lookup in `matchEan` in `src/server/api/barcodes.ts`, also for scripts (`/api/v1/drinks` with `ean`; `scannedServing` picks the amount) (`/api/barcodes/<ean>`, `PUT`/`DELETE …/product`); keep it in step with `barcodeView`. It decodes camera frames and photos in the browser (`web/src/lib/drinks/barcode.ts`, `CodeReader`, which also reads QR invites on `/groups`) and sends only the number.
- The camera's light (*Valo* in `CodeReader`) shows only where the open camera says it has one (`hasLight` in `web/src/lib/drinks/camera.ts`), asked once the video plays. Set `torch` alone: Chrome refuses it together with the picture's size.

## User-added products

- `src/services/customproducts.ts`, table `custom_products`, shared by all users, never sent to Alkometriikka.
- A user-added product becomes a `CatalogDrink` with id `e<ean>` (`customCatalogDrink` in `servings.ts`), so look drinks up with `findDrink` in `menu.ts`, not `products.get`; its drinks store `product_id` NULL (only Alko numbers go there).
- A new one is allowed only where `alkoKnows` says "no" (the Worker is asked too, so a crafted request can't shadow an Alko product).
- `PRODUCTS_PER_ACCOUNT` and `PRODUCTS_MAX` cap creation, except for admins and adders an admin has verified on `/admin` (table `trusted_product_adders`, `CustomProducts.setTrusted`; the page lists only adders at `ADDERS_SHOWN_FROM` products or more, and the verified; the admin API names adders by an HMAC ref, never the account id).
- Hitting a limit messages the admins (`limitNotice` in `src/bot/admin.ts`, once a day per person or for the total cap, in memory); verifying someone messages them in private (`messageAccount`, `WebAppOptions.messageAccount`).
- Users who can't edit a user-added product get "Ilmoita virheestä" (`CustomProducts.report`, table `custom_product_reports`, one open report per user and product, admins never see who reported): a new report messages the admins with `notifyAdmins` in `src/bot/admin.ts` (the website gets it as `WebAppOptions.notifyAdmins`), and admins read and clear reports on `/admin`. The notice leaves out what the person wrote, which would stay in the admins' chats (only without the website is it there: no admin page to read it on). Reports nobody handles go after `REPORT_KEEP_DAYS` (`pruneReports`, `src/index.ts`); the privacy text says so.
- Restriction scopes `products` and `reports` are enforced in `CustomProducts.save`/`report` (see `restrictions.md`).
