// What was shared to the installed site (the manifest's share_target, web/src/routes/share): an
// invite to a group (a pikakutsu or a group page of this site, or the bot's Mini App link to one),
// an Alko or Alkometriikka product page, a barcode number, or else some words to search for. Pure
// and browser-safe: the site parses the share itself, and only the product number, barcode or
// search words go on to the server (an invite's page asks the server as it always does).

import { startPath } from "../../shared/startapp.ts";
import { normalizeEan } from "./ean.ts";

export type Shared =
  | { kind: "page"; path: string }
  | { kind: "product"; id: string }
  | { kind: "ean"; ean: string }
  | { kind: "search"; query: string };

export interface ShareParams {
  title?: string | null;
  text?: string | null;
  url?: string | null;
  /** This site's origin (location.origin): only its own links are invites. */
  origin?: string | null;
}

const GROUP = /^[0-9a-f]{32,64}$/; // a group's id (api/groups.ts)
const CODE = /^[A-Za-z0-9_-]{16,64}$/; // a pikakutsu's code, and an old invite's

/**
 * The page of this site an invite link opens, or null: a pikakutsu (/liity/<code>, and the first
 * links' /liity#k= and /jam#j=), an old owner's invite (/join#c=), a group's page (where a screen's
 * QR code leads), or the bot's Mini App link to one of these (t.me/<bot>?startapp=j_… or g_…).
 */
export function invitePathFromUrl(href: string, origin: string | null | undefined): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (/^(www\.)?t\.me$/i.test(url.hostname)) {
    const param = url.searchParams.get("startapp") ?? "";
    return /^[jg]_/.test(param) ? startPath(param) : null;
  }
  let own: URL | null = null;
  try {
    own = origin ? new URL(origin) : null;
  } catch {}
  if (!own || url.host.toLowerCase() !== own.host.toLowerCase()) return null;
  const path = url.pathname.replace(/\/+$/, "");
  const fragment = new URLSearchParams(url.hash.slice(1));
  const segment = (prefix: string) => (path.startsWith(prefix) ? path.slice(prefix.length) : null);
  const jam = segment("/liity/") ?? (path === "/liity" ? fragment.get("k") : path === "/jam" ? fragment.get("j") : null);
  if (jam && CODE.test(jam)) return `/liity/${jam}`;
  const invite = path === "/join" ? fragment.get("c") : null;
  if (invite && CODE.test(invite)) return `/join#c=${invite}`;
  const group = segment("/groups/");
  if (group && GROUP.test(group)) return `/groups/${group}`;
  return null;
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const MAX_QUERY = 80;

/** The product number in an Alko or Alkometriikka product page's address, or null. */
export function productIdFromUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const onSite = (domain: string) => host === domain || host.endsWith(`.${domain}`);
  // alko.fi/tuotteet/319027/Karhu-III-olut-tolkki/ (and /en/products/…, /sv/produkter/…)
  if (onSite("alko.fi")) return /\/(?:tuotteet|products|produkter)\/(\d{3,10})(?:[/?#]|$)/i.exec(url.pathname)?.[1] ?? null;
  // alkometriikka.fi/tuotteet/319027/ (as Products.pageUrl makes them), or ?id=319027 on a product view
  if (onSite("alkometriikka.fi")) {
    const path = /\/(?:tuotteet|tuote|products)\/(\d{3,10})(?:[/?#]|$)/i.exec(url.pathname)?.[1];
    const param = url.searchParams.get("tuote") ?? url.searchParams.get("product") ?? url.searchParams.get("id");
    return path ?? (param && /^\d{3,10}$/.test(param) ? param : null);
  }
  return null;
}

/** The first valid EAN-8, EAN-13 or UPC-A number standing alone in `text`, normalized, or null. */
export function eanInText(text: string): string | null {
  for (const m of text.matchAll(/(?<![\d])(\d{13}|\d{12}|\d{8})(?![\d])/g)) {
    const ean = normalizeEan(m[1]!);
    if (ean) return ean;
  }
  return null;
}

/** What a share is about, or null when it names nothing to look for. */
export function parseShared({ title, text, url, origin }: ShareParams): Shared | null {
  const parts = [url, text, title].map((p) => (typeof p === "string" ? p.slice(0, 2000) : ""));
  const links = parts.flatMap((p) => p.match(URL_RE) ?? []);
  if (url && /^https?:\/\//i.test(url.trim())) links.unshift(url.trim());
  for (const link of links) {
    const path = invitePathFromUrl(link, origin);
    if (path) return { kind: "page", path };
  }
  for (const link of links) {
    const id = productIdFromUrl(link);
    if (id) return { kind: "product", id };
  }
  // Barcode numbers, but not digits inside a link (a product number, a tracking id).
  const words = parts.map((p) => p.replace(URL_RE, " "));
  for (const w of words) {
    const ean = eanInText(w);
    if (ean) return { kind: "ean", ean };
  }
  // Words: the title (a product's name, when a page is shared) before the text.
  for (const w of [words[2]!, words[1]!]) {
    const query = w.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY).trim();
    if (/\p{L}/u.test(query)) return { kind: "search", query };
  }
  return null;
}
