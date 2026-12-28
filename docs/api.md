# API for your own scripts

An API to your own account, for example for a home dashboard or a button that logs a beer. It is opened with a personal token made on the website: *Asetukset → API-avaimet* (Settings → API tokens). The token is shown once.

```
curl -H "Authorization: Bearer kili_…" https://<site>/api/v1/estimate
```

- A token reads your estimate, your drinks and your favourites. It logs drinks, or adds and removes favourites, only if you allowed that when making it; the two are allowed separately. It can't change or delete anything else, and it shows nothing about your groups.
- It expires in 30, 90 or 365 days. Deleting it in Settings, or signing out everywhere, ends it at once.
- An account can have 10, and they share 120 requests a minute.
- There are no CORS headers: call it from a program, not from another website's page.
- Reading with a token doesn't count as using the account, so it doesn't keep an unused account from being deleted. Logging a drink does; changing favourites doesn't.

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

`soberAt` is null when the estimate is zero. The session is the drinks since the last pause of six hours; without one, `startedAt` is null. The estimate is only that: never use it to decide whether you can drive.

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

Or one of your favourites, by its `id` in [their list](#get-apiv1favorites):

```
curl -H "Authorization: Bearer kili_…" -H "Content-Type: application/json" \
  -d '{ "favoriteId": 7 }' https://<site>/api/v1/drinks
```

| Field | |
| --- | --- |
| `favoriteId` | The favourite to log, with its name, amount and kcal. Send it in place of `cl`, `percent` and `name`, not with them |
| `cl` | Required without `favoriteId`. The size in centilitres, more than 0 and at most 250 |
| `percent` | Required without `favoriteId`. Alcohol by volume, more than 0 and less than 100 |
| `name` | At most 60 characters. Without it, the drink is named by its size |
| `time` | When it was drunk, with a zone, at most a week ago. Now by default |
| `key` | 16-64 letters, digits, `-` or `_`, new for each drink. If you send the same key again, for example after a lost connection, the drink isn't logged twice |

It answers 201 and the drink as in the list, or 200 when its `key` had been logged already. A drink is deleted on the website or in the bots, not with a token.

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
| 403 | `read_only` | The token isn't allowed to do this: log drinks, or change favourites |
| 404 | `not_found` | You have no such drink or favourite |
| 409 | `favorites_full` | You already have as many favourites as you can: remove one first |
| 410 | `taken_back` | The drink with this `key` has been deleted |
| 422 | `invalid_amount`, `too_much` | The size or the strength isn't allowed, or there is too much alcohol for one drink |
| 422 | `invalid_name`, `invalid_time` | The name or the time isn't allowed |
| 429 | `rate_limited` | Too many requests: wait a minute |
