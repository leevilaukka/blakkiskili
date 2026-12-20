---
paths:
  - "web/src/routes/cast/**"
  - "web/src/lib/cast.ts"
  - "web/postcss.config.js"
  - "test/cast.test.ts"
---

# Google Cast

`CAST_APP_ID`; RUNBOOK §11.

- Our receiver is `web/src/routes/cast` and the sender `web/src/routes/cast/send`, joined by `web/src/lib/cast.ts`.
- Only those two paths may run Google's scripts (`CAST_POLICIES` in `src/server/static.ts`; the service worker never keeps them as the shell), so reach the sender with a full page load and link away from it with `data-sveltekit-reload`.
- The receiver gets the screen token in a Cast message, keeps it in memory and uses it as a Bearer token (`watchScreen`), stores nothing (no service worker) and shows no ranked list. Against burn-in it moves the picture, swaps the heading's side and closes after an hour with everyone at zero.
- Changing what Google gets means updating `S.privacy_cast`.
- The Chromecast runs old Chromium (Chrome 92 on a Chromecast 4K): `web/postcss.config.js` flattens Tailwind's `@layer`s (without it TVs show unstyled pages), so check newer CSS features against that. The receiver covers the whole screen to hide the SDK's unstyled overlay.
- The chart's `animate` glides on `requestAnimationFrame` with plain numbers so the Chromecast keeps up (see `charts.md`).
