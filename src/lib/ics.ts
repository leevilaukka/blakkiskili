// A group's event as a calendar file (RFC 5545), for "Lisää kalenteriin" on the group's page.

export interface CalendarEvent {
  uid: string;
  from: number;
  to: number;
  title: string;
  /** The group's page. */
  url: string;
}

/** 1767366000000 → "20260102T150000Z": in UTC, so each calendar shows its own zone's time. */
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escape = (s: string) => s.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** A line is at most 75 bytes; the rest goes on, after a space. Never cuts a character in two. */
function fold(line: string): string {
  let out = "";
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > 75) {
      out += "\r\n ";
      bytes = 1;
    }
    out += ch;
    bytes += n;
  }
  return out;
}

export function calendarFile(e: CalendarEvent, now: number): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Blakkiskili//Event//FI",
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(e.from)}`,
    `DTEND:${stamp(e.to)}`,
    `SUMMARY:${escape(e.title)}`,
    `DESCRIPTION:${escape(e.url)}`,
    `URL:${e.url}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map((l) => `${fold(l)}\r\n`)
    .join("");
}
