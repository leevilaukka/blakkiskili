---
paths:
  - "web/src/**"
  - "web/vite.config.ts"
  - "web/postcss.config.js"
  - "web/package.json"
---

# Website: frontend

## Svelte and TypeScript

- SvelteKit 3 has no `$lib`: use `#lib/...`.
- Web has TypeScript 5 (SvelteKit needs its JS API); the root has 7 and excludes `web/`.
- API calls go through `#lib/api.ts`; a local account's calls go to the browser (`local-accounts.md`).

## Styling

- The CSP forbids inline styles and scripts, so use classes and CSS variables, not `style="..."` attributes (Svelte's `style:--x={…}` directive is fine: it sets the property from script).
- Styling is Tailwind 4 (`@tailwindcss/vite`), utilities in the markup and no `<style>` blocks.
- `web/src/app.css` replaces Tailwind's palette, type scale and radii with the site's tokens (`bg-surface-2`, `text-secondary`, `border-line`, `text-sm` is 13px on the 14px root…); dark mode redefines those variables, so no `dark:` variants.
- Light or dark can be fixed in Asetukset (`#lib/theme.ts`, this browser's localStorage, applied before the first paint by an inline script in `app.html` that `static.ts` hashes into the CSP); pages that fix their own (screen, Cast) call `applyTheme()` when they let go.
- Its `components` layer has the shared classes: `page`, `card` (+ `card-panel`), `notice`, `btn` (+ `btn-primary`, `btn-danger`, `btn-ghost`, `btn-sm`, `btn-icon`). Number tiles are `#lib/Stat.svelte`.
- When one element switches between two values of the same property, use a conditional class array (`class={[cond ? "a" : "b"]}`), never both utilities at once.
- Motion tokens are in `app.css`: `ease-spring` (a damped spring through `linear()`, with a back-out `cubic-bezier` fallback; give it 400-500ms, the settle is part of the curve), `animate-fade-in`, `animate-rise-in`, `animate-fan-out` with the `orbit` utility (the Juo arc), `animate-pop` / `-hop` / `-crown` / `-nudge` / `-breathe`, and `.btn`'s press. `#lib/sparkle.ts` has `sparkle(el)` (a burst of dots, e.g. a star pinned) and `replay(el, cls)` (a one-off animation again). `Stat` with `format` counts its number (`CountTo`). List rows: `animate:flip` plus an intro (Svelte plays an `{#each}` item's intro only when the list was already drawn, so a page's first list isn't animated); outros where only a deliberate removal should animate take their duration from which row is being removed (the logbook's `foldMs`). Prefer a keyframe animation to a class toggled a frame later: it runs on insertion, where a toggle can miss its start state. The global reduced-motion rule there zeroes transitions and animations (durations and delays); Svelte transitions still check `reducedMotion()` (`charts.md`).
- Images come only from our own `/api` (the CSP allows only our own images; see `website-server.md`).
- The Chromecast runs Chrome 92: check newer CSS features against `cast.md`.

## Phones

- Under 40rem the header links become a bottom tab bar (`+layout.svelte`: Etusivu, Päiväkirja, Juo, Ryhmät, Asetukset). Ylläpito stays a header icon, and sign-out is in Asetukset except for a suspended account, which has no tabs and keeps the header button.
- `app.html` has `viewport-fit=cover`, so anything at a screen edge pads with the safe-area insets: use `var(--inset-bottom)` etc. (`app.css` folds `env(safe-area-inset-*)` and the Mini App's `--tg-inset-*` into `--inset-*`), not `env(safe-area-inset-*)` directly.
- Juo is `#lib/JuoTab.svelte`: a tap opens /log; holding it opens an arc of quick drinks (Toista and up to 4 favourites), and releasing on one logs it. The arc's dimming sits inside the tab bar's stacking context, under the bar's `::before` background.
- What was logged shows in `#lib/DrinkNote.svelte` (store `#lib/drinknote.svelte.ts`, in the layout), fixed above the tab bar (at the bottom on wider screens) with Kumoa: the tab bar and /log both use it, since a drink tapped further down /log would otherwise give no visible sign (people logged one twice). Each note pops up anew, so a repeat is seen. A drink picked from the catalogue shows its Alko photo there (`productId` on `DrinkItem` and `FavoriteItem`, the Activity's answers leave it out); the emoji or letters stay as the fallback.
- Whatever logs or takes back a drink dispatches a `kili:drinks` window event (detail `"tab"` from the tab bar, `"log"` from /log, `"note"` from the note's Kumoa; each listener skips its own) so the rest catch up: /log's Toista, the tab bar's arc, and a local account's home page, which has no stream.
- A drink is a favourite already when one has the same description and amount (`favoriteOf` in `#lib/favorites.ts`, the server's `Favorites.add` rule): /log and the logbook show its star filled (`star-filled`, colour token `star`), and tapping it takes it off.
- `haptic()` from `#lib/miniapp.ts`, not `navigator.vibrate` (`telegram-miniapp.md`).

## Elsewhere

- Motion and the live chart: `charts.md`. Install prompt, service worker, share target, update banner: `pwa.md`. Help, terms and privacy pages: `privacy-texts.md`. Browser error reports: `ops.md`.
