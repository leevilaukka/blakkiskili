// Registers the service worker (src/service-worker), as SvelteKit would by itself, except inside a
// Discord Activity. There the site is served from <application id>.discordsays.com through
// Discord's proxy: a worker would be installed under Discord's origin, caching the whole app there
// and outliving the Activity, for a page that is only ever used live. Nor on the Cast receiver,
// where Google's terms forbid storing anything.
//
// A new deploy is a new worker, which takes over at once (skipWaiting, clients.claim). The page
// keeps running the old code until it reloads, which an installed app or a tab left open for days
// may not do, so `onUpdate` is called to offer it. Browsers look for a new worker only on
// navigations, which this single-page app hardly makes: so also when the page comes back into view,
// at most every CHECK_EVERY_MS.

const CHECK_EVERY_MS = 30 * 60_000;

export function registerServiceWorker(onUpdate?: () => void): void {
  if (!("serviceWorker" in navigator)) return;
  if (location.hostname.endsWith(".discordsays.com") || location.pathname === "/discord" || location.pathname === "/cast") return;
  // No worker yet: the first one taking over is an install, not an update.
  const hadWorker = navigator.serviceWorker.controller !== null;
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
  if (onUpdate && hadWorker) {
    let told = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (told) return;
      told = true;
      onUpdate();
    });
  }
}
