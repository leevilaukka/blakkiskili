// The site's accent colours, chosen in Asetukset and kept in this browser (#lib/ui/theme.ts). app.css
// has each one's tokens under :root[data-site][data-accent]; what is repeated here is what CSS can't
// give: the dot beside a name, and the browser bar's colour (the page top's,
// --color-header) in light and dark. app.html repeats the bar colours for the first paint. Change
// them together: test/accents.test.ts compares the three.
// Their names are texts (i18n/accents.ts).

export const ACCENTS = [
  // its dot is darker than its buttons (#bf1616), which are nearly Peltimansikka's
  { id: "punaviini", dot: "#7a0c14", top: { light: "#52000a", dark: "#52000a" } },
  { id: "peltimansikka", dot: "#c8161d", top: { light: "#a10f14", dark: "#7d0c12" } },
  // a light page top: its dot is that colour, and takes dark marks
  { id: "lonkero", dot: "#7cc9e2", light: true, top: { light: "#7cc9e2", dark: "#0a6e93" } },
  { id: "jallu", dot: "#eab97c", light: true, top: { light: "#eab97c", dark: "#874800" } },
  { id: "salmari", dot: "#121114", top: { light: "#121114", dark: "#29231e" } },
  { id: "mossu", dot: "#5a35a8", top: { light: "#2a1a52", dark: "#2a1a52" } },
  { id: "booli", dot: "#d1006c", top: { light: "#bd0062", dark: "#990050" } },
  { id: "jekku", dot: "#1d4a27", top: { light: "#1d4a27", dark: "#1d4a27" } },
  { id: "kilju", dot: "#786612", top: { light: "#665610", dark: "#665610" } },
] as const;

/**
 * An eighth, not in the list: Asetukset shows it once all the others have been picked during one visit
 * (LookSettings.svelte), and this browser remembers (theme.ts). The screens and casts don't offer it.
 */
export const HIDDEN_ACCENT = { id: "pohjasakka", dot: "#6b574a", top: { light: "#3b2d24", dark: "#3b2d24" } } as const;

export type Accent = (typeof ACCENTS)[number]["id"] | typeof HIDDEN_ACCENT.id;
/** The site's own red: no data-accent, nothing saved. */
export const DEFAULT_ACCENT: Accent = "punaviini";

export const accentOf = (id: string | null | undefined) => [...ACCENTS, HIDDEN_ACCENT].find((a) => a.id === id) ?? ACCENTS[0];

/** Whether the colours picked so far are all of the list's. */
export const allPicked = (picked: ReadonlySet<Accent>) => ACCENTS.every((a) => picked.has(a.id));

/** A token's colour as #rrggbb: the build shortens #ffffff to #fff, which Telegram doesn't take. */
export const longHex = (color: string) => color.trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");
