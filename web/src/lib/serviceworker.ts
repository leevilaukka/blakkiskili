// Registers the service worker (src/service-worker), as SvelteKit would by itself, except inside a
// Discord Activity. There the site is served from <application id>.discordsays.com through
// Discord's proxy: a worker would be installed under Discord's origin, caching the whole app there
// and outliving the Activity, for a page that is only ever used live. Nor on the Cast receiver,
// where Google's terms forbid storing anything.
//
// A new deploy is a new worker, which takes over at once (skipWaiting, clients.claim) and tells the
// open pages its build ("kili-activated"). A page running another build keeps its old code until it
// reloads, which an installed app or a tab left open for days may not do, so `onUpdate` is called
// to offer it. Not by `controllerchange`: a page that noticed the deploy by its version poll and was
// reloaded onto the new build sees the new worker take over after that reload too, and was offered
// Päivitä twice. Browsers look for a new worker only on
// navigations, which this single-page app hardly makes: so also when the page comes back into view,
// at most every CHECK_EVERY_MS.

import { version } from "$app/env";

const CHECK_EVERY_MS = 30 * 60_000;

export function registerServiceWorker(onUpdate?: () => void): void {
  if (!("serviceWorker" in navigator)) return;
  if (location.hostname.endsWith(".discordsays.com") || location.pathname === "/discord" || location.pathname === "/cast") return;
  navigator.serviceWorker
    .register("/service-worker.js", { type: "module" })
    .then((registration) => {
      if (!onUpdate) return;
      let checked = Date.now();
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || Date.now() - checked < CHECK_EVERY_MS) return;
        checked = Date.now();
        registration.update().catch(() => {});
      });
    })
    .catch(() => {});
  if (onUpdate) {
    // The first worker of all (an install) is this page's own build too.
    let told = false;
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data?.type !== "kili-activated" || e.data.version === version || told) return;
      told = true;
      onUpdate();
    });
  }
}
