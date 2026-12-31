---
paths:
  - "src/lib/chart.ts"
  - "src/lib/render.ts"
  - "src/chartimage.ts"
  - "src/lib/recap.ts"
  - "shared/colors.ts"
  - "web/src/lib/components/charts/Chart.svelte"
  - "web/src/lib/components/charts/SeriesKey.svelte"
  - "web/src/lib/components/ui/CountTo.svelte"
  - "web/src/lib/ui/motion.ts"
  - "web/src/lib/ui/shortlist.ts"
  - "web/src/lib/screen/rowkeys.ts"
  - "test/chart.test.ts"
  - "test/recap.test.ts"
  - "src/lib/trends.ts"
  - "web/src/lib/admin-trends.svelte.ts"
  - "src/lib/growth.ts"
  - "src/services/growth.ts"
  - "web/src/lib/components/pages/AdminGrowth.svelte"
  - "web/src/lib/components/pages/AdminCohorts.svelte"
  - "test/growth.test.ts"
---

# Charts, `/kuvaaja`, `/yhteenveto`, motion

## `/kuvaaja`

- `src/lib/chart.ts` builds the SVG (a pure function), and `src/lib/render.ts` converts it to PNG with resvg, asynchronously (`renderAsync` draws on a thread of its own, so a chart doesn't hold up the event loop: keep it awaited, never the synchronous `Resvg`, and never the picture's `asPng()`, which packs it on the main thread: `encodePng` does that with zlib's threads). Always go through `svgToPng`: it draws one picture at a time, at most 8 million pixels, lets few wait (`RenderBusyError`, a 429 on the site) and frees the drawn pixels, which the garbage collector doesn't see the size of. Without that four charts of a group of 1,000 at once took all of the container's memory and the process was killed. Whose lines and the PNG are `src/chartimage.ts` (no grammY): both bots' /kuvaaja and the website's "Jaa kuvana" (`/api/chart.png`, `/api/groups/:group/chart.png`) use it. The Docker image needs `font-dejavu` for text. After layout changes, render a sample and look at it.
- Line colours come from `shared/colors.ts`, shared with the website's chart: slots 0-9 are the palette validated with the dataviz skill, later slots are generated (golden-angle hues, held to 3:1 contrast in each mode), and `assignColors` gives each person drawn a distinct slot keyed by account, so `/kuvaaja` and the site agree. Dark mode has a second set, `card`, held to 3:1 on the event screen's and Cast's card (`#1d1d21`): `onCard` on `Chart` and `SeriesKey` picks it. The site's own dark cards and the Discord Activity still use `dark`, validated on `#1a1a19`.

## `/yhteenveto` (group/server only)

- A night is noon to noon in Helsinki, last night's until 18:00 (`nightWindow` in `src/lib/recap.ts`, pure, with `summarizeNight`).
- `nightRecap` in `src/bot/commands.ts` builds the text and the chart (`buildPermilleChart` with `range`: no forecast, legend shows peaks) for both bots.
- The website shows the same night on the group's page in the morning (`groups.md`).
- Drinks are listed by `sharedDrinks` (`src/lib/groupyear.ts`) under the year review's rules: only with `MIN_PEOPLE` who drank, only those `SHARED_BY` of them had, and by how many had each, never how many were drunk (in a small group the counts told who drank what). Sizes are merged and `/kalja033`/`/kalja05` and English preset names counted as their Finnish menu presets (`SHORTCUT_NAMES`). The privacy text says groups see them, so keep it in step if that changes.

## Website chart and motion

- Motion lives in `#lib/ui/motion.ts`: the durations (`GLIDE_MS` for the chart and numbers, `REORDER_MS` for rows changing places, `BOARD_MS`), `reducedMotion()` (check it wherever motion is added; it turns all of it off) and `rankWatcher()` (the rows that moved up, which pass over the others).
- `Chart`'s `animate` (screen, discord, cast) glides new data in on `requestAnimationFrame` with plain numbers, so the Chromecast keeps up. Lines reshape in place, and each frame gets a point at its own "now", so the dot stays on its line.
- The server keeps people's curves between two charts of a watched group (`Curves` in `src/lib/chart.ts`), known by everything they are worked out from: a new input of `estimateFor` that isn't in the body or the drinks must go into the key. The charts share the kept curves' points: never change a point in place.
- Its legend list follows `data`, not the frame: a list rebuilt every frame would restart, and so cancel, the entries' flip, so only the values come from the frame.
- Big groups: every line is drawn, but the name list, the box of a picked moment and the spoken label have only the first ones and one's own (`mine`, `#lib/ui/shortlist.ts`, as the group page's members), and nothing glides or counts above `GLIDE_MAX` people (`still` on `CountTo`). When a page of 1,000 members is slow, look for work or elements per member before the drawing: the lines themselves take about 40 ms a frame.
- A page's live view and the chart's frame are `$state.raw`: they are only replaced whole, and a deep `$state` wraps every point of every line in a proxy (at 1,000 members a drink froze the page for 2.6 s, now 50 ms). So never change a part of them in place.
- A screen's rows have no handle, only a name that two people may share: key them with `rowKeys` (`#lib/screen/rowkeys.ts`), as a key used twice takes down the page.
- `#lib/components/ui/CountTo.svelte` counts a number to its new value in step with the chart, and `#lib/components/charts/SeriesKey.svelte` is a line's colour key.
- While the board has rows it is the legend: each row shows its SeriesKey (matched by name, so a name two people share gets none and the chart keeps its legend), and the chart's `legend` is off.
- A finger scrubbing the web chart ticks (`haptic("selection")`) at each full hour and at "now", not at every 15-minute point; never for a mouse.

## The admin page's trend charts

- `GET /api/admin/trends?from=&to=` (`Stats.trends`) counts any range in whole hours, days, weeks or months of Helsinki time, whichever fits its length (`src/lib/trends.ts`, tested over the change of clocks). A new count goes in `ADMIN_TIMED_TRENDS` when its rows have a time of their own, or `ADMIN_DAILY_TRENDS` when only days are counted (never finer than a day). A count that can't be added up over days (`localUsed`) is given as the days' average.
- One `TrendView` (`#lib/admin-trends.svelte.ts`) holds the range of every chart on the page: ready ranges, typed days, zooming and the way back. `AdminTrendRange` steers it, and dragging over an `AdminTrend` with a mouse or pen zooms; a finger reads the values. The server tab's charts (`LoadChart`) have their own window.
- The route has the `admin` guard, not `adminWatching`: these are people's doings, if only as totals. Hours are the finest step for the same reason.
- The CSV and Excel export keeps its fixed 30 days and 72 hours (`dailyActivity`, `hourlyActivity`), whatever the charts show.

## The admin page's growth tab

- `GET /api/admin/growth?from=&to=` (`src/services/growth.ts`; the definitions, with their reasons, are at the top of `src/lib/growth.ts`): whether people and groups stay. Active is having logged a drink, never opening something: `last_active_at` is only the latest use and has no history. Don't optimise for daily use: those who are away are "quiet", never lost.
- An account joined when its terms were accepted (`JOINED_AT`), never at `created_at`, which an import sets to the original bot's. Drinks from before that day are no activity. The other tabs, `/metrics`' history and any new count of new accounts must use it too.
- A share has the number it is known of (`AdminRate`): those whose time to come back isn't over are left out, not counted as gone, and fewer than `RATE_MIN` get none.
- A group is active on a night (noon to noon) when two of its members logged a drink. `group_use_nights` tells apart from it when the group itself was used (`Growth.groupUsed`: a group command, its page, a screen or Activity opened); call it from a new way to use a group, and keep the two numbers apart, as it has no history before 2027. The overview's older "groups where someone logged" is one member's drink anywhere.
- Deleted accounts are only in `account_deletions`, by month. Groups are shown by platform, size and the month they were created (never the day), never by name, and a sign-up's source is never joined to an account (`website-auth.md`).
- What was read is kept 10 minutes (`GROWTH_KEEP_MS`); ranges are worked out from it. Demo: `DEMO_GROWTH=1 bun run web:demo`.
