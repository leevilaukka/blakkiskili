// Pictures are drawn one at a time, held to a size, and packed into a PNG off the main thread
// (src/lib/render.ts): the same pixels resvg's own asPng() gives.

import { describe, expect, test } from "bun:test";
import { crc32, inflateSync } from "node:zlib";
import { renderAsync } from "@resvg/resvg-js";
import { buildPermilleChart } from "../src/lib/chart.ts";
import { encodePng, RenderBusyError, svgToPng } from "../src/lib/render.ts";
import { HOUR_MS } from "../src/lib/units.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

/** A PNG's size and RGBA pixels, every chunk's checksum checked. */
function decode(png: Uint8Array) {
  const file = Buffer.from(png);
  expect(file.subarray(0, 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
  const chunks: { type: string; data: Buffer }[] = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    expect(file.readUInt32BE(at + 8 + length)).toBe(crc32(file.subarray(at + 4, at + 8 + length)));
    chunks.push({ type: file.toString("latin1", at + 4, at + 8), data: file.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  expect(chunks[0]!.type).toBe("IHDR");
  expect(chunks.at(-1)!.type).toBe("IEND");
  const header = chunks[0]!.data;
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  expect([...header.subarray(8)]).toEqual([8, 6, 0, 0, 0]);
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === "IDAT").map((c) => c.data)));
  const row = width * 4;
  expect(raw.length).toBe(height * (row + 1));
  const pixels = Buffer.alloc(height * row);
  const paeth = (a: number, b: number, c: number) => {
    const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (row + 1)]!;
    for (let x = 0; x < row; x += 1) {
      const left = x < 4 ? 0 : pixels[y * row + x - 4]!;
      const up = y === 0 ? 0 : pixels[(y - 1) * row + x]!;
      const corner = x < 4 || y === 0 ? 0 : pixels[(y - 1) * row + x - 4]!;
      const add = [0, left, up, (left + up) >> 1, paeth(left, up, corner)][filter]!;
      pixels[y * row + x] = raw[y * (row + 1) + 1 + x]! + add;
    }
  }
  return { width, height, pixels };
}

const size = (png: Uint8Array) => ({ width: Buffer.from(png).readUInt32BE(16), height: Buffer.from(png).readUInt32BE(20) });
const box = (width: number, height: number, inside = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#fcfcfb"/>${inside}</svg>`;
const now = Date.parse("2026-12-20T20:10:00Z");
const chart = (people: number) =>
  buildPermilleChart({
    title: "Bläkkiskili ‰",
    series: Array.from({ length: people }, (_, i) => ({ id: `p${i}`, name: `Juoja ${i}`, body: { weight: 60 + i, height: 170, gender: "mies" }, drinks: [{ alcoholMg: 15_000, createdAt: now - (1 + (i % 5)) * HOUR_MS }] })),
    now,
    named: true,
  })!.svg;

describe("the PNG", () => {
  test("has the pixels asPng() gives, for a chart and for a height that isn't whole bands", async () => {
    for (const svg of [chart(3), box(10, 65, '<circle cx="5" cy="30" r="4" fill="#a00"/>'), box(1, 1)]) {
      const image = await renderAsync(svg, { font: { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans" } });
      const [ours, theirs] = [decode(await encodePng(image)), decode(image.asPng())];
      expect({ width: ours.width, height: ours.height }).toEqual({ width: image.width, height: image.height });
      expect(ours.pixels.equals(theirs.pixels)).toBe(true);
    }
  });

  test("is twice the chart's size, but never over eight million pixels, or what Telegram takes", async () => {
    expect(size(await svgToPng(box(960, 540)))).toEqual({ width: 1920, height: 1080 });
    expect(size(await svgToPng(box(1200, 630), 1))).toEqual({ width: 1200, height: 630 });
    const tall = size(await svgToPng(box(960, 4894))); // a group of 1,000
    expect(tall.width * tall.height).toBeLessThan(8_100_000);
    expect(tall.width + tall.height).toBeLessThan(10_000);
    expect(tall.width / tall.height).toBeCloseTo(960 / 4894, 2);
  });
});

describe("many pictures at once", () => {
  test("are drawn one at a time, in order, and one that fails holds nobody up", async () => {
    const done: number[] = [];
    const all = [box(300, 300), box(2000, 2000), "not an svg", box(10, 10)].map((svg, i) =>
      svgToPng(svg, 1).then(
        (png) => (done.push(i), size(png).width),
        () => (done.push(i), "failed"),
      ),
    );
    expect(await Promise.all(all)).toEqual([300, 2000, "failed", 10]);
    expect(done).toEqual([0, 1, 2, 3]);
  });

  test("too many are refused at once, and there is room again when they are done", async () => {
    const big = box(20, 20, `<!--${"x".repeat(2_000_000)}-->`);
    const asked = Array.from({ length: 5 }, () => svgToPng(big, 1).then(() => "drawn", (e) => (e instanceof RenderBusyError ? "busy" : e)));
    expect(await Promise.all(asked)).toEqual(["drawn", "drawn", "busy", "busy", "busy"]);
    expect(size(await svgToPng(big, 1)).width).toBe(20);
    // one too long for the queue is still drawn when nothing waits
    expect(size(await svgToPng(box(20, 20, `<!--${"x".repeat(6_000_000)}-->`), 1)).width).toBe(20);
  });

  test("the site answers 429 then, not a server error", async () => {
    const w = setup(now);
    const { id } = w.services.accounts.register(tg(1), { name: "alice", weight: 60, height: 170, gender: "nainen" }).profile;
    w.services.drinks.add(id, 15_000, "Olut", { at: now - HOUR_MS });
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: "https://kili.test" });
    try {
      const cookie = `__Host-kili=${w.services.webSessions.createSession(id, null).sessionToken}`;
      const ask = () => app(new Request("https://kili.test/api/chart.png", { headers: { cookie } }));
      const filling = Array.from({ length: 2 }, () => svgToPng(box(2500, 2500, `<!--${"x".repeat(2_400_000)}-->`), 1));
      expect((await ask()).status).toBe(429);
      await Promise.all(filling);
      expect((await ask()).status).toBe(200);
    } finally {
      app.close();
    }
  });
});
