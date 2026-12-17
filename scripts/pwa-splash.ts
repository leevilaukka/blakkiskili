// Draws the iOS startup images (web/static/splash/): what an iPhone or iPad shows while the home
// screen app starts, which Android draws by itself from the manifest (the icon on the background
// colour). iOS shows one only when a <link rel="apple-touch-startup-image"> matches the device's
// screen exactly, so there is one per screen size (phones upright, iPads both ways) and theme, and
// this writes their links into web/src/app.html between the splash markers.
// JPEG (iOS takes it, and the icon is a photo: a PNG of each was ~380 kB), through ImageMagick.
// Run after changing the icon or the colours: bun scripts/pwa-splash.ts (needs `magick`)

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

// CSS points (upright) and device pixel ratio of the iPhones and iPads that run iOS 16.4 or newer
// (the first that installs from the manifest and pushes).
const PHONES: [number, number, number][] = [
  [440, 956, 3], // 16 Pro Max, 17 Pro Max
  [420, 912, 3], // Air
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [430, 932, 3], // 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16, 16e
  [428, 926, 3], // 12 Pro Max, 13 Pro Max, 14 Plus
  [390, 844, 3], // 12, 12 Pro, 13, 13 Pro, 14
  [375, 812, 3], // X, XS, 11 Pro, 12 mini, 13 mini
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [414, 736, 3], // 8 Plus
  [375, 667, 2], // 8, SE 2nd and 3rd
];
const TABLETS: [number, number, number][] = [
  [1032, 1376, 2], // iPad Pro 13" (M4)
  [1024, 1366, 2], // iPad Pro 12.9", Air 13"
  [834, 1210, 2], // iPad Pro 11" (M4)
  [834, 1194, 2], // iPad Pro 11", Air 11"
  [820, 1180, 2], // iPad Air 4th and 5th, iPad 10th
  [834, 1112, 2], // iPad Air 3rd, Pro 10.5"
  [810, 1080, 2], // iPad 7th to 9th
  [744, 1133, 2], // iPad mini 6th and 7th
  [768, 1024, 2], // iPad mini 5th, iPad 6th
];
// The page's background (app.css --color-surface-1) in each theme.
const THEMES = { light: "#ffffff", dark: "#18181b" } as const;
const ICON_PT = 128; // the icon's size in points, as on Android's splash

const icon = readFileSync("web/static/icon-512.png").toString("base64");
const OUT = "web/static/splash";
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const links: string[] = [];
const screens = [
  ...PHONES.map(([w, h, r]) => ({ w, h, r, portrait: true })),
  ...TABLETS.flatMap(([w, h, r]) => [
    { w, h, r, portrait: true },
    { w: h, h: w, r, portrait: false },
  ]),
];
for (const { w, h, r, portrait } of screens) {
  const [pw, ph] = [w * r, h * r];
  const size = ICON_PT * r;
  const [x, y] = [(pw - size) / 2, (ph - size) / 2];
  for (const [theme, background] of Object.entries(THEMES)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}">
      <defs><clipPath id="c"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${size * 0.2237}"/></clipPath></defs>
      <rect width="${pw}" height="${ph}" fill="${background}"/>
      <image x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#c)" xlink:href="data:image/png;base64,${icon}"/>
    </svg>`;
    const file = `${pw}x${ph}-${theme}.jpg`;
    const jpeg = Bun.spawnSync(["magick", "png:-", "-strip", "-quality", "80", "-sampling-factor", "4:2:0", `jpg:${OUT}/${file}`], { stdin: new Resvg(svg).render().asPng() });
    if (!jpeg.success) throw new Error(`magick: ${jpeg.stderr.toString()}`);
    // device-width/-height are the upright screen's, in both orientations
    const [dw, dh] = portrait ? [w, h] : [h, w];
    links.push(
      `    <link rel="apple-touch-startup-image" href="%sveltekit.assets%/splash/${file}" media="(device-width: ${dw}px) and (device-height: ${dh}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: ${portrait ? "portrait" : "landscape"}) and (prefers-color-scheme: ${theme})" />`,
    );
  }
}

const HTML = "web/src/app.html";
const START = "    <!-- splash:start (scripts/pwa-splash.ts writes these) -->";
const END = "    <!-- splash:end -->";
const html = readFileSync(HTML, "utf8");
const from = html.indexOf(START);
const to = html.indexOf(END);
if (from < 0 || to < from) throw new Error(`${HTML} has no splash markers`);
writeFileSync(HTML, `${html.slice(0, from + START.length)}\n${links.join("\n")}\n${html.slice(to)}`);
console.log(`${links.length} startup images in ${OUT}, links in ${HTML}`);
