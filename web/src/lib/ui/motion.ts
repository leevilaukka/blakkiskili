/** How long the live screens' chart, legend and scoreboard take to glide to new numbers. */
export const GLIDE_MS = 700;

/** With more people than this, new numbers are drawn at once: gliding a big group's lines and rows froze the page. */
export const GLIDE_MAX = 100;

/** Rows of the legend and scoreboard that change places slide there in this time. */
export const REORDER_MS = 450;

/** The person asked their device for less motion: draw new numbers as they are. */
export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * For a ranked list whose rows slide to new places: give it the names in their order each time it
 * changes, and it answers those that moved up since the last time, so they can pass over the rest.
 */
export function rankWatcher() {
  let last = new Map<string, number>();
  return (names: string[]): Set<string> => {
    const up = new Set(names.filter((n, i) => (last.get(n) ?? i) > i));
    last = new Map(names.map((n, i) => [n, i]));
    return up;
  };
}

/** The event screen's scoreboard opens and closes in this time (its column grows or shrinks). */
export const BOARD_MS = 450;

/** Back to the top of the page, gliding unless the device asked for less motion (a tab tapped again). */
export const scrollToTop = () => window.scrollTo({ top: 0, behavior: reducedMotion() ? "instant" : "smooth" });
