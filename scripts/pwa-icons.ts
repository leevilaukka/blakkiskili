// Draws the web app manifest's shortcut icons (web/static/shortcuts/): the site's own line icons
// (web/src/lib/Icon.svelte, Feather) in white on the brand's dark red, 96 px, which Android shows
// when the app's icon is held. Run after changing them: bun scripts/pwa-icons.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

const ICONS: Record<string, string> = {
  log: '<path d="M12 5v14M5 12h14"/>',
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
