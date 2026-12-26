// The site's QR codes (web/src/lib/groups/qr.ts) still read with their round modules and the goat over the middle.

import { Resvg } from "@resvg/resvg-js";
import { expect, test } from "bun:test";
import { readBarcodes } from "zxing-wasm/reader";
import { writeBarcode } from "zxing-wasm/writer";
import { drawQr } from "../web/src/lib/groups/qr.ts";

const JAM = "https://blakkiskili.party/liity/q3Zt8KxW1vBn0RyPcLd5Ag";
const GROUP = "https://blakkiskili.party/groups/0123456789abcdef0123456789abcdef";

async function modules(text: string, ecLevel: string): Promise<boolean[][]> {
  const { symbol, error } = await writeBarcode(text, { format: "QRCode", options: `ecLevel=${ecLevel}` });
  if (!symbol) throw new Error(error);
  return Array.from({ length: symbol.height }, (_, y) => Array.from({ length: symbol.width }, (_, x) => symbol.data[y * symbol.width + x] === 0));
}

/** As QrCode.svelte draws it, with the goat as its red box alone. */
function svg(data: boolean[][], goat: boolean): string {
  const q = drawQr(data, goat);
  const side = q.size + 4;
  const eyes = q.eyes.map(([x, y]) => `<rect x="${x + 0.5}" y="${y + 0.5}" width="6" height="6" rx="1.8" fill="none" stroke="#52000a"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx=".9" fill="#bf1616"/>`);
  const box = q.goat ? `<rect x="${q.goat.at + 0.45}" y="${q.goat.at + 0.45}" width="${q.goat.size - 0.9}" height="${q.goat.size - 0.9}" fill="#52000a"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${side} ${side}"><rect x="-2" y="-2" width="${side}" height="${side}" fill="#fff"/><path d="${q.path}" fill="#52000a"/>${eyes.join("")}${box}</svg>`;
}

for (const [name, text, goat] of [["a pikakutsu's, with the goat", JAM, true], ["a screen's, without", GROUP, false]] as const)
  test(`${name}, reads large and small`, async () => {
    const drawn = svg(await modules(text, goat ? "Q" : "M"), goat);
    for (const width of [800, 240, 110]) {
      const png = new Resvg(drawn, { fitTo: { mode: "width", value: width } }).render().asPng();
      const found = await readBarcodes(new Uint8Array(png), { formats: ["QRCode"] });
      expect(found.map((b) => b.text), `${width} px`).toEqual([text]);
    }
  });

test("the goat covers whole modules in the middle and no corner mark", async () => {
  const q = drawQr(await modules(JAM, "Q"), true);
  expect(Number.isInteger(q.goat!.at)).toBe(true);
  expect(q.goat!.at * 2 + q.goat!.size).toBe(q.size);
  expect(q.goat!.at).toBeGreaterThan(7);
});
