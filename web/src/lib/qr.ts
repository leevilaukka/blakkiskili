// How the site's QR codes look (QrCode.svelte): dark red with rounded, joined modules and round
// corner marks, and where there is room a goat in the middle. Pure, so test/qr.test.ts can check
// that the drawn code still reads.

/** The share of the side the goat takes; error correction Q has to make up for what it covers. */
const GOAT_SHARE = 0.23;

export const QR_DARK = "#52000a";
/** The middles of the corner marks. */
export const QR_EYE = "#bf1616";

export interface QrDrawing {
  /** Modules on a side, without the quiet zone. */
  size: number;
  /** Everything but the three corner marks, as one SVG path (one unit per module). */
  path: string;
  /** The corner marks' top left corners (7x7 modules each). */
  eyes: [number, number][];
  /** The goat's square in the middle, or null. */
  goat: { at: number; size: number } | null;
}

/** `data`: the code's modules without a quiet zone, true for dark. */
export function drawQr(data: boolean[][], goat: boolean): QrDrawing {
  const n = data.length;
  const eyes: [number, number][] = [[0, 0], [n - 7, 0], [0, n - 7]];
  let hole = goat ? Math.round(n * GOAT_SHARE) : 0;
  if (hole % 2 !== n % 2 && hole) hole++; // whole modules on both sides
  const from = (n - hole) / 2;
  const covered = (x: number, y: number) =>
    eyes.some(([ex, ey]) => x >= ex && x < ex + 7 && y >= ey && y < ey + 7) || (x >= from && x < from + hole && y >= from && y < from + hole);
  const dark = (x: number, y: number) => !!data[y]?.[x] && !covered(x, y);

  let path = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (!dark(x, y)) continue;
      // A corner is round where neither neighbour beside it is dark, so runs join into one shape.
      const up = dark(x, y - 1), down = dark(x, y + 1), left = dark(x - 1, y), right = dark(x + 1, y);
      const corner = (round: boolean, arc: string, square: string) => (round ? `a.5 .5 0 0 1 ${arc}` : square);
      path +=
        `M${x + 0.5} ${y}` +
        corner(!up && !right, ".5 .5", "h.5v.5") +
        corner(!down && !right, "-.5 .5", "v.5h-.5") +
        corner(!down && !left, "-.5 -.5", "h-.5v-.5") +
        corner(!up && !left, ".5 -.5", "v-.5h.5") +
        "z";
    }
  return { size: n, path, eyes, goat: hole ? { at: from, size: hole } : null };
}
