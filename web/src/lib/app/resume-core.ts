// When the installed app goes back to the page it was left on (#lib/app/resume.ts): kept apart from
// the browser's APIs so test/resume.test.ts can check it.

export const RESUME_KEY = "kili-resume";
/** How long after leaving the app a start still goes back to its page. */
export const RESUME_MS = 30 * 60_000;
/** Pages never gone back to: sign-in and invites, the screens, the Activity and the Mini App's entry. */
const NEVER = /^\/(login|signup|share|liity|jam|join|tg|discord|cast|screen)(\/|$)/;

export interface Noted {
  path: string;
  at: number;
}

/** The page to go back to: where the app was hidden less than RESUME_MS before `now`, else null. */
export function resumePath(noted: unknown, launchedAt: string, now: number): string | null {
  if (launchedAt !== "/") return null;
  const n = noted as Partial<Noted> | null;
  if (!n || typeof n.path !== "string" || typeof n.at !== "number") return null;
  if (now - n.at > RESUME_MS || now < n.at) return null;
  if (!n.path.startsWith("/") || n.path.startsWith("//") || n.path === "/" || NEVER.test(n.path)) return null;
  return n.path;
}
