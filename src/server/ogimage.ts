// Link preview images (Open Graph, 1200 × 630): the site's card, and a pikakutsu's card with the
// group's name. Drawn as SVG and turned into PNG by resvg (src/lib/render.ts), like /kuvaaja.
//
// A pikakutsu card shows only what its /liity page shows anyone with the link: who invites (not
// named if they appear anonymously on screens), the group, how many members, until when.

import type { Locale } from "../../shared/api.ts";
import { escapeAttribute, TIME_ZONE } from "../lib/format.ts";
import { svgToPng } from "../lib/render.ts";
import { DAY_MS } from "../lib/units.ts";

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

const RED = "#52000a"; // --color-brand-4
const INK_SOFT = "#f3d9db";
const FONT = "DejaVu Sans, sans-serif";

const xml = escapeAttribute;

/** Words into at most `lines` lines of about `width` characters; the last one ends in "…" if cut. */
export function wrap(text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if ([...next].length <= width || !line) {
      line = next;
      continue;
    }
    out.push(line);
    line = word;
  }
  if (line) out.push(line);
  const kept = out.slice(0, lines).map((l) => ([...l].length > width ? [...l].slice(0, width - 1).join("") + "…" : l));
  if (out.length > lines) kept[lines - 1] = [...kept[lines - 1]!].slice(0, width - 1).join("").trimEnd() + "…";
  return kept;
}

/** What every card has: the background and the site's host name at the bottom. */
export interface CardFrame {
  /** og-background.jpg (the goat in flames on the right, dark on the left); plain red without it. */
  background: Uint8Array | null;
  host: string;
}

/** Text starts here and stays left of the goat (about 700 px; wrap widths below assume it). */
const X = 72;

function frame(body: string, { background, host }: CardFrame): string {
  const image = background
    ? `<image href="data:image/jpeg;base64,${Buffer.from(background).toString("base64")}" width="${OG_WIDTH}" height="${OG_HEIGHT}"/>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
  <filter id="s" x="-10%" y="-30%" width="120%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000" flood-opacity="0.7"/></filter>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${RED}"/>
  ${image}
  <g filter="url(#s)" font-family="${FONT}">
  ${body}
  <text x="${X}" y="574" font-size="26" fill="${INK_SOFT}">${xml(host)}</text>
  </g>
</svg>`;
}

/** The cards' words in each language (the page's ?lang=, Finnish without). */
const CARD_TEXTS = {
  fi: {
    tagline: "Porukan promillet",
    lines: ["Promillearvio, juomapäiväkirja ja ryhmät.", "Telegramissa, Discordissa ja verkossa."],
    jam: "PIKAKUTSU",
    invites: (name: string) => `${name} kutsuu sinut ryhmään`,
    members: (n: number) => `${n} ${n === 1 ? "jäsen" : "jäsentä"}`,
    until: (when: string) => `voimassa ${when} asti`,
    open: "voimassa toistaiseksi",
    intl: "fi-FI",
  },
  en: {
    tagline: "The whole group's permille",
    lines: ["BAC estimates, drink diary and groups.", "On Telegram, Discord and the web."],
    jam: "QUICK INVITE",
    invites: (name: string) => `${name} invites you to join`,
    members: (n: number) => `${n} ${n === 1 ? "member" : "members"}`,
    until: (when: string) => `valid until ${when}`,
    open: "no end date",
    intl: "en-GB",
  },
  sv: {
    tagline: "Hela gängets promille",
    lines: ["Promilleuppskattning, dryckesdagbok och grupper.", "På Telegram, Discord och webben."],
    jam: "SNABBINBJUDAN",
    invites: (name: string) => `${name} bjuder in dig till gruppen`,
    members: (n: number) => `${n} ${n === 1 ? "medlem" : "medlemmar"}`,
    until: (when: string) => `giltig till ${when}`,
    open: "gäller tills vidare",
    intl: "sv-FI",
  },
} satisfies Record<Locale, unknown>;

/** The card's words in `locale`, also for the page's own preview tags (api/og.ts). */
export const cardTexts = (locale: Locale) => CARD_TEXTS[locale];

const untilFormats = new Map<string, Intl.DateTimeFormat>();
/**
 * "voimassa la 23.00 asti" / "valid until Sat 23:00" / "giltig till lör 23.00": a pikakutsu's end, in
 * Finnish time; with the date when the weekday alone could mean another week, and without an end
 * "voimassa toistaiseksi".
 */
export function untilText(at: number | null, locale: Locale, now: number): string {
  const t = CARD_TEXTS[locale];
  if (at === null) return t.open;
  const far = at - now > 6 * DAY_MS;
  const key = `${locale}:${far}`;
  let f = untilFormats.get(key);
  if (!f) untilFormats.set(key, (f = new Intl.DateTimeFormat(t.intl, { weekday: "short", ...(far && { day: "numeric", month: "numeric" }), hour: "numeric", minute: "2-digit", timeZone: TIME_ZONE })));
  return t.until(f.format(at));
}

/** The site's own card (every link without a card of its own). */
export function siteCardSvg(f: CardFrame, locale: Locale = "fi"): string {
  const t = CARD_TEXTS[locale];
  return frame(
    `<text x="${X}" y="250" font-size="100" font-weight="bold" fill="#fff">Bläkkiskili</text>
  <text x="${X}" y="320" font-size="44" fill="#fff">${xml(t.tagline)}</text>
  <text font-size="28" fill="${INK_SOFT}">
    <tspan x="${X}" y="420">${xml(t.lines[0]!)}</tspan>
    <tspan x="${X}" y="460">${xml(t.lines[1]!)}</tspan>
  </text>`,
    f,
  );
}

export interface InviteCard {
  groupName: string;
  inviter: string;
  memberCount: number;
  /** From untilText(). */
  until: string;
}

export function inviteCardSvg(c: InviteCard, f: CardFrame, locale: Locale = "fi"): string {
  const t = CARD_TEXTS[locale];
  const long = [...c.groupName].length > 14;
  const size = long ? 52 : 72;
  const name = wrap(c.groupName, long ? 20 : 14, 2);
  const inviter = wrap(t.invites(c.inviter), 30, 2);
  const nameY = 340 + (inviter.length - 1) * 44 - (name.length - 1) * size * 0.55;
  return frame(
    `<text x="${X}" y="140" font-size="28" font-weight="bold" fill="${INK_SOFT}" letter-spacing="2">${xml(t.jam)}</text>
  <text font-size="36" fill="#fff">
    ${inviter.map((l, i) => `<tspan x="${X}" y="${200 + i * 44}">${xml(l)}</tspan>`).join("")}
  </text>
  <text font-size="${size}" font-weight="bold" fill="#fff">
    ${name.map((l, i) => `<tspan x="${X}" y="${Math.round(nameY + i * size * 1.1)}">${xml(l)}</tspan>`).join("")}
  </text>
  <text x="${X}" y="${Math.round(nameY + (name.length - 1) * size * 1.1 + 64)}" font-size="28" fill="${INK_SOFT}">${xml(
    `${t.members(c.memberCount)} · ${c.until}`,
  )}</text>`,
    f,
  );
}

/** PNG at the card's own size. */
export const ogPng = (svg: string) => svgToPng(svg, 1);
