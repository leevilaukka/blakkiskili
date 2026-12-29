// The arithmetic of the site's own loading times (pagespeed.ts), as Google defines the Core Web
// Vitals (https://web.dev/articles/vitals). Plain functions, tested in test/pagespeed.test.ts.

/**
 * CLS: layout shifts within a second of each other, at most five seconds in all, make a burst, and
 * the score is the worst burst's. Shifts right after a tap are expected and don't count.
 */
export function shiftScore(): { add(shift: { value: number; startTime: number; hadRecentInput: boolean }): void; worst(): number } {
  let worst = 0;
  let burst = 0;
  let first = 0;
  let last = -Infinity;
  return {
    add({ value, startTime, hadRecentInput }) {
      if (hadRecentInput) return;
      if (startTime - last >= 1000 || startTime - first >= 5000) {
        burst = 0;
        first = startTime;
      }
      burst += value;
      last = startTime;
      worst = Math.max(worst, burst);
    },
    worst: () => worst,
  };
}

/**
 * INP: how long the page took to answer its slowest tap or key press, passing over one of the
 * slowest for every 50 there were. One tap makes several events with the same id.
 */
export function slowestTap(): { add(event: { interactionId?: number; duration: number }): void; ms(count?: number): number | null } {
  const longest = new Map<number, number>();
  return {
    add({ interactionId, duration }) {
      if (interactionId) longest.set(interactionId, Math.max(longest.get(interactionId) ?? 0, duration));
    },
    /** `count`: how many there were in all, as the browser tells only of those that took a while. */
    ms(count = 0) {
      const all = [...longest.values()].sort((a, b) => b - a);
      return all[Math.min(all.length - 1, Math.floor(Math.max(count, all.length) / 50))] ?? null;
    },
  };
}
