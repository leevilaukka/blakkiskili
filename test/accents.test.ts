// The accent colours and superdark: the list (web/src/lib/ui/accents.ts), app.css and app.html's
// inline script repeat the same colours, and text on them stays readable.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ACCENTS, accentOf, allPicked, DEFAULT_ACCENT, HIDDEN_ACCENT } from "../web/src/lib/ui/accents.ts";

const ALL = [...ACCENTS, HIDDEN_ACCENT];
const css = readFileSync("web/src/app.css", "utf8");
const html = readFileSync("web/src/app.html", "utf8");

/** An accent's rule: the site's selector and, with the same colours, the event screen's and the Cast receiver's. */
const rule = (id: string, theme = "") => `:root[data-site][data-accent="${id}"]${theme},\n:root[data-screen][data-screen-accent="${id}"]${theme},\n:root[data-cast="tv"][data-screen-accent="${id}"]${theme}`;
const DARK_THEME = '[data-theme="dark"]';

/** The hex colours a rule sets, by property; `selector` as written in app.css. */
function tokens(selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no rule ${selector}`);
  const body = css.slice(at + selector.length + 2, css.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const RED = tokens("@theme static");
const SITE = tokens(':root[data-site],\n:root[data-screen],\n:root[data-cast]');
const DARK = tokens(':root[data-cast][data-theme="dark"]');
const SUPERDARK = tokens(':root[data-site][data-theme="dark"][data-superdark]');

/** An accent's tokens in light or dark. */
function look(id: string, mode: "light" | "dark") {
  if (id === DEFAULT_ACCENT) return { ...RED, "--link-dark": "#f87171" };
  const base = { ...RED, ...tokens(rule(id)) };
  const dark = rule(id, DARK_THEME);
  return mode === "dark" && css.includes(`${dark} {`) ? { ...base, ...tokens(dark) } : base;
}

describe("accent colours", () => {
  test("an unknown or missing choice is the site's red", () => {
    for (const id of [null, undefined, "", "toString"]) expect(accentOf(id).id).toBe(DEFAULT_ACCENT);
  });

  test("the hidden colour is not on the list, and comes out once every one on it is picked", () => {
    expect(ACCENTS.map((a) => a.id as string)).not.toContain(HIDDEN_ACCENT.id);
    expect(accentOf(HIDDEN_ACCENT.id).id).toBe(HIDDEN_ACCENT.id);
    const ids = ACCENTS.map((a) => a.id);
    expect(allPicked(new Set(ids))).toBe(true);
    expect(allPicked(new Set(ids.slice(1)))).toBe(false);
  });

  test("the list, app.css and app.html have the same colours", () => {
    const tops: Record<string, string[]> = {};
    for (const a of ALL) {
      const light: Record<string, string> = look(a.id, "light");
      if (a.id !== DEFAULT_ACCENT) expect<string>(a.dot).toBe(light["--accent-header"] ?? light["--color-brand-2"]!);
      expect("light" in a, `${a.id}: the tick on its tile`).toBe(contrast("#ffffff", a.dot) < 4.5);
      for (const mode of ["light", "dark"] as const) {
        const t: Record<string, string> = look(a.id, mode);
        expect<string>(a.top[mode]).toBe(t["--accent-header"] ?? t["--color-brand-4"]!);
      }
      if (a.id !== DEFAULT_ACCENT) tops[a.id] = [a.top.light, a.top.dark];
    }
    const inPage = /var tops = \{(.*?)\};/.exec(html)![1]!;
    expect(Object.fromEntries([...inPage.matchAll(/(\w+): \["(#\w+)", "(#\w+)"\]/g)].map((m) => [m[1]!, [m[2]!, m[3]!]]))).toEqual(tops);
  });

  test("every accent has a drink's colour and glasses for it, unless its drinks are as drawn", () => {
    for (const a of ALL) {
      const own = a.id !== DEFAULT_ACCENT && a.id !== "peltimansikka"; // red wine and the rest; a beer
      expect("--drink" in look(a.id, "light")).toBe(own);
      expect(css.slice(css.indexOf("/* The accent's drink"), css.indexOf("--color-wine: var(--drink)")).includes(`[data-accent="${a.id}"]`)).toBe(own);
      if (!own) continue;
      for (const [mode, card] of [["light", "#ffffff"], ["dark", DARK["--color-surface-1"]!]] as const) {
        const drink = look(a.id, mode)["--drink"]!;
        expect(contrast(drink, card), `${a.id} ${mode}`).toBeGreaterThanOrEqual(1.6); // seen in its glass
      }
    }
  });

  test("a dark accent is the same whether the system or Asetukset made it dark", () => {
    for (const a of ALL) {
      if (!css.includes(`${rule(a.id, DARK_THEME)} {`)) continue;
      expect(tokens(rule(a.id, ':where(:not([data-theme="light"]))').replaceAll("\n", "\n  "))).toEqual(tokens(rule(a.id, DARK_THEME)));
    }
  });

  for (const a of ALL) {
    test(`${a.id}: text on it and links in it are readable`, () => {
      for (const mode of ["light", "dark"] as const) {
        const t = look(a.id, mode);
        for (const step of [2, 3, 4]) expect(contrast("#ffffff", t[`--color-brand-${step}`]!)).toBeGreaterThanOrEqual(4.5);
        // a header of its own: what is written on it, and its main button
        const own: Record<string, string> = t;
        if (!own["--accent-header"]) continue;
        expect(contrast(own["--accent-on-header"]!, own["--accent-header"])).toBeGreaterThanOrEqual(4.5);
        for (const bg of ["--accent-cta", "--accent-cta-hover"]) expect(contrast(own["--accent-cta-fg"]!, own[bg]!)).toBeGreaterThanOrEqual(4.5);
      }
      const light = look(a.id, "light");
      expect(contrast(light["--color-brand-2"]!, SITE["--color-page"]!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(light["--color-brand-1"]!, "#ffffff")).toBeGreaterThanOrEqual(3); // the focus ring
      for (const surface of [DARK["--color-page"]!, DARK["--color-surface-1"]!, SUPERDARK["--color-page"]!, SUPERDARK["--color-surface-1"]!]) {
        expect(contrast(look(a.id, "dark")["--link-dark"]!, surface)).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
