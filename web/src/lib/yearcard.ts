// The year review's summary as a picture to share (routes/year, "Jaa kuvana"): drawn in the
// browser on a canvas, so nothing about the year is sent anywhere until the person shares it.
// 1080 × 1350 (4:5), which chat apps and stories show whole.

export interface YearCardText {
  kicker: string;
  /** Or an event's dates. */
  year: string;
  stats: { label: string; value: string }[];
  /** Under the tiles, at most three. */
  lines: { label: string; value: string }[];
  footer: string;
}

const W = 1080;
const H = 1350;
const FONT = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Writes `text` at `size` or smaller so it fits `max` px wide. */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, size: number, weight = 700) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px ${FONT}`;
    if (ctx.measureText(text).width <= max) break;
    s -= 2;
  } while (s > 18);
  let shown = text;
  while (ctx.measureText(shown).width > max && shown.length > 1) shown = shown.slice(0, -2) + "…";
  ctx.fillText(shown, x, y);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function drawYearCard(t: YearCardText): Promise<Blob> {
  await Promise.all([document.fonts.load(`700 64px Inter`), document.fonts.load(`500 32px Inter`)]).catch(() => {});
  const logo = await loadImage("/kili-256.jpg");

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  // The brand's reds, darkening to the corner, with two soft glows.
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#e51b15");
  bg.addColorStop(0.45, "#960f0f");
  bg.addColorStop(1, "#2a0005");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  for (const [x, y, r, a] of [
    [900, 180, 420, 0.22],
    [120, 1180, 380, 0.16],
  ] as const) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, `rgba(255, 190, 120, ${a})`);
    glow.addColorStop(1, "rgba(255, 190, 120, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
  }

  const pad = 84;
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "alphabetic";
  if (logo) {
    ctx.save();
    roundRect(ctx, pad, pad, 96, 96, 20);
    ctx.clip();
    ctx.drawImage(logo, pad, pad, 96, 96);
    ctx.restore();
  }
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText("Bläkkiskili", pad + (logo ? 124 : 0), pad + 64);

  ctx.globalAlpha = 0.8;
  fitText(ctx, t.kicker, pad, 270, W - 2 * pad, 44, 500);
  ctx.globalAlpha = 1;
  fitText(ctx, t.year, pad - 8, 450, W - 2 * pad, 200); // an event's dates are longer than a year

  // Two by two tiles.
  const gap = 28;
  const tileW = (W - 2 * pad - gap) / 2;
  const tileH = 170;
  const tilesTop = 510;
  t.stats.slice(0, 4).forEach((s, i) => {
    const x = pad + (i % 2) * (tileW + gap);
    const y = tilesTop + Math.floor(i / 2) * (tileH + gap);
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    roundRect(ctx, x, y, tileW, tileH, 28);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    fitText(ctx, s.value, x + 36, y + 98, tileW - 72, 80);
    ctx.globalAlpha = 0.8;
    fitText(ctx, s.label, x + 36, y + 142, tileW - 72, 30, 500);
    ctx.globalAlpha = 1;
  });

  const tight = t.lines.length > 2;
  let y = tilesTop + 2 * (tileH + gap) + (tight ? 50 : 80);
  for (const { label, value } of t.lines.slice(0, 3)) {
    ctx.globalAlpha = 0.75;
    fitText(ctx, label, pad, y, W - 2 * pad, 32, 500);
    ctx.globalAlpha = 1;
    fitText(ctx, value, pad, y + (tight ? 48 : 58), W - 2 * pad, tight ? 42 : 52);
    y += tight ? 102 : 140;
  }

  ctx.globalAlpha = 0.7;
  ctx.font = `500 30px ${FONT}`;
  ctx.fillText(t.footer, pad, H - pad + 10);
  ctx.globalAlpha = 1;

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png"));
}
