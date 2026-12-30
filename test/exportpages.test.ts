// The pages and README.txt of the personal-data export (src/services/exportpages.ts).

import { expect, test } from "bun:test";
import { EXPORT_TEXTS } from "../src/exporttexts.ts";
import { LOCALES, withLocale } from "../src/i18n.ts";
import { HANGOVER_RATINGS } from "../src/lib/hangover.ts";
import { PLATFORMS } from "../src/lib/ids.ts";
import { CUSTOM_KINDS } from "../src/lib/servings.ts";
import { HOUR_MS } from "../src/lib/units.ts";
import type { GdprExport } from "../src/services/accounts.ts";
import { EXPORT_LOGO } from "../src/services/exportlogo.ts";
import { exportPages, inOneGo } from "../src/services/exportpages.ts";
import { FEEDBACK_KINDS } from "../src/services/feedback.ts";
import { RESTRICTION_SCOPES } from "../src/services/restrictions.ts";
import { setup } from "./helpers.ts";

const T = "2026-12-05T20:30:00.000Z"; // 22:30 in Finland
const EVIL = `<script>alert("x")</script>&`;

/** An export with something in every part. Typed, so a new field must be added here too. */
const full = (): GdprExport => ({
  "account.json": {
    format: "blakkiskili-gdpr-export",
    exportedAt: T,
    files: ["account.json"],
    account: {
      opaqueId: "opaque-1", name: EVIL, fullName: "Matti Malli", nameFollows: "telegram", chartName: "full", weight: 82, height: 181, gender: "mies",
      acceptedTermsAt: T, createdAt: T, announcementsSeenAt: T, announcementMessages: true, announcementsUndeliverableUpTo: null, lastActiveAt: T, inactivityWarnedAt: null,
      botLanguage: "fi", deletesOldDrinksAfterMonths: 24, estimateModel: "calibrated", estimateModelTriedBeforeReady: false,
      estimateModelHistory: [{ from: T, doseFactor: 1.1234, eliminationRatePermillePerHour: 0.15, modelVersion: "model-7" }],
    },
    pendingTypedInput: [{ identityId: "identity-1", state: { step: EVIL }, updatedAt: T }],
    restrictions: [{ scope: "products", until: null, createdAt: T }],
  },
  "logins.json": {
    identities: [{ platform: "telegram", createdAt: T, contact: "987654321", names: { name: "tg-name", fullName: "tg-full" } }],
    passkeys: [{ credentialId: "credential-1", publicKeyBase64Url: "public-key-1", signatureCounter: 5, transports: ["usb", "nfc"], createdAt: T, lastUsedAt: null }],
    webSessions: [{ loginPlatform: "google", createdAt: T, lastSeenAt: T, expiresAt: T, lastConfirmedAt: null, lastOpenedAsAppAt: null }],
    unusedWebLoginLinks: [{ loginPlatform: "discord", expiresAt: T }],
    activeAccountLinkCodes: [{ expiresAt: T }],
    activitySignIns: [{ groupId: "group-1", createdAt: T, expiresAt: T }],
    apiTokens: [{ name: "token-1", canReadDrinks: true, canLogDrinks: false, canEditFavorites: false, canAddProducts: false, createdAt: T, expiresAt: T, lastUsedAt: null }],
  },
  "drinks.json": {
    drinks: [
      { id: 1, alcoholMg: 12_000, description: "Vanha olut", createdAt: "2025-03-07T18:00:00.000Z", productId: null, kcal: null },
      { id: 2, alcoholMg: 24_000, description: EVIL, createdAt: "2025-12-31T22:30:00.000Z", productId: "700001", kcal: 1234 }, // 2026 in Finland
      { id: 3, alcoholMg: 18_000, description: "Uusi olut", createdAt: T, productId: null, kcal: 140 },
    ],
    deletedDrinkIdentifiers: [{ identifier: "deleted-key-1", deletedAt: T }],
  },
  "favorites.json": { favorites: [{ id: 1, description: "favourite-1", alcoholMg: 12_000, productId: null, kcal: 99, createdAt: T }] },
  "mixed-drinks.json": { mixedDrinks: [{ id: 1, name: "mix-1", parts: [{ name: "part-1", cl: 4, percent: 38, kcal100: 220, productId: null }], alcoholMg: 12_000, kcal: 88, createdAt: T, updatedAt: T }] },
  "mornings-after.json": { morningsAfter: [{ night: "2026-12-05", rating: 3, createdAt: T, updatedAt: T }] },
  "calibration.json": {
    calibrationObservations: [
      { id: 1, measuredAt: T, value: 0.31, unit: "mg_l", breathRatio: 2100, permille: 0.65, deviceMaker: "maker-1", deviceModel: "model-1", notes: "line one\nline two", bodyWhenAdded: { weight: 83, height: 181, gender: "mies" }, createdAt: T, updatedAt: T },
    ],
    researchConsent: { version: "consent-1", grantedAt: T },
  },
  "groups.json": {
    memberships: [{ groupId: "group-1", kind: "telegram", name: "Porukka", groupCreatedAt: T, joinedAt: T, onScreen: "anonymous", ownOrder: 1, owned: false, role: "member", telegramChatId: -1001234567890, discordServerId: null }],
    legacyMembershipHashes: ["legacy-hash-1"],
    createdScreenLinks: [{ target: { type: "group", groupId: "group-1" }, createdAt: T, expiresAt: T }, { target: { type: "account", accountId: "opaque-1" }, createdAt: T, expiresAt: T }],
    createdGroupInvites: [{ groupId: "group-gone", expiresAt: T }],
    startedJams: [{ groupId: "group-1", name: "jam-1", startedAt: T, expiresAt: null, joinedCount: 7 }],
  },
  "products.json": {
    trustedProductAdderSince: T,
    addedProducts: [{ ean: "6400000000001", kind: "olut", name: "product-1", sizeLitres: 0.33, abv: 4.5, kcalPer100Ml: 41, createdAt: T, updatedAt: T }],
    openProductReports: [{ ean: "6400000000002", message: "report-1", createdAt: T }],
  },
  "feedback.json": { openFeedback: [{ kind: "idea", message: "2026-12-05T20:30:00.000Z", details: "details-1", createdAt: T }] },
  "notifications.json": { pushSubscriptions: [{ pushService: "push.example", createdAt: T, lastSubscribedAt: T }], announcementsSeen: [{ announcementPublishedAt: T, seenAt: T }] },
});

const PATHS = ["README.txt", "index.html", "html/drinks.html", "html/favorites.html", "html/mornings.html", "html/groups.html", "html/products.html", "html/account.html", "html/notifications.html"];

for (const locale of LOCALES) {
  test(`${locale}: every stored text is on some page, escaped, and nothing is missing its words`, () => {
    const pages = withLocale(locale, () => inOneGo(exportPages(full())));
    expect(Object.keys(pages)).toEqual(PATHS);
    const html = Object.entries(pages).filter(([path]) => path.endsWith(".html"));
    const all = html.map(([, page]) => page).join("");
    for (const text of [
      "opaque-1", "Matti Malli", "model-7", "identity-1", "987654321", "tg-name", "tg-full", "credential-1", "public-key-1", "usb, nfc", "token-1", "Vanha olut", "Uusi olut", "deleted-key-1", "favourite-1",
      "mix-1", "part-1", "maker-1", "model-1", "line one\nline two", "consent-1", "Porukka", "-1001234567890", "legacy-hash-1", "group-gone", "jam-1", "6400000000001", "product-1", "report-1", "details-1", "push.example",
      "2026-12-05T20:30:00.000Z", // typed as a message: left as it was typed
    ]) expect(all, text).toContain(text);
    expect(all).not.toMatch(/undefined|NaN|\[object|Invalid Date/);
    for (const [path, page] of html) {
      expect(page).toContain(`<html lang="${locale}">`);
      expect(page, path).not.toMatch(/<script|https?:|\bon\w+="/);
      expect(page, path).toContain("default-src 'none'");
      // Links lead to pages of the zip.
      const at = new URL(path, "file:///");
      for (const [, href] of page.matchAll(/href="([^"]*)"/g)) expect(PATHS, `${path}: ${href}`).toContain(new URL(href!, at).pathname.slice(1));
    }
    // The same warning in both places to start from.
    const warning = EXPORT_TEXTS[locale].keep_safe.text;
    expect(pages["index.html"]).toContain(Bun.escapeHTML(warning));
    expect(pages["README.txt"]).toContain(warning);
    expect(pages["README.txt"]).toContain("index.html");
  });

  test(`${locale}: the values with set words have them all`, () => {
    const { values } = EXPORT_TEXTS[locale];
    const has = (words: object | undefined, keys: readonly (string | number)[]) => expect(Object.keys(words!)).toEqual(expect.arrayContaining(keys.map(String)));
    has(values.platform, PLATFORMS);
    has(values.loginPlatform, PLATFORMS);
    has(values.rating, HANGOVER_RATINGS);
    has(values.kind, [...CUSTOM_KINDS, ...FEEDBACK_KINDS, "telegram", "discord", "web"]);
    has(values.scope, RESTRICTION_SCOPES);
    has(values.botLanguage, LOCALES);
  });
}

test("times and years are Finland's, amounts are standard drinks", () => {
  const pages = inOneGo(exportPages(full()));
  const drinks = pages["html/drinks.html"]!;
  expect(drinks).toContain("la 5.12. 22:30");
  expect(drinks).toMatch(/<h2>2026<\/h2><p class="dim">2 juomaa, 3,5 annosta/);
  expect(drinks).toMatch(/<h2>2025<\/h2><p class="dim">1 juoma, 1,0 annosta/);
  expect(drinks.match(/<details open>/g)).toHaveLength(1);
  // A group's name instead of its id, where it is known.
  expect(pages["html/account.html"]).toContain("<td>Porukka</td>");
});

test("a new account's pages say there is nothing yet", () => {
  const { services } = setup();
  const { profile } = services.accounts.upsert("new", { name: "Uusi", weight: 70, height: 170, gender: "nainen" });
  const pages = inOneGo(exportPages(services.accounts.exportGdpr(profile.id)!));
  expect(pages["html/drinks.html"]).toContain("Ei mitään tallennettuna");
  expect(pages["index.html"]).toContain("Uusi");
});

test("exports are made one at a time, each in its own language, and let other work in between", async () => {
  const { services, db, clock } = setup();
  const [a, b] = ["a", "b"].map((key) => services.accounts.upsert(key, { name: key, weight: 70, height: 170, gender: "nainen" }).profile.id) as [string, string];
  db.transaction(() => {
    for (let i = 0; i < 5000; i++) services.drinks.add(a, 12_000, "Olut", { at: clock.now - i * HOUR_MS });
  })();
  const done: string[] = [];
  const made = [
    withLocale("sv", () => services.exports.gdprZip(a)).then((zip) => (done.push("a"), zip)),
    withLocale("en", () => services.exports.gdprZip(b)).then((zip) => (done.push("b"), zip)),
  ];
  let turns = 0;
  const others = setInterval(() => (turns += done.length ? 0 : 1), 0);
  const zips = await Promise.all(made);
  clearInterval(others);
  expect(done).toEqual(["a", "b"]);
  expect(turns).toBeGreaterThan(1);
  const index = async (zip: unknown) => (await new Bun.Archive(zip as Uint8Array).files()).get("index.html")!.text();
  expect(await index(zips[0])).toContain('<html lang="sv">');
  expect(await index(zips[1])).toContain('<html lang="en">');
});

test("an account deleted while its export is made gets none, and a failed one doesn't stop the next", async () => {
  const { services } = setup();
  const [a, b] = ["a", "b"].map((key) => services.accounts.upsert(key, { name: key, weight: 70, height: 170, gender: "nainen" }).profile.id) as [string, string];
  const gone = services.accounts.exportGdprZip(a);
  services.accounts.delete(a);
  expect(await gone).toBeNull();
  const make = services.accounts.exportGdprZip.bind(services.accounts);
  services.accounts.exportGdprZip = async () => Promise.reject(new Error("disk"));
  const failed = services.exports.gdprZip(b);
  await expect(failed).rejects.toThrow("disk");
  services.accounts.exportGdprZip = make;
  expect(await services.exports.gdprZip(b)).toBeInstanceOf(Uint8Array);
});

test("the picture is the site's", async () => {
  const file = await Bun.file(new URL("../web/static/kili-head-96.jpg", import.meta.url)).bytes();
  expect(EXPORT_LOGO).toBe(`data:image/jpeg;base64,${Buffer.from(file).toString("base64")}`);
});
