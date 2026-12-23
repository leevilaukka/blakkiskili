// The bots' languages (src/i18n.ts, src/strings.ts, src/strings.en.ts, src/strings.sv.ts): the
// English and Swedish tables must say the same things as the Finnish one, with the same
// placeholders and markup, and the language in force must follow the update being handled.

import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { currentLocale, platformLocale, switchLocale, withLocale } from "../src/i18n.ts";
import { D, DISCORD_STRINGS, PLATFORM_NAMES, S, STRINGS } from "../src/strings.ts";
import { migrate } from "../src/db/index.ts";
import { personalLocale } from "../src/bot/language.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { TEST_SECRET } from "./helpers.ts";
import { ANNOUNCEMENTS } from "../src/announcements.ts";

type Tree = string | readonly Tree[] | ((...args: never[]) => string) | { readonly [k: string]: Tree };

/** Every text of a table by its path ("juo.oma.help"). Functions are called with a sample number. */
function leaves(tree: Tree, path = "", out = new Map<string, string>()): Map<string, string> {
  if (typeof tree === "string") out.set(path, tree);
  else if (typeof tree === "function") out.set(path, (tree as (n: number) => string)(3));
  else if (Array.isArray(tree)) tree.forEach((t, i) => leaves(t, `${path}[${i}]`, out));
  else for (const [k, v] of Object.entries(tree)) leaves(v as Tree, path ? `${path}.${k}` : k, out);
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const tags = (s: string) => [...s.matchAll(/<\/?([a-z0-9]+)/g)].map((m) => m[0]).sort();

/** What Telegram's HTML accepts of the bots' markup (as test/bot.test.ts checks every message). */
function assertTelegramHtml(text: string, where: string) {
  const stack: string[] = [];
  const stripped = text.replace(/<(\/?)(b|i|code|a)(?: href="[^"<>]*")?>/g, (_m, close: string, tag: string) => {
    if (close) expect(stack.pop(), where).toBe(tag);
    else stack.push(tag);
    return "";
  });
  expect(stack, where).toEqual([]);
  expect(stripped, where).not.toMatch(/[<>]/);
  expect(stripped, where).not.toMatch(/&(?!(amp|lt|gt);)/);
}

test("announcements are valid Telegram HTML in both languages", () => {
  for (const a of ANNOUNCEMENTS) {
    assertTelegramHtml(a.text, a.publishedAt);
    if (a.textEn) assertTelegramHtml(a.textEn, `${a.publishedAt} en`);
    if (a.textSv) assertTelegramHtml(a.textSv, `${a.publishedAt} sv`);
  }
});

describe("the translated texts", () => {
  for (const [name, tables, lang] of [
    ["S", STRINGS, "en"],
    ["D", DISCORD_STRINGS, "en"],
    ["S", STRINGS, "sv"],
    ["D", DISCORD_STRINGS, "sv"],
  ] as const) {
    test(`${name} in ${lang}: the same texts as the Finnish, with the same placeholders and markup`, () => {
      const fi = leaves(tables.fi as Tree);
      const en = leaves(tables[lang] as Tree);
      // The drink responses are jokes of their own in each language; everything else pairs up.
      const paired = (m: Map<string, string>) => [...m.keys()].filter((k) => !k.startsWith("drink_responses[")).sort();
      expect(paired(en)).toEqual(paired(fi));
      for (const key of paired(fi)) {
        const f = fi.get(key)!;
        const e = en.get(key)!;
        expect(placeholders(e), key).toEqual(placeholders(f));
        expect(tags(e), key).toEqual(tags(f));
        expect(e.trim().length > 0, key).toBe(true);
        assertTelegramHtml(e, key);
        // Line breaks are part of the layout (paragraphs, list items).
        expect(e.split("\n").length, key).toBe(f.split("\n").length);
      }
      if (name === "S") expect(STRINGS[lang].drink_responses.length).toBeGreaterThan(3);
    });
  }

  test("no Finnish left in the English texts, other than names, commands and the language picker", () => {
    // Words that are names (Alko's, the bot's, commands) or quoted on purpose.
    const allowed = /Bläkkis|Bäää|Kili|Kieli|Nimetön|Juo|Päiväkirja|Ryhmät|Asetukset|Kalibrointi|Ryhmissä|Valitse|tietosuoja\.fi|Suomi|Tiedote|suomea|kieli|jolla|vastaan|sinulle|puhun|aina|\/[a-z_0-9]+|<code>[^<]*<\/code>/g;
    for (const [key, text] of leaves(STRINGS.en as Tree)) {
      if (key === "language.on_select") continue; // the picker's prompt is in all three languages
      expect(text.replace(allowed, "").match(/[äöÄÖ]/), key).toBeNull();
    }
    for (const [key, text] of leaves(DISCORD_STRINGS.en as Tree)) {
      expect(text.replace(allowed, "").match(/[äöÄÖ]/), key).toBeNull();
    }
  });
});

describe("the language in force", () => {
  test("Finnish outside an update; the update's language inside it, through awaits", async () => {
    expect(currentLocale()).toBe("fi");
    expect(S.yes).toBe("Kyllä");
    await withLocale("en", async () => {
      await Bun.sleep(1);
      expect(S.yes).toBe("Yes");
      expect(D.retry).toBe("Try again");
      expect(PLATFORM_NAMES.passkey).toBe("Passkey");
      switchLocale("fi");
      expect(S.yes).toBe("Kyllä");
      switchLocale("sv");
      expect(S.yes).toBe("Ja");
      expect(D.retry).toBe("Försök igen");
    });
    expect(S.juo.title).toBe("Juo");
  });

  test("the platform's language: Finnish for Finnish (and when there is none), English for anything else", () => {
    expect(platformLocale("fi")).toBe("fi");
    expect(platformLocale("fi-FI")).toBe("fi");
    expect(platformLocale(undefined)).toBe("fi");
    expect(platformLocale("en")).toBe("en");
    expect(platformLocale("en-US")).toBe("en");
    expect(platformLocale("sv")).toBe("sv");
    expect(platformLocale("sv-FI")).toBe("sv"); // Finland's Swedish
    expect(platformLocale("sv-SE")).toBe("sv");
    expect(platformLocale("de")).toBe("en");
    expect(platformLocale("fil")).toBe("en"); // Filipino isn't Finnish
  });

  test("the account's choice wins over the platform's language", () => {
    const profile = { locale: "fi" } as Parameters<typeof personalLocale>[0];
    expect(personalLocale(profile, "id", "en-GB", 0)).toBe("fi");
    expect(personalLocale({ ...profile!, locale: null }, "id", "en-GB", 0)).toBe("en");
    expect(personalLocale(null, null, "de", 0)).toBe("en");
    expect(personalLocale(null, null, "sv", 0)).toBe("sv");
    expect(personalLocale({ ...profile!, locale: "sv" }, "id", "fi", 0)).toBe("sv");
  });
});

describe("migration 36: the bots' language", () => {
  test("accounts from before it keep Finnish, so nobody's bot changes language by itself", () => {
    const db = new Database(":memory:", { strict: true });
    migrate(db, { to: 35, crypto: createCrypto(TEST_SECRET) });
    db.run(
      `INSERT INTO users (id, name_enc, body_enc, accepted_terms_at, created_at, last_active_at) VALUES ('u', 'x', 'y', 1, 1, 1)`,
    );
    migrate(db, { to: 36 });
    expect(db.query("SELECT locale FROM users").all()).toEqual([{ locale: "fi" }]);
    // New accounts may leave it open, and only the two languages fit.
    db.run(`INSERT INTO users (id, name_enc, body_enc, created_at, last_active_at) VALUES ('v', 'x', 'y', 1, 1)`);
    expect(() => db.run(`UPDATE users SET locale = 'de' WHERE id = 'v'`)).toThrow();
  });
});

describe("migration 42: Swedish", () => {
  test("the language column takes 'sv' and keeps what was there", () => {
    const db = new Database(":memory:", { strict: true });
    migrate(db, { to: 41, crypto: createCrypto(TEST_SECRET) });
    db.run(`INSERT INTO users (id, name_enc, body_enc, accepted_terms_at, created_at, last_active_at, locale) VALUES ('u', 'x', 'y', 1, 1, 1, 'en')`);
    expect(() => db.run(`UPDATE users SET locale = 'sv' WHERE id = 'u'`)).toThrow();
    migrate(db, { to: 42 });
    expect(db.query("SELECT id, locale, accepted_terms_at FROM users").all()).toEqual([{ id: "u", locale: "en", accepted_terms_at: 1 }]);
    db.run(`UPDATE users SET locale = 'sv' WHERE id = 'u'`);
    expect(() => db.run(`UPDATE users SET locale = 'de' WHERE id = 'u'`)).toThrow();
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});

describe("Swedish catalogue and announcements", () => {
  test("a preset's Swedish name falls back to the Finnish one, and counts as the Finnish one in recaps", async () => {
    const { CATALOG, findPreset, presetName, FINNISH_PRESET_NAMES } = await import("../src/lib/catalog.ts");
    const cider = findPreset("sid")!;
    expect(presetName(cider, "sv")).toBe("Cider 33cl 4.7%");
    expect(FINNISH_PRESET_NAMES.get("Cider 33cl 4.7%")).toBe("Siideri 33cl 4.7%");
    const lonkero = CATALOG.flatMap((c) => c.presets).find((p) => !p.nameSv)!;
    expect(presetName(lonkero, "sv")).toBe(lonkero.name);
  });

  test("an announcement without a Swedish text is read in Finnish", async () => {
    const { announcementIn } = await import("../src/services/announcements.ts");
    expect(announcementIn({ text: "fi", textEn: "en", textSv: null }, "sv")).toBe("fi");
    expect(announcementIn({ text: "fi", textEn: "en", textSv: "sv" }, "sv")).toBe("sv");
    expect(announcementIn({ text: "fi", textEn: "en", textSv: "sv" }, "en")).toBe("en");
  });
});
