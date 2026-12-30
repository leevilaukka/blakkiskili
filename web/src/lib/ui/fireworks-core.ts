// Where the New Year look's fireworks go and when (fireworks.ts draws them).

export const FIREWORK_COLORS = ["#ffc94d", "#8fd0ff", "#d79bff", "#ff6b5e", "#8df0c0"];

/**
 * How a firework opens: a round one, one with a core in another colour, a ring around a core, golden
 * branches that droop, a few thick ones, one that crackles at the end, and one whose sparks split.
 */
export const KINDS = ["round", "core", "ring", "willow", "palm", "crackle", "split"] as const;
export type Kind = (typeof KINDS)[number];

export interface Burst {
  /** a round one without it */
  kind?: Kind;
  x: number;
  y: number;
  r: number;
  color: string;
  /** ms after the start that it takes off */
  at: number;
}
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const RISE_MS = 350;
export const OPEN_MS = 900;
const FADE_MS = 900;
/** How long a burst stays open in the show; pictures and letters have their own. */
export const staysOf = (kind: Kind = "round") => ({ round: 500, core: 600, ring: 700, willow: 1500, palm: 900, crackle: 1100, split: 500 })[kind];
/** How far its sparks end, in its radii: the drooping ones reach further down. */
const reachOf = (kind: Kind = "round") => (kind === "willow" || kind === "palm" ? 1.4 : 1.2);
const SMALLEST = 16;

/** Repeatable randomness: a drawing made again (the window resized) looks the same. */
export function random(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export const near = (x: number, y: number, box: Box) => Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));

/**
 * The bursts made small enough to stay clear of the text (`boxes`) and below `top`; left out where there is
 * no room, and where a button (`covers`) would hide the middle.
 */
export function clearOf(bursts: Burst[], boxes: Box[], covers: Box[], top: number): Burst[] {
  return bursts.flatMap((b) => {
    if (covers.some((box) => near(b.x, b.y, box) < 10)) return [];
    const room = Math.min(b.y - top, ...boxes.map((box) => near(b.x, b.y, box))) / reachOf(b.kind);
    const r = Math.min(b.r, room);
    return r < SMALLEST ? [] : [{ ...b, r }];
  });
}

export const endOf = (bursts: Burst[]) => Math.max(0, ...bursts.map((b) => b.at + RISE_MS + OPEN_MS));

/** How much light is left `t` ms after a take-off, for one that stays open for `stays` ms: 1 until then, 0 when it is out. */
export function lightAt(t: number, stays: number): number {
  return Math.min(1, Math.max(0, 1 - (t - RISE_MS - OPEN_MS - stays) / FADE_MS));
}

/** The show has at most this many bursts at once, however fast the sky is tapped. */
export const SHOW_MOST = 14;

/** A firework somewhere in the sky, taking off `now`; `rnd` as Math.random. */
export function nextBurst(rnd: () => number, width: number, height: number, now: number, kind: Kind): Burst {
  return {
    kind,
    x: width * (0.08 + rnd() * 0.84),
    y: height * (0.1 + rnd() * 0.7),
    r: Math.min(width, height, 900) * (0.12 + rnd() * 0.16),
    color: FIREWORK_COLORS[kind === "willow" ? 0 : Math.floor(rnd() * FIREWORK_COLORS.length)]!,
    at: now,
  };
}

/** A place for a picture `size` across, whole in the window and clear of `taken`; null when none is found. */
export function roomFor(rnd: () => number, width: number, height: number, size: number, taken: Box[]): { x: number; y: number } | null {
  const half = size / 2 + 8;
  for (let i = 0; i < 12; i++) {
    const x = half + rnd() * (width - 2 * half);
    const y = half + rnd() * (height * 0.88 - 2 * half);
    if (taken.every((box) => near(x, y, box) > half * 1.25)) return { x, y };
  }
  return null;
}
