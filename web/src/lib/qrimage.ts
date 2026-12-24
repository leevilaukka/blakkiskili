// A QR code as a picture to put on paper ("Lataa kuva": event maps, table cards), drawn in the
// browser as QrCode.svelte draws it with the goat. Large enough for print, and with the whole quiet
// zone the standard asks for, since what surrounds it there isn't known.

import { encode } from "uqr";
import { drawQr, QR_DARK, QR_EYE } from "./qr.ts";
import { QR_GOAT } from "./qrgoat.ts";

const QUIET = 4;
/** Pixels per module: about 2200 px a side for an invite, 10 cm at 550 dpi. */
const SCALE = 48;

export async function qrPng(text: string): Promise<Blob> {
  const qr = drawQr(encode(text, { ecc: "Q", border: 0 }).data, true);
  const goat = new Image();
  goat.src = QR_GOAT;
  await goat.decode();

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (qr.size + 2 * QUIET) * SCALE;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(SCALE, SCALE);
  ctx.translate(QUIET, QUIET);
  /** A rounded square's outline (roundRect() is missing from older Safaris). */
  const square = (x: number, y: number, side: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + side, y, x + side, y + side, r);
    ctx.arcTo(x + side, y + side, x, y + side, r);
    ctx.arcTo(x, y + side, x, y, r);
    ctx.arcTo(x, y, x + side, y, r);
    ctx.closePath();
  };
  ctx.fillStyle = ctx.strokeStyle = QR_DARK;
  ctx.fill(new Path2D(qr.path));
  ctx.lineWidth = 1;
  for (const [x, y] of qr.eyes) {
    square(x + 0.5, y + 0.5, 6, 1.8);
    ctx.stroke();
    ctx.fillStyle = QR_EYE;
    square(x + 2, y + 2, 3, 0.9);
    ctx.fill();
  }
  if (qr.goat) {
    const at = qr.goat.at + 0.45;
    const side = qr.goat.size - 0.9;
    ctx.fillStyle = QR_DARK;
    square(at, at, side, 1.6);
    ctx.fill();
    ctx.drawImage(goat, at, at, side, side);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/png"));
}
