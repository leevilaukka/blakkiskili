// SVG → PNG for Telegram (which doesn't display SVG photos). resvg is a native renderer:
// no browser. It uses system fonts; the Docker image installs DejaVu Sans.
//
// Neither step holds up the updates, requests and live streams meanwhile: renderAsync draws on a
// thread of its own, and the pixels are packed into a PNG on zlib's threads (resvg's own asPng()
// packs them on the main thread: 50 ms for a small chart, 400 for a group of 1,000).
//
// Nor does it fill the container's memory, which would take the bots and the site down (a picture is
// 8 MB of pixels, before the limit below a big group's was 75): one picture is drawn at a time, few
// may wait, and a drawn one's pixels are let go of. `bun run scripts/bench.ts pictures` measures it.

import { buffer } from "node:stream/consumers";
import { Readable } from "node:stream";
import { crc32, createDeflate } from "node:zlib";
import { renderAsync, type RenderedImage } from "@resvg/resvg-js";

/**
 * A picture's most pixels; a taller one (a chart of over 350 people, whose names make it long) is
 * drawn less sharp. Telegram takes no photo whose sides are over 10,000 together either.
 */
const MAX_PIXELS = 8_000_000;
/** What may wait for its turn, in characters of SVG, which is also about how long they take to draw: some 50 small charts or two of 1,000 people. */
const MAX_WAITING = 5_000_000;
/** What any picture takes besides its SVG's length, as if it were that much longer. */
const FIXED_WORK = 75_000;
/** The garbage collector doesn't know how big a drawn picture is, so it is run after this many bytes of them (it takes 20 ms or more, so not after each). */
const MAX_UNCOLLECTED = 64_000_000;

/** Too many pictures are waiting already: the site answers 429 (app.ts), the bots that something went wrong. */
export class RenderBusyError extends Error {
  constructor() {
    super("Too many pictures are being drawn");
  }
}

let tell: ((ms: number) => void) | undefined;
/** Has every drawn picture's time told, its wait for the others included (src/ops/load.ts). */
export const onDrawn = (listener: typeof tell) => void (tell = listener);

let last: Promise<unknown> = Promise.resolve();
let waiting = 0;
let uncollected = 0;

export async function svgToPng(svg: string, scale = 2): Promise<Uint8Array> {
  const work = svg.length + FIXED_WORK;
  if (waiting > 0 && waiting + work > MAX_WAITING) throw new RenderBusyError();
  waiting += work;
  const asked = performance.now();
  const png = last.then(() => draw(svg, scale));
  last = png.catch(() => {}); // the next one's turn comes all the same
  try {
    const drawn = await png;
    tell?.(performance.now() - asked);
    return drawn;
  } finally {
    waiting -= work;
  }
}

async function draw(svg: string, scale: number): Promise<Uint8Array> {
  // Here, when nothing holds on to the last picture any more.
  if (uncollected >= MAX_UNCOLLECTED) {
    Bun.gc(true);
    uncollected = 0;
  }
  const [, width, height] = /^<svg[^>]* width="(\d+)" height="(\d+)"/.exec(svg) ?? [];
  const fits = width && height ? Math.sqrt(MAX_PIXELS / (Number(width) * Number(height))) : scale;
  const image = await renderAsync(svg, {
    fitTo: { mode: "zoom", value: Math.min(scale, fits) },
    font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" },
  });
  uncollected += image.width * image.height * 4;
  return encodePng(image);
}

/** Rows given to zlib at a time. */
const BAND = 64;

/** The picture as a PNG: 8-bit RGBA, its rows as they are (filter 0), which packs our flat colours best. */
export async function encodePng(image: Pick<RenderedImage, "pixels" | "width" | "height">): Promise<Uint8Array> {
  const { pixels, width, height } = image;
  const row = width * 4;
  function* bands() {
    for (let top = 0; top < height; top += BAND) {
      const rows = Math.min(BAND, height - top);
      const band = Buffer.allocUnsafe(rows * (row + 1));
      for (let i = 0; i < rows; i += 1) {
        band[i * (row + 1)] = 0;
        band.set(pixels.subarray((top + i) * row, (top + i + 1) * row), i * (row + 1) + 1);
      }
      yield band;
    }
  }
  const packed = await buffer(Readable.from(bands(), { highWaterMark: 1 }).pipe(createDeflate()));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits a channel, RGBA, and the only compression, filter method and no interlacing
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", packed), chunk("IEND")]);
}

function chunk(type: string, data: Uint8Array = Buffer.alloc(0)): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
  return out;
}
