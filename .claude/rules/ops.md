---
paths:
  - "src/ops/**"
  - "src/lib/redact.ts"
  - "src/index.ts"
  - "src/server/api/errors.ts"
  - "src/server/sourcemaps.ts"
  - "web/src/lib/app/errorreport.ts"
  - "web/src/lib/app/policyreport.ts"
  - "web/src/lib/app/pagespeed.ts"
  - "web/src/lib/app/pagespeed-core.ts"
  - "shared/pagespeed.ts"
  - "web/src/hooks.client.ts"
  - "web/vite.config.ts"
  - "deploy/**"
  - "test/errors.test.ts"
  - "test/policyreport.test.ts"
  - "test/pagespeed.test.ts"
  - "test/ops.test.ts"
  - "test/traffic.test.ts"
  - "test/loadhistory.test.ts"
  - "test/metrics.test.ts"
  - "test/metricsbackfill.test.ts"
  - "web/src/lib/components/pages/AdminServer.svelte"
  - "web/src/lib/components/charts/LoadChart.svelte"
  - "test/redact.test.ts"
---

# Operations: error reporting, crashes, logging

Operations (backups, secrets, server, incidents) are documented in `deploy/RUNBOOK.md`.

## Loading times of real visits (`shared/pagespeed.ts`)

- `web/src/lib/app/pagespeed.ts` measures the Core Web Vitals (LCP, INP, CLS) of a page load and posts them once, when the page is first hidden, to `POST /api/page-speed` (anyone, no cookies). The layout imports it a second after the first page, so it costs the opening nothing. Not on screens, Cast or the Activity, nor for a page opened in the background or left within that second.
- The server sorts each number into a step (`SPEED_STEPS`) and keeps only a day's count per page, window width and step (`page_speed_usage`), never one visit's numbers. `/admin` (Ominaisuudet) shows 30 days' p75 as a step's upper end. Moving the edges is safe (rows hold the edge they were counted at), but "good" must stay one of them.
- The page is the route the visit began on, also for INP and CLS, which are of the whole visit. A new page to follow goes in `SPEED_PAGES` and `T.admin.page_speed.pages`.
- Playwright doesn't show the request, as the page is closing: wrap `fetch` in the page, or look at `/admin`.

## Error reporting (`src/ops/errors.ts`, RUNBOOK §6)

- Errors nothing handled reach the admins (Telegram, then Discord DMs) through `ErrorReporter`, from:
  - the Telegram bot's `bot.catch` (not network errors or 403s);
  - failed Discord interactions;
  - website handlers (caught in `toBun` in `app.ts`, answered 500);
  - browsers (`web/src/lib/app/errorreport.ts` and `hooks.client.ts` → `POST /api/client-errors`, `src/server/api/errors.ts`, which maps the frames to source lines with the build's source maps: `sourcemap: "hidden"` in `web/vite.config.ts`, read by `src/server/sourcemaps.ts`, never served by `static.ts`).
- What the site's Content-Security-Policy blocked comes the same way, as `SecurityPolicyViolation` (`policyreport.ts`, `test/policyreport.test.ts`): the rule, the blocked site's origin (never the address) and the place in our script. Only when the browser names one of our own `/_app/` scripts as the source, as extensions cause violations on every page. So it doesn't see a blocked **picture** (Chromium names no script for those), anything in `app.html` itself, or what is blocked before the app's code runs: after changing the policy, still look at the console.
- A report says where by a label (`updateLabel`, `interactionLabel`, the route's pattern, the page's route id), never an id, a callback's argument, typed text or an address; keep it that way, as the privacy text (website part) promises for browsers.
- Grouped by fingerprint, one message per bug per 6 h with the count, a budget per hour (browsers their own, marked unverified).
- Crashes and unclean stops are written to `crashes.json` next to the database (`src/ops/crashes.ts`) and told on the next start.

## Performance check

- `scripts/bench.ts` measures the parts whose cost grows (histories, big groups, live streams, pictures, imports, the outbox) with synthetic data; run it before and after a change to one of them, on the same machine with nothing else running (beside the test suite the times were four times too long). `countQueries` in `test/helpers.ts` keeps their queries and rows in check in the tests.
- `deploy/perfcheck.sh` (host) and `src/ops/perfcheck.ts` (inside the container, which has only `src/`) check the server's and the bot's speed; RUNBOOK §6 "Sluggish or not answering". Both change nothing: the live database is opened read-only, the disk test uses a scratch file it deletes, and nothing personal is read or printed. A new check that needs a token goes through `describeError` like the rest.

## Counts (`src/ops/traffic.ts`, RUNBOOK §6)

- Every API answer is counted in `toBun` (`app.ts`) by route pattern, status and time, and the "web traffic" job logs the counts every ten minutes (`[traffic]`, JSON) and tells the admins of a route with 300 refusals (429). Never add an account, address, id or anything from a request to it: a status of its own is how a new case becomes visible (a drink sent again is 200, a new one 201).
- The same line has how long the event loop kept others waiting and how long requests, group boards, personal pages, pictures, Telegram updates and calls, and Discord interactions took (`src/ops/load.ts`, `loopMs`, `workMs`, `counts`): numbers only, and as counts of how many took about so long, so it stays cheap. A new kind of heavy work can be timed with `load.timed` or `timedAsync`.
- `/admin` → Palvelin shows the last three days of it (`LoadHistory`, `src/ops/loadhistory.ts`; `GET /api/admin/load`), with the server's processor, memory and disk (`src/ops/machine.ts`, null where it can't be read) and the jobs' latest runs (`JobLog`). The periods are in `load.json` next to the database: not in it, so no migration and not in the backups. Its "Nyt" tiles ask `GET /api/admin/load/now` every 3 s while the tab is in sight: processor counters, from two of which the page takes the use (`web/src/lib/loadnow.ts`). That route is left out of the numbers unless it fails (`WATCHING` in `app.ts`), and it goes on for 12 hours after the passkey was used, not ten minutes (`adminWatching`, `website-auth.md`). It is a `quiet` call: after that it stops instead of asking for the passkey. Raise `VERSION` there when old periods can't be shown any more. A number that matters gets a chart in `AdminServer.svelte`, whose limits are RUNBOOK §6's: change both. `DEMO_PORT=… PASSKEYS=0 bun run web:demo` has made-up days in it (`DEMO_LOAD=0`: none yet).
- The same numbers are at `:METRICS_PORT/metrics` for Prometheus (`src/ops/metrics.ts`, RUNBOOK §14), as totals since the start: `load.totals()`, `traffic.totals()`. A name or label there is used by Grafana (`deploy/grafana/`, copied by hand to where it runs) and has its history in Prometheus: add new ones, don't rename. No label may hold an account, address, id or anything else with endless values. How much the bots and the site are used is `Stats.usage()`, cached for five minutes (`USAGE_EVERY_MS`): totals only, no drink names, largest drinkers or readings, and what can be deleted is a gauge, not a counter. `src/ops/metricsbackfill.ts` works out their history for Prometheus (`deploy/grafana/backfill.sh`, once): it imports nothing of ours, as it is piped to the running container, and its names and labels must stay those of `metrics.ts`. The port has no password: it is published on the server's localhost only, never on the website's port.
- Reading a page must not change what is measured: `view` uses `peek`, only the job uses `take`.
- A job still running after five more of its turns is reported as an error (`scheduler.ts`), as it would never run again.

## Logging

- Never log a raw Bot API error or URL: they contain the token. Log `describeError(e)` (`src/lib/redact.ts`); `installLogRedaction` in `src/index.ts` masks the token in all console output as a safety net, and admin alerts are redacted too.
- A new secret in the configuration goes in `configSecrets` (`src/config.ts`), which is what gets masked.
- An error's message can quote what someone typed (a JSON error does): `errorText` (`src/lib/errortext.ts`, used by `describeError`) leaves a `SyntaxError`'s out, and `scrubMessage` does for browser reports. Services, which must not import grammY, log `errorText(e)`.
- Discord interaction tokens are masked by `redact()` too (`discord.md`).
