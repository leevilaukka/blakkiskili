// Starts the website against a throwaway in-memory database with a demo user and some drinks,
// so the UI can be tried without Telegram or your real data:
//
//   bun run web:build && bun run web:demo
//
// It prints a sign-in link. Nothing here touches .env, the real database or the bot.

import { openDatabase } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { alcoholMgFromClPercent, MINUTE_MS } from "../src/lib/units.ts";
import { createServices } from "../src/services/index.ts";
import { Products } from "../src/services/products.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import { startWebServer } from "../src/web/server.ts";
import { loadConfig, type Config } from "../src/config.ts";

const port = Number(process.env.DEMO_PORT ?? 8082);
const origin = `http://localhost:${port}`;
// The demo needs no .env: the required variables get placeholders (the bot itself isn't started).
process.env.BOT_TOKEN ??= "0:demo";
process.env.APP_SECRET ??= "demo-secret-demo-secret-demo-secret-1";
const loaded = loadConfig();
const config: Config = {
  ...loaded,
  botToken: "0:demo",
  // the demo user, so /admin can be tried; DEMO_ADMIN=0 for an ordinary user (scripts/pwa-screenshots.ts)
  adminIds: process.env.DEMO_ADMIN === "0" ? [] : [1],
  web: { enabled: true, origin, port, distDir: process.env.WEB_DIST ?? "./web/build", castAppId: loaded.web.castAppId },
};

const products = new Products({ url: process.env.ALKOMETRIIKKA_URL ?? "https://alkometriikka.fi/data.minimal.json" });
await products.refresh().then(() => console.log(`Catalogue: ${products.count} products`)).catch(() => console.log("Catalogue unavailable (offline?): search is empty"));

const services = createServices(
  (() => {
    const crypto = createCrypto("demo-secret-demo-secret-demo-secret-1");
    return { db: openDatabase(":memory:", crypto), crypto, now: () => Date.now() };
  })(),
  // Barcodes beyond the catalogue's EAN column are asked from the API Worker only when it is set.
  { products, barcodes: new Barcodes({ url: process.env.ALKOMETRIIKKA_API_URL }) },
);
const demo = services.accounts.register({ platform: "telegram", platformUserId: 1 }, { name: "demo", fullName: "Demo Henkilö", weight: 75, height: 178, gender: "mies" }).profile;
const now = Date.now();
for (const [ago, preset] of [[200, "b33a"], [140, "b50"], [85, "s40"], [30, "b33b"]] as const) {
  const p = findPreset(preset)!;
  services.drinks.add(demo.id, p.mg, p.name, { at: now - ago * MINUTE_MS, kcal: p.kcal });
}
// Earlier evenings, for the logbook
for (const [days, presets] of [[2, ["b33a", "b33a", "w16"]], [6, ["b50", "b50", "s40", "b50"]], [13, ["w16", "w16"]], [40, ["b33b", "s40"]]] as const) {
  presets.forEach((id, i) => {
    const p = findPreset(id)!;
    services.drinks.add(demo.id, p.mg, p.name, { at: now - days * 24 * 60 * MINUTE_MS - (180 - i * 50) * MINUTE_MS, kcal: p.kcal });
  });
}
services.drinks.add(demo.id, alcoholMgFromClPercent(4, 40), "Oma juoma - 4cl 40%", { at: now - 6 * 24 * 60 * MINUTE_MS + 30 * MINUTE_MS });
// Breathalyzer readings for Calibrate: this evening, earlier evenings, and one with no drinks before it
for (const [ago, value, unit] of [
  [100, 0.32, "permille"], [10, 0.41, "permille"], [2 * 1440 - 30, 0.034, "percent"], [2 * 1440 - 90, 0.19, "permille"],
  [6 * 1440 - 20, 0.24, "mg_l"], [6 * 1440 - 60, 0.71, "permille"], [20 * 1440, 0, "permille"],
] as const) {
  services.calibration.add(demo.id, demo, { measuredAt: now - ago * MINUTE_MS, value, unit, deviceMaker: "Alcosense", deviceModel: "Elite 3", notes: null });
}
// A friend, so group-style charts have two lines to show later
const friend = services.accounts.register({ platform: "telegram", platformUserId: 2 }, { name: "kaveri", fullName: "Kaveri K", weight: 62, height: 168, gender: "nainen" }).profile;
for (const ago of [150, 90, 40]) services.drinks.add(friend.id, findPreset("w16")!.mg, findPreset("w16")!.name, { at: now - ago * MINUTE_MS, kcal: 90 });

// Two more people and a web group of everyone, with a screen link and a spare invite
const extra = ["Aino Virtanen", "Eero Korhonen", "Sanna Mäkelä"].map((fullName, i) =>
  services.accounts.register({ platform: "telegram", platformUserId: 10 + i }, { name: fullName.split(" ")[0]!.toLowerCase(), fullName, weight: 60 + i * 10, height: 165 + i * 6, gender: i === 1 ? "mies" : "nainen" }).profile,
);
const group = services.groups.createWeb(demo.id, "Demoryhmä");
if (group === "limit") throw new Error("unexpected");
const join = services.groups.createInvite(group.id, demo.id);
for (const p of [friend, ...extra]) services.groups.redeemInvite(join.code, p.id);
extra.forEach((p, i) => {
  for (const ago of [170 - i * 20, 110 - i * 15, 50 - i * 5]) services.drinks.add(p.id, findPreset(i % 2 ? "b50" : "w16")!.mg, "x", { at: now - ago * MINUTE_MS, kcal: 100 });
});
services.groups.setScreen(extra[2]!.id, group.id, "anonymous"); // shows as "Nimetön 1" on screens
services.groups.setRole(group.id, friend.id, "admin");
services.groups.setRole(group.id, extra[0]!.id, "inviter");
const screen = services.screens.create({ groupId: group.id }, demo.id);
// Products added by barcode, for the admin page
services.customProducts.save({ ean: "4006381333931", kind: "olut", name: "Kauppakalja", sizeL: 0.33, abv: 4.6, kcal100: 42 }, friend.id, false);
services.customProducts.save({ ean: "96385074", kind: "viini", name: "Kotiviini", sizeL: 0.75, abv: 12.5, kcal100: null }, extra[0]!.id, false);
services.customProducts.report("4006381333931", extra[1]!.id, "Prosentti on 5,2 eikä 4,6");
services.customProducts.setTrusted(extra[0]!.id, true); // a verified adder

startWebServer({
  config,
  services,
  botUsername: "demo_bot",
  notifyAdmins: async (html) => console.log(`[to admins] ${html}`),
  messageAccount: async (accountId, html) => (console.log(`[to ${accountId}] ${html}`), true),
});
const { token } = services.webSessions.createLoginLink(demo.id, services.identities.key({ platform: "telegram", platformUserId: 1 }));
console.log(`\nSign in (valid for ${(10 * MINUTE_MS) / MINUTE_MS} minutes, once):\n  ${origin}/login#t=${token}\n`);
if (screen !== "limit") console.log(`Event screen of "Demoryhmä" (needs no sign-in):\n  ${origin}/screen#t=${screen.token}\n`);
console.log(`Invite to "Demoryhmä" (for a second account):\n  ${origin}/join#c=${join.code}\n`);
