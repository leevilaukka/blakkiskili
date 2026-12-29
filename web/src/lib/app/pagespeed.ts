// How long the site takes to open for real people: the browser's own measurements of this page
// load, sent once, when the page is first hidden or left (the last moment that is sure to come),
// and counted per day without who (POST /api/page-speed, shared/pagespeed.ts, shown on /admin).
// The layout loads this after the first page, so it costs the opening nothing: the browser keeps
// what happened before (`buffered`). Not on screens, the Cast pages or the Discord Activity.

import { SPEED_PAGES, type PageSpeedRequest, type SpeedPage } from "#shared/pagespeed.ts";
import { shiftScore, slowestTap } from "./pagespeed-core.ts";

type Shift = PerformanceEntry & { value: number; hadRecentInput: boolean };
type Tap = PerformanceEntry & { interactionId?: number };

let started = false;

/** `route`: the SvelteKit route id of the page the visit began on. */
export function measurePageSpeed(route: string | null): void {
  if (started || typeof PerformanceObserver === "undefined") return;
  started = true;
  // Opened in the background: nothing was drawn until someone looked, which isn't slowness.
  if (document.visibilityState === "hidden" || performance.getEntriesByType("visibility-state").some((e) => e.name === "hidden")) return;

  // A page the browser had ready before it was asked for starts when it was shown.
  const shownAt = (performance.getEntriesByType("navigation")[0] as (PerformanceNavigationTiming & { activationStart?: number }) | undefined)?.activationStart ?? 0;
  let largest: number | null = null;
  const shifts = shiftScore();
  const taps = slowestTap();
  const observers = [
    observe("largest-contentful-paint", (e) => (largest = Math.max(0, e.startTime - shownAt))),
    observe("layout-shift", (e) => shifts.add(e as Shift)),
    observe("event", (e) => taps.add({ interactionId: (e as Tap).interactionId, duration: e.duration }), { durationThreshold: 16 }),
    observe("first-input", (e) => taps.add({ interactionId: (e as Tap).interactionId, duration: e.duration })),
  ];

  const send = () => {
    if (document.visibilityState !== "hidden") return;
    document.removeEventListener("visibilitychange", send);
    for (const o of observers) o?.flush();
    const inp = taps.ms((performance as Performance & { interactionCount?: number }).interactionCount);
    const body: PageSpeedRequest = {
      page: (SPEED_PAGES as readonly unknown[]).includes(route) ? (route as SpeedPage) : "other",
      device: matchMedia("(width < 40rem)").matches ? "phone" : "wide",
      ...(largest !== null && { lcp: Math.round(largest) }),
      ...(inp !== null && { inp: Math.round(inp) }),
      // no shifts is a score of 0, where the browser would have told of them
      ...(observers[1] && { cls: Math.round(shifts.worst() * 1000) }),
    };
    if (body.lcp === undefined && body.inp === undefined && body.cls === undefined) return;
    // `keepalive`: it goes even as the page closes. No cookies: who it was is nobody's business.
    void fetch("/api/page-speed", {
      method: "POST",
      credentials: "omit",
      keepalive: true,
      headers: { "content-type": "application/json", "x-kili": "1" },
      body: JSON.stringify(body),
    }).catch(() => {});
  };
  document.addEventListener("visibilitychange", send);
}

/** Watches one kind of entry, the past ones too, or null where the browser doesn't have it. */
function observe(type: string, each: (entry: PerformanceEntry) => void, options: { durationThreshold?: number } = {}): { flush(): void } | null {
  if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return null;
  try {
    const observer = new PerformanceObserver((list) => list.getEntries().forEach(each));
    observer.observe({ type, buffered: true, ...options } as PerformanceObserverInit);
    return {
      flush() {
        observer.takeRecords().forEach(each);
        observer.disconnect();
      },
    };
  } catch {
    return null;
  }
}
