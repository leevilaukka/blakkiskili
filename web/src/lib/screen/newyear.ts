// New Year's Eve on the event screen and the Cast receiver: a small countdown for the last ten
// minutes, big numbers for the last ten seconds and a minute of greeting after midnight. By the
// display's own time zone (it stands where the party is), but the server's clock: a TV's may be off.

export type NewYear = { phase: "soon" | "final"; left: number } | { phase: "new"; year: number };

const SOON_S = 10 * 60;
const FINAL_S = 10;
const GREETING_MS = 60_000;

export function newYearAt(ms: number): NewYear | null {
  const now = new Date(ms);
  const year = now.getFullYear();
  if (ms - new Date(year, 0, 1).getTime() < GREETING_MS) return { phase: "new", year };
  const left = Math.ceil((new Date(year + 1, 0, 1).getTime() - ms) / 1000);
  return left > SOON_S ? null : { phase: left <= FINAL_S ? "final" : "soon", left };
}

/** How long until newYearAt may answer something else: the next full second near midnight, otherwise at most a minute. */
export function nextLook(ms: number): number {
  if (newYearAt(ms)) return 1000 - (ms % 1000);
  const soon = new Date(new Date(ms).getFullYear() + 1, 0, 1).getTime() - SOON_S * 1000;
  return Math.max(1, Math.min(60_000, soon - ms));
}

/** 605 → "10:05" */
export const minutesLeft = (left: number) => `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
