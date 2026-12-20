// Announcement text for the website and Web Push. src/announcements.ts allows only a small
// Telegram HTML subset; this turns it into styled runs (so no HTML reaches the browser), and into
// plain text for a push notification.

import type { AnnouncementRun } from "../../shared/api.ts";

const TAGS = /<(\/?)(b|i|code|a)((?:\s+[^>]*)?)>/gi;
const HREF = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

/** `&amp;` last, so an escaped `&amp;lt;` means the text `&lt;`, not `<`. */
function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

/** An http(s) link or a path on this site; anything else (`javascript:`, `//host`) is dropped. */
function safeHref(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const href = decode(raw);
  if (/^https?:\/\//i.test(href)) return href;
  if (/^\/(?![/\\])/.test(href)) return href;
  return undefined;
}

export function announcementRuns(html: string): AnnouncementRun[] {
  const runs: AnnouncementRun[] = [];
  const style = { bold: false, italic: false, code: false, href: undefined as string | undefined };
  let last = 0;

  const add = (raw: string) => {
    if (!raw) return;
    const run: AnnouncementRun = { text: decode(raw) };
    if (style.bold) run.bold = true;
    if (style.italic) run.italic = true;
    if (style.code) run.code = true;
    if (style.href) run.href = style.href;
    const prev = runs.at(-1);
    if (prev && prev.bold === run.bold && prev.italic === run.italic && prev.code === run.code && prev.href === run.href) {
      prev.text += run.text;
    } else {
      runs.push(run);
    }
  };

  for (const match of html.matchAll(TAGS)) {
    add(html.slice(last, match.index));
    const closing = match[1] === "/";
    const tag = match[2]!.toLowerCase();
    if (tag === "a") {
      const attr = match[3] ? HREF.exec(match[3]) : null;
      style.href = closing ? undefined : safeHref(attr?.[1] ?? attr?.[2]);
    } else {
      const key = tag === "b" ? "bold" : tag === "i" ? "italic" : "code";
      style[key] = !closing;
    }
    last = match.index + match[0].length;
  }
  add(html.slice(last));
  return runs;
}

/** The text without tags, for Web Push. */
export function announcementText(html: string): string {
  return announcementRuns(html)
    .map((run) => run.text)
    .join("");
}
