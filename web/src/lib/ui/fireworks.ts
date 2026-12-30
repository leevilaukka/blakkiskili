// Fireworks and stars on canvases, for the New Year look (newyearlook.ts): each burst opens once and then
// stays as it is. The stars twinkle all the time, so they are never drawn again for it: they lie on a few
// canvases whose opacity CSS animates at paces of their own (animate-twinkle), which costs next to nothing.

import { type Part, type Shape, SHAPES } from "./fireworkshapes.ts";
import { type Box, type Burst, FIREWORK_COLORS, lightAt, near, OPEN_MS, random, RISE_MS, staysOf } from "./fireworks-core.ts";

/** A short streak on its way up to (x, y), from further down for a bigger firework (`size`). */
function drawRocket(g: CanvasRenderingContext2D, x: number, y: number, size: number, color: string, t: number) {
  const at = y + size * 1.6 * (1 - t / RISE_MS) ** 2;
  g.globalAlpha = 0.8;
  g.strokeStyle = color;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x, at);
  g.lineTo(x, at + size * 0.25);
  g.stroke();
}

const TIP = "#fff6d8";

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
}

/** A spark's trail from (x, y) by (dx, dy), then `fall` down, brightest at its end. */
function drawRay(g: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, fall: number, color: string, width: number, tip: number) {
  const [ex, ey] = [x + dx, y + dy + fall];
  const line = g.createLinearGradient(x, y, ex, ey);
  line.addColorStop(0.2, `${color}00`);
  line.addColorStop(1, color);
  g.strokeStyle = line;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x + dx * 0.2, y + dy * 0.2);
  g.quadraticCurveTo(x + dx * 0.7, y + dy * 0.7, ex, ey);
  g.stroke();
  if (tip) dot(g, ex, ey, tip, TIP);
}

const easeOut = (p: number) => 1 - (1 - p) ** 3;

function drawBurst(g: CanvasRenderingContext2D, b: Burst, t: number, seed: number, light = 1) {
  if (t <= 0) return;
  if (t < RISE_MS) return drawRocket(g, b.x, b.y, b.r, b.color, t);
  const { x, y, r, color, kind = "round" } = b;
  const p = Math.min(1, (t - RISE_MS) / OPEN_MS);
  const open = easeOut(p);
  /** how far through its time open, 0 to 1 */
  const stayed = Math.min(1, Math.max(0, (t - RISE_MS - OPEN_MS) / staysOf(kind)));
  const rnd = random(seed);
  const fall = r * (0.12 * p * p + 0.25 * (1 - light)); // further as it goes out
  const width = Math.max(1, r / 55);
  const tip = Math.max(1, r / 42);
  const other = FIREWORK_COLORS[(FIREWORK_COLORS.indexOf(color) + 2) % FIREWORK_COLORS.length]!;
  /** `rays` sparks all around, `far` radii out */
  const round = (rays: number, far: number, rayColor: string, tipSize: number) => {
    for (let i = 0; i < rays; i++) {
      const angle = (i / rays) * Math.PI * 2 + rnd() * 0.12;
      const length = r * far * (0.8 + rnd() * 0.2) * open;
      drawRay(g, x, y, Math.cos(angle) * length, Math.sin(angle) * length, fall * far, rayColor, width, tipSize);
    }
  };
  const many = 20 + Math.floor(r / 6);
  g.globalAlpha = 0.9 * light;
  g.lineCap = "round";
  if (kind === "round") return round(many, 1, color, tip);
  if (kind === "core") {
    round(many, 1, color, tip);
    return round(14, 0.48, other, tip);
  }
  if (kind === "ring") {
    round(12, 0.42, other, tip);
    const tilt = (rnd() - 0.5) * 1.2;
    const [cos, sin] = [Math.cos(tilt), Math.sin(tilt)];
    for (let i = 0; i < 34; i++) {
      const angle = (i / 34) * Math.PI * 2;
      const [u, v] = [Math.cos(angle) * r * open, Math.sin(angle) * r * 0.36 * open];
      const [dx, dy] = [u * cos - v * sin, u * sin + v * cos];
      g.strokeStyle = color;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(x + dx * 0.88, y + dy * 0.88 + fall * 0.5);
      g.lineTo(x + dx, y + dy + fall * 0.5);
      g.stroke();
      dot(g, x + dx, y + dy + fall * 0.5, tip * 1.15, i % 2 ? color : TIP);
    }
    return;
  }
  if (kind === "willow" || kind === "palm") {
    const willow = kind === "willow";
    const rays = willow ? 30 : 9;
    const droop = r * (0.3 * p * p + 0.3 * easeOut(stayed) + 0.2 * (1 - light));
    for (let i = 0; i < rays; i++) {
      const angle = (i / rays) * Math.PI * 2 + rnd() * 0.2;
      const length = r * (0.72 + rnd() * 0.28) * open;
      const [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length * 0.8];
      drawRay(g, x, y, dx, dy, droop, color, willow ? width : width * 3, willow ? tip * 0.7 : tip * 1.7);
    }
    return;
  }
  if (kind === "crackle") {
    round(many, 0.8, color, 0);
    // small flashes, each at a moment of its own; all of them where nothing moves
    for (let i = 0; i < 46; i++) {
      const [angle, far, moment] = [rnd() * Math.PI * 2, r * (0.55 + rnd() * 0.45), rnd() * 0.9];
      const size = r * (0.035 + rnd() * 0.04);
      if (t !== Infinity && (p < 1 || stayed < moment || stayed > moment + 0.16)) continue;
      const [cx, cy] = [x + Math.cos(angle) * far, y + Math.sin(angle) * far + fall];
      g.strokeStyle = i % 3 ? TIP : other;
      g.lineWidth = width;
      g.beginPath();
      g.moveTo(cx - size, cy);
      g.lineTo(cx + size, cy);
      g.moveTo(cx, cy - size);
      g.lineTo(cx, cy + size);
      g.stroke();
    }
    return;
  }
  // split: each spark flies out and opens into four
  const [out, apart] = [easeOut(Math.min(1, p / 0.5)), easeOut(Math.max(0, (p - 0.4) / 0.6))];
  const turn = rnd() * Math.PI;
  for (let i = 0; i < 9; i++) {
    const angle = turn + (i / 9) * Math.PI * 2;
    const [dx, dy] = [Math.cos(angle) * r * 0.66 * out, Math.sin(angle) * r * 0.66 * out];
    drawRay(g, x, y, dx, dy, 0, color, width, apart ? 0 : tip);
    if (!apart) continue;
    for (let j = 0; j < 4; j++) {
      const to = angle + Math.PI / 4 + (j / 4) * Math.PI * 2;
      drawRay(g, x + dx, y + dy, Math.cos(to) * r * 0.32 * apart, Math.sin(to) * r * 0.32 * apart, fall, i % 2 ? other : color, width, tip * 0.9);
    }
  }
}

/** The canvas in this size, cleared, with its drawing in CSS pixels. */
function fresh(canvas: HTMLCanvasElement, width: number, height: number) {
  const g = canvas.getContext("2d");
  if (!g) return null;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, width, height);
  return g;
}

/** The bursts `t` ms after the start (Infinity: every one open). */
export function drawBursts(canvas: HTMLCanvasElement, width: number, height: number, bursts: Burst[], t: number) {
  const g = fresh(canvas, width, height);
  if (!g) return;
  bursts.forEach((b, i) => drawBurst(g, b, t - b.at, 7 + i * 101));
}

/** A firework whose sparks settle into a letter, a digit or a picture. */
export interface Letter {
  /** where it bursts */
  x: number;
  y: number;
  size: number;
  sparks: { x: number; y: number; color?: string }[];
  /** of the sparks without their own, the tails and the loose sparks */
  color: string;
  at: number;
  /** ms it stays open in the show */
  stays: number;
}

const LETTER_GAP_MS = 260;

/** Sparks where something is drawn on the canvas (w × h), about `step` apart, moved to (left, top); `colored`: each in the colour under it. */
function sparksOf(g: CanvasRenderingContext2D, w: number, h: number, step: number, left: number, top: number, colored: boolean): Letter["sparks"] {
  const { data } = g.getImageData(0, 0, w, h);
  const rnd = random(5);
  const sparks: Letter["sparks"] = [];
  for (let row = 0, py = step / 2; py < h; py += step * 0.87, row++) {
    for (let px = row % 2 ? step : step / 2; px < w; px += step) {
      const i = (Math.floor(py) * w + Math.floor(px)) * 4;
      if (data[i + 3]! < 128) continue;
      const at = { x: left + px + (rnd() - 0.5) * step * 0.35, y: top + py + (rnd() - 0.5) * step * 0.35 };
      sparks.push(colored ? { ...at, color: `rgb(${data[i]} ${data[i + 1]} ${data[i + 2]})` } : at);
    }
  }
  return sparks;
}

/** A picture (fireworkshapes.ts) as such a firework, `size` across, around (x, y). */
export function shapeAt(shape: Shape, x: number, y: number, size: number, at: number): Letter | null {
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const px = Math.ceil(size);
  if (!g || px < 1) return null;
  g.canvas.width = g.canvas.height = px;
  g.scale(px / 100, px / 100);
  const step = Math.max(3, size / 32);
  const [left, top] = [x - size / 2, y - size / 2];
  // Lines get their sparks evenly along them, as a grid would leave thin ones ragged; the filled parts
  // get theirs from the grid, a little away from the lines.
  const lines: Letter["sparks"] = [];
  for (const part of SHAPES[shape] as Part[]) {
    if (!part.line) {
      g.fillStyle = part.color;
      g.fill(new Path2D(part.d));
      continue;
    }
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", part.d);
    const length = path.getTotalLength();
    const gaps = Math.round((length * size) / 100 / (step * 0.8)); // 0: a single spark
    for (let i = 0; i <= gaps; i++) {
      const p = path.getPointAtLength((length * i) / (gaps || 1));
      lines.push({ x: left + (p.x * size) / 100, y: top + (p.y * size) / 100, color: part.color });
    }
  }
  const filled = sparksOf(g, px, px, step, left, top, true).filter((s) => lines.every((l) => Math.hypot(l.x - s.x, l.y - s.y) > step * 0.85));
  return { x, y, size, sparks: [...filled, ...lines], color: shape === "goat" ? "#ff9340" : "#ffc94d", at, stays: shape === "goat" ? 3600 : 2600 };
}

/** `text` in the box as such fireworks, one after another from `at`, in the letters' own shapes (`weight` and `family`: the font). */
export function lettersIn(text: string, box: Box, weight: string, family: string, color: string, at: number): Letter[] {
  const size = box.bottom - box.top;
  const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!g || size < 1) return [];
  const font = `${weight} ${size}px ${family}`;
  g.font = font;
  const widths = [...text].map((c) => g.measureText(c).width);
  let x = (box.left + box.right - widths.reduce((a, b) => a + b, 0)) / 2;
  const step = size / 21;
  return [...text].map((c, i) => {
    const w = Math.ceil(widths[i]!);
    const h = Math.ceil(size);
    g.canvas.width = w; // clears it, and its font
    g.canvas.height = h;
    g.font = font;
    g.textBaseline = "alphabetic";
    g.fillText(c, 0, size * 0.86);
    const sparks = sparksOf(g, w, h, step, x, box.top, false);
    const letter = { x: x + w / 2, y: box.top + size / 2, size, sparks, color, at: at + i * LETTER_GAP_MS, stays: 5000 };
    x += widths[i]!;
    return letter;
  });
}

function drawLetter(g: CanvasRenderingContext2D, l: Letter, t: number, light = 1) {
  if (t <= 0) return;
  if (t < RISE_MS) return drawRocket(g, l.x, l.y, l.size, l.color, t);
  const p = Math.min(1, (t - RISE_MS) / OPEN_MS);
  const open = 1 - (1 - p) ** 3;
  const spark = Math.max(0.8, l.size / 85);
  g.lineCap = "round";
  // loose sparks flying past the letter, fainter, so it looks burst rather than written
  const rnd = random(31 + Math.round(l.at));
  g.lineWidth = Math.max(0.8, l.size / 130);
  for (let i = 0; i < 26; i++) {
    const angle = (i / 26) * Math.PI * 2 + rnd() * 0.2;
    const far = l.size * (0.62 + rnd() * 0.28) * open;
    const [ex, ey] = [l.x + Math.cos(angle) * far, l.y + Math.sin(angle) * far + l.size * 0.05 * p * p];
    const line = g.createLinearGradient(l.x, l.y, ex, ey);
    line.addColorStop(0.55, `${l.color}00`);
    line.addColorStop(1, l.color);
    g.globalAlpha = 0.5 * light;
    g.strokeStyle = line;
    g.beginPath();
    g.moveTo(l.x, l.y);
    g.lineTo(ex, ey);
    g.stroke();
  }
  g.lineWidth = spark * 1.3;
  for (const [i, s] of l.sparks.entries()) {
    const [dx, dy] = [s.x - l.x, s.y - l.y];
    const [x, y] = [l.x + dx * open, l.y + dy * open];
    // the tail shortens as the spark settles
    const tail = 0.4 * (1 - open) + 0.14;
    g.globalAlpha = 0.55 * light;
    g.strokeStyle = s.color ?? l.color;
    g.beginPath();
    g.moveTo(x - dx * tail, y - dy * tail);
    g.lineTo(x, y);
    g.stroke();
    g.globalAlpha = light;
    dot(g, x, y, i % 3 ? spark : spark * 1.25, s.color ?? (i % 3 ? l.color : TIP));
  }
}

/** How long each layer of stars takes to fade and come back; no two in step for long. */
const TWINKLE_S = [2.3, 3.1, 3.7, 4.9, 6.1];

/** Canvases for the stars, put in `host`; draw them with drawStars. */
export function starLayers(host: HTMLElement): HTMLCanvasElement[] {
  return TWINKLE_S.map((seconds, i) => {
    const canvas = document.createElement("canvas");
    canvas.className = "absolute top-0 left-0 animate-twinkle forced-colors:hidden";
    canvas.style.animationDuration = `${seconds}s`;
    canvas.style.animationDelay = `${-i * 1.3}s`;
    host.append(canvas);
    return canvas;
  });
}

/** `count` stars over the layers, none on the text (`boxes`). */
export function drawStars(layers: HTMLCanvasElement[], width: number, height: number, count: number, boxes: Box[]) {
  const rnd = random(11);
  const drawings = layers.map((canvas) => fresh(canvas, width, height));
  for (let i = 0; i < count; i++) {
    const [x, y, r, alpha] = [rnd() * width, rnd() * height, 0.6 + rnd() * 0.8, 0.45 + rnd() * 0.55];
    const g = drawings[i % drawings.length];
    if (!g || boxes.some((box) => near(x, y, box) < 6)) continue;
    g.fillStyle = "#ffffff";
    g.globalAlpha = alpha;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fill();
  }
}

/**
 * The firework show at `now`, the clock its fireworks' `at` are on: each opens, stays a while and goes out.
 * With `now` null every one is drawn open, and stays.
 */
export function drawShow(canvas: HTMLCanvasElement, width: number, height: number, bursts: Burst[], letters: Letter[], now: number | null) {
  const g = fresh(canvas, width, height);
  if (!g) return;
  const since = (at: number) => (now === null ? Infinity : now - at);
  const light = (at: number, stays: number) => (now === null ? 1 : lightAt(now - at, stays));
  for (const b of bursts) drawBurst(g, b, since(b.at), 7 + (Math.round(b.at) % 100_000), light(b.at, staysOf(b.kind)));
  for (const l of letters) drawLetter(g, l, since(l.at), light(l.at, l.stays));
}
