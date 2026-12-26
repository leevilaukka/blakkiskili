// Which page of the site a Telegram Mini App link opens: https://t.me/<bot>?startapp=<param>.
// Telegram hands the parameter to /tg (tgWebAppStartParam); web/src/routes/tg goes to the page.
// The bot makes these links for group chats (/web, the yearly post), the site for sharing a pikakutsu. They only
// name a page: what it shows still depends on who opens it. The bot's sign-in links take the same
// parameter (/login#t=…&to=<param>). Telegram allows A-Z, a-z, 0-9, _ and -,
// at most 512 characters. Dependency-free: the bot and the site both use it.

const PAGES = {
  home: "/",
  log: "/log",
  logbook: "/logbook",
  groups: "/groups",
  settings: "/settings",
  year: "/year",
  data: "/settings#tietosi", // downloading one's data: /tiedot and /data (src/bot/ui.ts)
} as const;

/** The pages with a fixed link (not a group's or a pikakutsu's): "/year", "/log", … */
export type StartPage = (typeof PAGES)[keyof typeof PAGES];

const GROUP = /^[0-9a-f]{32,64}$/; // a group's id, as in /groups/<id> (api/groups.ts)
const JAM = /^[A-Za-z0-9_-]{16,64}$/; // a pikakutsu's code, as in /liity/<code>

/** The start parameter for a page of the site; null for a page no link may open. */
export function startParam(path: string): string | null {
  for (const [param, page] of Object.entries(PAGES) as [string, string][]) if (page === path) return param;
  const group = /^\/groups\/([^/]+)$/.exec(path)?.[1];
  if (group && GROUP.test(group)) return `g_${group}`;
  const year = /^\/groups\/([^/]+)\/year$/.exec(path)?.[1];
  if (year && GROUP.test(year)) return `y_${year}`;
  const jam = /^\/liity\/([^/]+)$/.exec(path)?.[1];
  if (jam && JAM.test(jam)) return `j_${jam}`;
  return null;
}

/** The page a start parameter opens; null for anything else. */
export function startPath(param: string): string | null {
  if (Object.hasOwn(PAGES, param)) return (PAGES as Record<string, string>)[param]!;
  const [kind, rest] = [param.slice(0, 2), param.slice(2)];
  if (kind === "g_" && GROUP.test(rest)) return `/groups/${rest}`;
  if (kind === "y_" && GROUP.test(rest)) return `/groups/${rest}/year`;
  if (kind === "j_" && JAM.test(rest)) return `/liity/${rest}`;
  return null;
}

/** A link that opens `path` in the bot's Main Mini App; null when the page can't be linked. */
export function miniAppLink(botUsername: string, path: string): string | null {
  const param = startParam(path);
  return param && botUsername ? `https://t.me/${botUsername}?startapp=${param}` : null;
}
