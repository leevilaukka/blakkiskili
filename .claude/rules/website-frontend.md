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
- A page's data is kept in memory between visits (`#lib/cache.ts`: `cached(key)` to start its state from, `keep(key, answer)` where an answer arrives), so going back to a tab draws it at once and the fresh answer updates it in place; the layout forgets it all when the account changes. Something that changes the data elsewhere keeps or `forget`s the key (leaving a group drops it and the list). A first visit fades in what arrives (`animate-fade-in`, not when it was kept), and "Ladataan…" is `animate-fade-in-late`, so a quick answer never flashes it. `api.config()` is asked once per page load.

## Styling

- The CSP forbids inline styles and scripts, so use classes and CSS variables, not `style="..."` attributes (Svelte's `style:--x={…}` directive is fine: it sets the property from script).
- Styling is Tailwind 4 (`@tailwindcss/vite`), utilities in the markup and no `<style>` blocks.
- `web/src/app.css` replaces Tailwind's palette, type scale and radii with the site's tokens (`bg-surface-2`, `text-secondary`, `border-line`, `text-sm` is 13px on the 14px root…); dark mode redefines those variables, so no `dark:` variants.
- Light or dark can be fixed in Asetukset (`#lib/theme.ts`, this browser's localStorage, applied before the first paint by an inline script in `app.html` that `static.ts` hashes into the CSP); pages that fix their own (screen, Cast) call `applyTheme()` when they let go.
- Its `components` layer has the shared classes: `page`, `card` (+ `card-panel`), `notice`, `btn` (+ `btn-primary`, `btn-danger`, `btn-ghost`, `btn-sm`, `btn-icon`), `sheet` (`#lib/Sheet.svelte`). Number tiles are `#lib/Stat.svelte`.
- Asking before something that can't be undone: `await ask({ text, ok, danger })` from `#lib/confirm.svelte.ts` (the layout's `ConfirmSheet`), never the browser's `confirm()`. `#lib/Sheet.svelte` is the modal behind it: a bottom sheet on phones that can be pulled down, a centred box elsewhere; it opens from `@starting-style`, plays `data-closing` before the dialog closes, and dims the browser's bars and the Mini App's header with the backdrop (`dimBars` in `#lib/theme.ts`; the install popup calls it too). On touch screens an open dialog stops the page behind from scrolling (`html:has(dialog[open])`).
- When one element switches between two values of the same property, use a conditional class array (`class={[cond ? "a" : "b"]}`), never both utilities at once.
- Motion tokens are in `app.css`: `ease-spring` (a damped spring through `linear()`, with a back-out `cubic-bezier` fallback; give it 400-500ms, the settle is part of the curve), `animate-fade-in`, `animate-rise-in`, `animate-fan-out` with the `orbit` utility (the Juo arc), `animate-pop` / `-hop` / `-crown` / `-nudge` / `-breathe`, and `.btn`'s press. `#lib/sparkle.ts` has `sparkle(el)` (a burst of dots, e.g. a star pinned) and `replay(el, cls)` (a one-off animation again). `Stat` with `format` counts its number (`CountTo`). List rows: `animate:flip` plus an intro (Svelte plays an `{#each}` item's intro only when the list was already drawn, so a page's first list isn't animated); outros where only a deliberate removal should animate take their duration from which row is being removed (the logbook's `foldMs`). Prefer a keyframe animation to a class toggled a frame later: it runs on insertion, where a toggle can miss its start state. The global reduced-motion rule there zeroes transitions and animations (durations and delays); Svelte transitions still check `reducedMotion()` (`charts.md`).
- Images come only from our own `/api` (the CSP allows only our own images; see `website-server.md`).
- The Chromecast runs Chrome 92: check newer CSS features against `cast.md`.

## Phones

- The header is sticky and translucent (`bg-surface-1/85`, blurred), padded by `--inset-top`; its bottom line shows once the page is scrolled (`data-scrolled`, the `scrolled:` variant), and `html`'s `scroll-padding-top` keeps anchors below it.
- Under 40rem the header links become a bottom tab bar (`+layout.svelte`: Etusivu, Päiväkirja, Juo, Ryhmät, Asetukset). Ylläpito stays a header icon, and sign-out is in Asetukset except for a suspended account, which has no tabs and keeps the header button.
- Like a phone's own tab bar: tapping the tab whose page is open scrolls it to the top (`scrollToTop` in `#lib/motion.ts`; Juo too), and each tab's page keeps how far down it was, restored when its tab is tapped again (`tabScroll`, in memory, forgotten with the account). Holding a tab or the header shows no selection, link preview or menu.
- Pages change with a View Transition (the layout's `onNavigate`, the `::view-transition` rules in `app.css`): a short slide and fade, back towards where the person came from, between tabs by the tab bar's order. Not for reduced motion, the screens, a change of query only, or a back swipe the browser already animated (`hasUAVisualTransition`). The header, tab bar, drink note and toasts stay put: they get a `view-transition-name` only while `data-nav` is set (the `navigating:` variant), since a named element is captured on its own. A new fixed element at a screen edge should do the same.
- Pull to refresh (`#lib/PullToRefresh.svelte`, in the layout): only in the installed app and the Mini App (a browser tab has its own), and only on a page that registered how, `$effect(() => onRefresh(load))` (`#lib/refresh.svelte.ts`: home, logbook, groups, a group). A circle comes out from under the header; sideways moves, the tab bar and dialogs are left alone, and `data-pull` turns the page's own overscroll off.
- Drinks are logged through `logDrink(request, label)` (`#lib/outbox.svelte.ts`), not `api.log`: a drink that gets no answer (no network, a 502-504, 12 s) waits in IndexedDB (`#lib/outbox-store.ts`, shared with the service worker) dated when it was tapped, with a random `key` the server recognises (`LogDrinkRequest.key`), and is sent when the connection is back (online, back in view, every 30 s, Background Sync). Only to the account it was logged for (`Me.outboxTag`); a local account queues nothing. The note says it waits and its Kumoa takes it out of the queue; the layout shows a notice while any wait. Signing out sends what it can and asks before deleting the rest; deleting the account deletes them.
- `html` has `touch-action: manipulation` (no double-tap zoom). The on-screen keyboard sets `data-keyboard` on `<html>` (`#lib/keyboard.ts`, the `keyboard:` variant), which hides the tab bar; the viewport's `interactive-widget=resizes-content` makes Android shorten the page above the keyboard. Live search fields say Search on the keyboard's Enter and put it away (`enterkeyhint="search"`, `blurOnEnter`), without autocorrect or capitals.
- `app.html` has `viewport-fit=cover`, so anything at a screen edge pads with the safe-area insets: use `var(--inset-bottom)` etc. (`app.css` folds `env(safe-area-inset-*)` and the Mini App's `--tg-inset-*` into `--inset-*`), not `env(safe-area-inset-*)` directly.
- Juo is `#lib/JuoTab.svelte`: a tap opens /log; holding it opens an arc of quick drinks (Toista and up to 4 favourites), and releasing on one logs it. The arc's dimming sits inside the tab bar's stacking context, under the bar's `::before` background.
- What was logged shows in `#lib/DrinkNote.svelte` (store `#lib/drinknote.svelte.ts`, in the layout), fixed above the tab bar (at the bottom on wider screens) with Kumoa: the tab bar and /log both use it, since a drink tapped further down /log would otherwise give no visible sign (people logged one twice). Each note pops up anew, so a repeat is seen. A drink picked from the catalogue shows its Alko photo there (`productId` on `DrinkItem` and `FavoriteItem`, the Activity's answers leave it out); the emoji or letters stay as the fallback.
- Whatever logs or takes back a drink dispatches a `kili:drinks` window event (detail `"tab"` from the tab bar, `"log"` from /log, `"note"` from the note's Kumoa; each listener skips its own) so the rest catch up: /log's Toista, the tab bar's arc, and a local account's home page, which has no stream.
- A drink is a favourite already when one has the same description and amount (`favoriteOf` in `#lib/favorites.ts`, the server's `Favorites.add` rule): /log and the logbook show its star filled (`star-filled`, colour token `star`), and tapping it takes it off.
- The logbook's drink rows swipe (`#lib/SwipeRow.svelte`, touch and pen only): right past a threshold toggles the star when let go; left opens the row on a red Poista, which a tap deletes without the question the trash button asks (opening it was the confirmation; only the latest drink has an undo). The row's own buttons stay for mouse, keyboard and screen readers. A vertical move is left to the scroll (`touch-pan-y`), one row is open at a time, and a touch elsewhere closes it. Swipes between the tab bar's tabs were weighed and left out: the chart's sideways scrub and the OS's edge-swipe back would fight them.
- `haptic()` from `#lib/miniapp.ts`, not `navigator.vibrate` (`telegram-miniapp.md`). On iPhones, which have no vibrate, it toggles a hidden `<input type="checkbox" switch>`, which Safari 18+ answers with a tick of the Taptic Engine.

## Elsewhere

- Motion and the live chart: `charts.md`. Install prompt, service worker, share target, update banner: `pwa.md`. Help, terms and privacy pages: `privacy-texts.md`. Browser error reports: `ops.md`.
