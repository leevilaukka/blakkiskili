// Registers the service worker (src/service-worker), as SvelteKit would by itself, except inside a
// Discord Activity. There the site is served from <application id>.discordsays.com through
// Discord's proxy: a worker would be installed under Discord's origin, caching the whole app there
// and outliving the Activity, for a page that is only ever used live. Nor on the Cast receiver,
// where Google's terms forbid storing anything.

export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return;
  if (location.hostname.endsWith(".discordsays.com") || location.pathname === "/discord" || location.pathname === "/cast") return;
  navigator.serviceWorker.register("/service-worker.js", { type: "module" }).catch(() => {});
}
