// Draws the web app manifest's shortcut icons (web/static/shortcuts/): the site's own line icons
// (web/src/lib/components/ui/Icon.svelte, Feather) in white on the brand's dark red, 96 px, which Android shows
// when the app's icon is held. Also the notifications' small icon (web/static/notification-badge.png,
// the service worker's `badge`): Kili's head in white on nothing, as Android draws it from the alpha
// channel only (the app icon there would be a grey square), and the manifest's monochrome icon
// (icon-monochrome-512.png, the same outline whole). Run after changing them: bun scripts/pwa-icons.ts

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const ICONS: Record<string, string> = {
  log: '<path d="M12 5v14M5 12h14"/>',
  repeat: '<path d="m17 1 4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"/>',
  logbook: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  groups: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
};

mkdirSync("web/static/shortcuts", { recursive: true });
for (const [name, paths] of Object.entries(ICONS)) {
  // Android masks shortcut icons to a circle: the 48 px glyph stays well inside it.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <rect width="96" height="96" fill="#52000a"/>
    <g transform="translate(24 24) scale(2)" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
  </svg>`;
  writeFileSync(`web/static/shortcuts/${name}.png`, new Resvg(svg).render().asPng());
  console.log(`web/static/shortcuts/${name}.png`);
}

// The badge is Kili's own outline, traced from the app icon (needs ImageMagick's `magick`): the
// goat has a white sticker edge, so the near-white pixels are that edge, the fire flood-filled
// from the corners is the outside, and what is left (the KERAVA sign's inside dropped as a small
// piece) is the goat. Smoothed, cut to the head and used as the alpha of plain white.
const tmp = mkdtempSync(join(tmpdir(), "kili-badge-"));
const magick = (...args: string[]) => {
  const run = Bun.spawnSync(["magick", ...args]);
  if (run.exitCode !== 0) throw new Error(`magick ${args.join(" ")}: ${run.stderr.toString()}`);
};
const corners = ["0,0", "511,0", "0,511", "511,511"].flatMap((at) => ["-draw", `color ${at} floodfill`]);
magick("web/static/icon-512.png", "-colorspace", "sRGB", "-channel", "RGB", "-separate", "-evaluate-sequence", "min", "-threshold", "70%",
  "-fill", "gray50", "-fuzz", "0", ...corners, "-fill", "white", "-opaque", "black", "-fill", "black", "-opaque", "gray50",
  "-morphology", "Open", "Disk:2", "-define", "connected-components:area-threshold=5000", "-define", "connected-components:mean-color=true", "-connected-components", "8",
  "-morphology", "Close", "Disk:7", "-morphology", "Open", "Disk:7", join(tmp, "mask.png"));
/** White, with `alpha` (a grey picture, white = opaque) as its alpha channel. */
const whiteOn = (alpha: string, size: number, out: string) =>
  magick("-size", `${size}x${size}`, "xc:white", alpha, "-alpha", "off", "-compose", "CopyOpacity", "-composite", "-strip", "-define", "png:color-type=6", out);
// The badge: the head, cut close (a status bar icon is tiny).
magick(join(tmp, "mask.png"), "-crop", "400x400+56+100", "+repage", "-resize", "96x96", join(tmp, "badge.png"));
whiteOn(join(tmp, "badge.png"), 96, "web/static/notification-badge.png");
console.log("web/static/notification-badge.png");
// The manifest's monochrome icon (Android's themed icons): the whole goat, inside the middle
// 60%, where a launcher's mask never cuts.
magick(join(tmp, "mask.png"), "-trim", "+repage", "-resize", "300x300", "-background", "black", "-gravity", "center", "-extent", "512x512", join(tmp, "mono.png"));
whiteOn(join(tmp, "mono.png"), 512, "web/static/icon-monochrome-512.png");
console.log("web/static/icon-monochrome-512.png");
// The same goat in the middle of QR codes, built into the page (web/src/lib/groups/qrgoat.ts).
copyFileSync("web/static/icon-monochrome-512.png", "web/src/lib/assets/qr-goat.png");
console.log("web/src/lib/assets/qr-goat.png");
// The goat itself with its white sticker edge (the outline grown by the edge's width), cut out of the
// app icon: it looks over the 404 page's card (web/src/routes/+error.svelte).
magick(join(tmp, "mask.png"), "-morphology", "Dilate", "Disk:3.5", "-blur", "0x0.8", join(tmp, "cutout.png"));
magick("web/static/icon-512.png", "-colorspace", "sRGB", join(tmp, "cutout.png"), "-alpha", "off", "-compose", "CopyOpacity", "-composite", "-trim", "+repage", "-resize", "320x", "-strip", "-quality", "82", "web/src/lib/assets/goat-cutout.webp");
console.log("web/src/lib/assets/goat-cutout.webp");
rmSync(tmp, { recursive: true, force: true });
