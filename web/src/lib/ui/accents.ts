// The site's accent colours, chosen in Asetukset and kept in this browser (#lib/ui/theme.ts). app.css
// has each one's tokens under :root[data-site][data-accent]; what is repeated here is what CSS can't
// give: the names, the dot beside a name, and the browser bar's colour (the page top's,
// --color-header) in light and dark. app.html repeats the bar colours for the first paint. Change
// them together: test/accents.test.ts compares the three.
//
// The names are the same in every language, as they are Finnish drinks and jokes about them.

export const ACCENTS = [
  // its dot is darker than its buttons (#bf1616), which are nearly Peltimansikka's
  { id: "punaviini", name: "Punaviini", dot: "#7a0c14", top: { light: "#52000a", dark: "#52000a" } },
  { id: "peltimansikka", name: "Peltimansikka", dot: "#c8161d", top: { light: "#a10f14", dark: "#7d0c12" } },
  { id: "lonkero", name: "Lonkero", dot: "#2a6690", top: { light: "#1d3a50", dark: "#1d3a50" } },
  { id: "jallu", name: "Jallu", dot: "#a65300", top: { light: "#874800", dark: "#874800" } },
  { id: "salmari", name: "Salmari", dot: "#4d4a57", top: { light: "#1c1a21", dark: "#2e2840" } },
  { id: "jekku", name: "Jekku", dot: "#14704b", top: { light: "#06382a", dark: "#06382a" } },
  { id: "kilju", name: "Kilju", dot: "#786612", top: { light: "#665610", dark: "#665610" } },
] as const;

/**
 * An eighth, not in the list: Asetukset shows it once all the others have been picked during one visit
 * (LookSettings.svelte), and this browser remembers (theme.ts). The screens and casts don't offer it.
 */
export const HIDDEN_ACCENT = { id: "pohjasakka", name: "Pohjasakka", dot: "#6b574a", top: { light: "#3b2d24", dark: "#3b2d24" } } as const;

export type Accent = (typeof ACCENTS)[number]["id"] | typeof HIDDEN_ACCENT.id;
/** The site's own red: no data-accent, nothing saved. */
export const DEFAULT_ACCENT: Accent = "punaviini";

export const accentOf = (id: string | null | undefined) => [...ACCENTS, HIDDEN_ACCENT].find((a) => a.id === id) ?? ACCENTS[0];

/** Whether the colours picked so far are all of the list's. */
export const allPicked = (picked: ReadonlySet<Accent>) => ACCENTS.every((a) => picked.has(a.id));

/** A token's colour as #rrggbb: the build shortens #ffffff to #fff, which Telegram doesn't take. */
export const longHex = (color: string) => color.trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
