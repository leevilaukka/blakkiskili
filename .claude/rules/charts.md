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
  - "test/chart.test.ts"
  - "test/recap.test.ts"
---

# Charts, `/kuvaaja`, `/yhteenveto`, motion

## `/kuvaaja`

- `src/lib/chart.ts` builds the SVG (a pure function), and `src/lib/render.ts` converts it to PNG with resvg, asynchronously (`renderAsync` draws on a thread of its own, so a chart doesn't hold up the event loop: keep it awaited, never the synchronous `Resvg`). Whose lines and the PNG are `src/chartimage.ts` (no grammY): both bots' /kuvaaja and the website's "Jaa kuvana" (`/api/chart.png`, `/api/groups/:group/chart.png`) use it. The Docker image needs `font-dejavu` for text. After layout changes, render a sample and look at it.
- Line colours come from `shared/colors.ts`, shared with the website's chart: slots 0-9 are the palette validated with the dataviz skill, later slots are generated (golden-angle hues, held to 3:1 contrast in each mode), and `assignColors` gives each person drawn a distinct slot keyed by account, so `/kuvaaja` and the site agree. Dark mode has a second set, `card`, held to 3:1 on the event screen's and Cast's card (`#1d1d21`): `onCard` on `Chart` and `SeriesKey` picks it. The site's own dark cards and the Discord Activity still use `dark`, validated on `#1a1a19`.

## `/yhteenveto` (group/server only)

- A night is noon to noon in Helsinki, last night's until 18:00 (`nightWindow` in `src/lib/recap.ts`, pure, with `summarizeNight`).
- `nightRecap` in `src/bot/commands.ts` builds the text and the chart (`buildPermilleChart` with `range`: no forecast, legend shows peaks) for both bots.
- The website shows the same night on the group's page in the morning (`groups.md`).
- Drinks are listed by `sharedDrinks` (`src/lib/groupyear.ts`) under the year review's rules: only with `MIN_PEOPLE` who drank, only those `SHARED_BY` of them had, and by how many had each, never how many were drunk (in a small group the counts told who drank what). Sizes are merged and `/kalja033`/`/kalja05` and English preset names counted as their Finnish menu presets (`SHORTCUT_NAMES`). The privacy text says groups see them, so keep it in step if that changes.

## Website chart and motion

- Motion lives in `#lib/ui/motion.ts`: the durations (`GLIDE_MS` for the chart and numbers, `REORDER_MS` for rows changing places, `BOARD_MS`), `reducedMotion()` (check it wherever motion is added; it turns all of it off) and `rankWatcher()` (the rows that moved up, which pass over the others).
- `Chart`'s `animate` (screen, discord, cast) glides new data in on `requestAnimationFrame` with plain numbers, so the Chromecast keeps up. Lines reshape in place, and each frame gets a point at its own "now", so the dot stays on its line.
- The server keeps people's curves between two charts of a watched group (`Curves` in `src/lib/chart.ts`), known by everything they are worked out from: a new input of `estimateFor` that isn't in the body or the drinks must go into the key.
- Its legend list follows `data`, not the frame: a list rebuilt every frame would restart, and so cancel, the entries' flip, so only the values come from the frame.
- `#lib/components/ui/CountTo.svelte` counts a number to its new value in step with the chart, and `#lib/components/charts/SeriesKey.svelte` is a line's colour key.
- While the board has rows it is the legend: each row shows its SeriesKey (matched by name, so a name two people share gets none and the chart keeps its legend), and the chart's `legend` is off.
- A finger scrubbing the web chart ticks (`haptic("selection")`) at each full hour and at "now", not at every 15-minute point; never for a mouse.
