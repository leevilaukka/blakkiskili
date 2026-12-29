# API for your own scripts

An API to your own account, for example for a home dashboard or a button that logs a beer. It is opened with a personal token made on the website: *Asetukset → API-avaimet* (Settings → API tokens). The token is shown once.

```
curl -H "Authorization: Bearer kili_…" https://<site>/api/v1/estimate
```

- When making a token you choose what it sees: your estimate, drinks, favourites and mixed drinks, or only the estimate (`/estimate` and `/curve`). A display on a wall needs only that.
- It logs drinks and takes back those it logged, adds and removes favourites, or adds products for barcodes, only if you allowed that when making it; each is allowed separately. It can't change or delete anything else, and it shows nothing about your groups.
- It expires in 30, 90 or 365 days. If it has been used, you get a message a week before from the bot (or as a notification, if you have them on), and Settings offers a new one with the same choices. Deleting it in Settings, or signing out everywhere, ends it at once.
- An account can have 10, and they share 120 requests a minute.
- There are no CORS headers: call it from a program, not from another website's page.
- Reading with a token doesn't count as using the account, so it doesn't keep an unused account from being deleted. Logging a drink does; changing favourites or adding products doesn't.

New fields may be added to the answers. Those listed here won't be renamed or removed within `/api/v1`. Times are ISO 8601 in UTC.

## `GET /api/v1/estimate`

```json
{
  "time": "2026-12-28T20:00:00.000Z",
  "permille": 0.4231,
  "soberAt": "2026-12-28T23:10:00.000Z",
  "session": { "startedAt": "2026-12-28T18:00:00.000Z", "drinks": 3, "standardDrinks": 3.5 }
}
```

`soberAt` is null when the estimate is zero. The session is the drinks since the last pause of six hours; without one, `startedAt` is null. For a token that sees only the estimate, `session` itself is null. The estimate is only that: never use it to decide whether you can drive.

## `GET /api/v1/curve`

The curve of the home page: the estimate over the last 24 hours and the next 12, as it goes if you drink nothing more. A point every quarter of an hour, and one for now (`time`), after which the points are a forecast.

```json
{
  "time": "2026-12-28T20:05:00.000Z",
  "points": [{ "time": "2026-12-27T20:00:00.000Z", "permille": 0 }, { "time": "2026-12-27T20:15:00.000Z", "permille": 0 }]
}
```

## `GET /api/v1/totals`

What you drank by day, week or month, the current one first and empty ones included.

| Parameter | |
| --- | --- |
| `by` | `day` (by default), `week` or `month` |
| `count` | How many of them, 30 by default and at most 366 |

```json
{ "by": "week", "totals": [{ "from": "2026-12-28", "drinks": 3, "alcoholGrams": 42, "standardDrinks": 3.5 }] }
```

`from` is the first date. A day runs from noon to noon in Finnish time, so a drink at 1 a.m. belongs to the evening before. Weeks begin on Monday.

## `GET /api/v1/drinks`

Newest first. All parameters are optional:

| Parameter | |
| --- | --- |
| `from`, `to` | Times with a zone, `2026-12-01T00:00:00Z` or `…+02:00`; `from` is included, `to` isn't |
| `limit` | How many, 100 by default and at most 200 |
| `before` | The previous page's `next` |

```json
{
  "drinks": [
    { "id": 123, "time": "2026-12-28T19:30:00.000Z", "description": "Olut 33cl 4.7%", "alcoholGrams": 12.2, "standardDrinks": 1.02, "kcal": 140 }
  ],
  "next": null
}
```

`kcal` is null when it isn't known. `next` is null on the last page.

## `POST /api/v1/drinks`

Logs a drink. The token must be allowed to.

```
curl -H "Authorization: Bearer kili_…" -H "Content-Type: application/json" \
  -d '{ "cl": 33, "percent": 4.7, "name": "Olut" }' https://<site>/api/v1/drinks
```

Send one of these to say what it was:

| Body | |
| --- | --- |
| `{ "cl": 33, "percent": 4.7, "name": "Olut" }` | An amount; `name` is optional |
| `{ "favoriteId": 7 }` | One of your favourites, by its `id` in [their list](#get-apiv1favorites) |
| `{ "mixId": 2 }` | One of your mixed drinks, by its `id` in [their list](#get-apiv1mixes) |
| `{ "ean": "6410000000018" }` | A barcode, for a scanner by the fridge: products of Alko and those users have added |

| Field | |
| --- | --- |
| `cl` | The size in centilitres, more than 0 and at most 250. With a barcode it is how much of the product you drank, at most 200: needed when the package isn't one drink (a bottle of wine), otherwise the whole can or bottle by default |
| `ean` | The barcode's digits as text: EAN-13, EAN-8 or UPC-A. At most 30 a minute |
| `percent` | Alcohol by volume, more than 0 and less than 100 |
| `name` | At most 60 characters. Without it, the drink is named by its size |
| `time` | When it was drunk, with a zone, at most a week ago. Now by default |
| `key` | 16-64 letters, digits, `-` or `_`, new for each drink. If you send the same key again, for example after a lost connection, the drink isn't logged twice. You need it to take the drink back |

It answers 201 and the drink as in the list, or 200 when its `key` had been logged already.

## `DELETE /api/v1/drinks/key/<key>`

Takes back the drink you logged with this `key`, for example after a mis-press. The token must be allowed to log drinks.

It answers `{ "ok": true, "deleted": true }`. `deleted` is false when there was no such drink, and that isn't an error: if the drink is still on its way, it won't be logged any more. A key taken back can't be used again. A drink from more than 8 days ago can't be taken back; other drinks are deleted on the website or in the bots.

## `POST /api/v1/products`

Adds a product for a barcode nobody knows, for example when logging one answered `unknown_barcode`. The token must be allowed to. **Everyone who uses the site and the bots sees the product**, and it stays even if you delete your account, so check the size and the strength on the label.

```
curl -H "Authorization: Bearer kili_…" -H "Content-Type: application/json" \
  -d '{ "ean": "4006381333931", "kind": "beer", "name": "Kotiolut", "cl": 33, "percent": 5 }' \
  https://<site>/api/v1/products
```

| Field | |
| --- | --- |
| `ean` | The barcode's digits as text: EAN-13, EAN-8 or UPC-A |
| `kind` | `beer` (ciders and long drinks too), `wine`, `sparkling`, `spirits` or `other` |
| `name` | At most 60 characters |
| `cl` | The size of one can or bottle, 1-500 |
| `percent` | Alcohol by volume, 1-99 |
| `kcal100` | Optional: kcal in 100 ml, less than 1000 |

It answers 201 and the product, or 200 when you have already added just the same. A product there already, Alko's or a user's, isn't changed: fix or delete yours on the website or in the bots. You can add 20 a day with tokens, and an account has a limit in all, which an admin can lift. Admins' tokens have the same limits.

## `GET /api/v1/mixes`

The mixed drinks you have made on the website.

```json
{ "mixes": [{ "id": 2, "name": "Gin tonic", "cl": 20, "alcoholGrams": 12.6, "standardDrinks": 1.05, "kcal": null }] }
```

## `GET /api/v1/favorites`

Your favourites, the oldest first. `max` is how many you can have.

```json
{
  "favorites": [{ "id": 7, "description": "Olut 33cl 4.7%", "alcoholGrams": 12.2, "standardDrinks": 1.02, "kcal": 140 }],
  "max": 8
}
```

## `POST /api/v1/favorites`

Adds a favourite. The token must be allowed to. Send either a drink you have logged, `{ "drinkId": 123 }` (its `id` in the list of drinks), or `cl`, `percent` and an optional `name`, with the same limits as when logging a drink:

```
curl -H "Authorization: Bearer kili_…" -H "Content-Type: application/json" \
  -d '{ "cl": 33, "percent": 4.7, "name": "Olut" }' https://<site>/api/v1/favorites
```

It answers 201 and the favourite as in the list, or 200 when you already have one with the same name and amount of alcohol.

## `DELETE /api/v1/favorites/<id>`

Removes a favourite and answers `{ "ok": true }`. The token must be allowed to. To change a favourite, remove it and add a new one.

## Errors

`{ "error": "<code>" }` with the status:

| Status | Code | |
| --- | --- | --- |
| 400 | `bad_request` | A parameter or the body isn't valid |
| 401 | `unauthorized` | The token is missing, wrong, expired or deleted |
| 403 | `suspended` | The account is suspended |
| 403 | `estimate_only` | The token sees only the estimate |
| 403 | `read_only` | The token isn't allowed to do this: log drinks, change favourites or add products |
| 403 | `products_restricted` | An admin has stopped you from adding products |
| 404 | `not_found` | You have no such drink, favourite or mixed drink |
| 404 | `unknown_barcode` | The product isn't known, or Alko has stopped selling it |
| 409 | `favorites_full` | You already have as many favourites as you can: remove one first |
| 409 | `product_exists` | The barcode has a product already: log it with its `ean` |
| 409 | `too_many_products`, `products_full` | You have added as many products as you can, or there is no room for more |
| 409 | `too_old` | The drink is too old to be taken back |
| 410 | `taken_back` | The drink with this `key` has been deleted |
| 422 | `invalid_amount`, `too_much` | The size or the strength isn't allowed, or there is too much alcohol for one drink |
| 422 | `invalid_name`, `invalid_time` | The name or the time isn't allowed |
| 422 | `invalid_barcode`, `alcohol_free` | The digits aren't a barcode, or the product has no alcohol |
| 422 | `invalid_product_name`, `invalid_size`, `invalid_abv`, `invalid_kcal`, `no_serving` | The new product's name, size, strength or energy isn't allowed, or one drink of it would have too much alcohol |
| 422 | `size_needed` | The package isn't one drink: send `cl` too |
| 429 | `rate_limited`, `barcode_rate_limited` | Too many requests: wait a minute |
| 429 | `too_many_today` | You have added 20 products today |
| 503 | `barcode_unavailable` | The barcode couldn't be looked up now: try again later |
