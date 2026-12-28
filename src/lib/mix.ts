// Mixed drinks ("Omat drinkit"): a drink built from parts (4 cl Koskenkorva and 20 cl tonic),
// saved by its maker and logged as one drink. Each part carries its own strength and energy, as
// chosen from the catalogue or typed, so the server and a local account (web/src/lib/local) work
// a mix out the same way. Pure and browser-safe.

import { alcoholMgFromClPercent, isAlcoholAmountOutOfLimits } from "./units.ts";

export interface MixPart {
  /** What the part is: a product's name or what was typed ("tonic"). */
  name: string;
  cl: number;
  /** Alcohol by volume, 0 for a mixer. */
  percent: number;
  /** Energy per 100 ml; null when unknown. */
  kcal100: number | null;
  /** The Alko product it was picked from, if any (kept to show where it came from). */
  productId: string | null;
}

export interface MixRecipe {
  name: string;
  parts: MixPart[];
}

export const MIX_LIMITS = {
  /** Parts in one mix. */
  parts: 8,
  /** Characters in a mix's or a part's name. */
  name: 60,
  /** One part, and the whole glass, in centilitres. */
  partCl: 100,
  totalCl: 250,
  kcal100: 1000,
} as const;

/** Saved mixes per account. */
export const MAX_MIXES = 20;

export type MixError = "invalid_mix" | "no_alcohol" | "too_much";

/** One line of text: control characters and runs of spaces become one space. */
export function cleanText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  return s && [...s].length <= MIX_LIMITS.name ? s : null;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function cleanPart(raw: unknown): MixPart | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const name = cleanText(p.name);
  const { cl, percent } = p;
  const kcal100 = p.kcal100 ?? null;
  const productId = p.productId ?? null;
  if (!name || !finite(cl) || cl <= 0 || cl > MIX_LIMITS.partCl) return null;
  if (!finite(percent) || percent < 0 || percent >= 100) return null;
  if (kcal100 !== null && (!finite(kcal100) || kcal100 < 0 || kcal100 > MIX_LIMITS.kcal100)) return null;
  if (productId !== null && (typeof productId !== "string" || !/^[0-9A-Za-z]{1,20}$/.test(productId))) return null;
  return { name, cl: Math.round(cl * 10) / 10, percent: Math.round(percent * 10) / 10, kcal100: kcal100 === null ? null : Math.round(kcal100), productId };
}

/** A mix as a request sent it, checked: the recipe, or why it can't be one. */
export function checkMix(raw: unknown): MixRecipe | MixError {
  if (!raw || typeof raw !== "object") return "invalid_mix";
  const r = raw as Record<string, unknown>;
  const name = cleanText(r.name);
  if (!name || !Array.isArray(r.parts) || r.parts.length < 1 || r.parts.length > MIX_LIMITS.parts) return "invalid_mix";
  const parts: MixPart[] = [];
  for (const p of r.parts) {
    const part = cleanPart(p);
    if (!part) return "invalid_mix";
    parts.push(part);
  }
  const t = mixTotals(parts);
  if (t.cl > MIX_LIMITS.totalCl) return "invalid_mix";
  if (t.alcoholMg <= 0) return "no_alcohol";
  if (isAlcoholAmountOutOfLimits(t.alcoholMg)) return "too_much";
  return { name, parts };
}

export interface MixTotals {
  cl: number;
  alcoholMg: number;
  /** The whole glass's energy; null if any part's is unknown. */
  kcal: number | null;
}

/** A mix's volume, alcohol (each part as a custom drink of its amount and strength) and energy. */
export function mixTotals(parts: readonly MixPart[]): MixTotals {
  let cl = 0;
  let alcoholMg = 0;
  let kcal: number | null = 0;
  for (const p of parts) {
    cl += p.cl;
    if (p.percent > 0) alcoholMg += alcoholMgFromClPercent(p.cl, p.percent);
    kcal = kcal === null || p.kcal100 === null ? null : kcal + (p.kcal100 * p.cl) / 10;
  }
  return { cl: Math.round(cl * 10) / 10, alcoholMg, kcal: kcal === null ? null : Math.round(kcal) };
}

/** The parts as stored (JSON): checked again on the way out, so a bad row is skipped rather than logged. */
export function parseParts(json: string): MixPart[] | null {
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return null;
    const parts = raw.map(cleanPart);
    return parts.every((p): p is MixPart => p !== null) && parts.length ? parts : null;
  } catch {
    return null;
  }
}
