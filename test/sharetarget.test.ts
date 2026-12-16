import { describe, expect, test } from "bun:test";
import { eanInText, invitePathFromUrl, parseShared, productIdFromUrl } from "../src/lib/sharetarget.ts";

describe("share target", () => {
  test("reads product numbers from Alko and Alkometriikka links", () => {
    expect(productIdFromUrl("https://www.alko.fi/tuotteet/319027/Karhu-III-olut-tolkki/")).toBe("319027");
    expect(productIdFromUrl("https://www.alko.fi/en/products/319027/Karhu-III-beer-can/")).toBe("319027");
    expect(productIdFromUrl("https://alko.fi/sv/produkter/000706?x=1")).toBe("000706");
    expect(productIdFromUrl("https://alkometriikka.fi/tuotteet/319027/?utm_source=blakkiskili")).toBe("319027");
    expect(productIdFromUrl("https://www.alkometriikka.fi/?tuote=319027")).toBe("319027");
    // Not product pages, or not these sites
    expect(productIdFromUrl("https://www.alko.fi/myymalat-palvelut/2104")).toBeNull();
    expect(productIdFromUrl("https://evil-alko.fi/tuotteet/319027/")).toBeNull();
    expect(productIdFromUrl("https://alko.fi.evil.test/tuotteet/319027/")).toBeNull();
    expect(productIdFromUrl("not a url")).toBeNull();
  });

  test("finds a valid barcode standing alone", () => {
    expect(eanInText("Viivakoodi 6413600010012 tölkissä")).toBe("6413600010012");
    expect(eanInText("96385074")).toBe("96385074");
    expect(eanInText("012345678905")).toBe("0012345678905"); // UPC-A
    expect(eanInText("6413600010019")).toBeNull(); // bad check digit
    expect(eanInText("1234")).toBeNull();
    expect(eanInText("64136000100129")).toBeNull(); // 14 digits
  });

  test("reads invites to this site's groups", () => {
    const origin = "https://blakkiskili.party";
    const code = "Ab3_-defGhijKlmnoPq";
    const group = "0123456789abcdef0123456789abcdef";
    expect(invitePathFromUrl(`${origin}/liity/${code}`, origin)).toBe(`/liity/${code}`);
    expect(invitePathFromUrl(`${origin}/liity/${code}/`, origin)).toBe(`/liity/${code}`);
    expect(invitePathFromUrl(`${origin}/liity#k=${code}`, origin)).toBe(`/liity/${code}`); // the first pikakutsu links
    expect(invitePathFromUrl(`${origin}/jam#j=${code}`, origin)).toBe(`/liity/${code}`);
    expect(invitePathFromUrl(`${origin}/join#c=${code}`, origin)).toBe(`/join#c=${code}`); // an old owner's invite
    expect(invitePathFromUrl(`${origin}/groups/${group}`, origin)).toBe(`/groups/${group}`); // a screen's QR code
    // the bot's Mini App links to them
    expect(invitePathFromUrl(`https://t.me/kili_bot?startapp=j_${code}`, origin)).toBe(`/liity/${code}`);
    expect(invitePathFromUrl(`https://t.me/kili_bot?startapp=g_${group}`, origin)).toBe(`/groups/${group}`);
    expect(invitePathFromUrl("https://t.me/kili_bot?startapp=settings", origin)).toBeNull(); // not an invite
    // other sites, other pages, bad codes
    expect(invitePathFromUrl(`https://evil.test/liity/${code}`, origin)).toBeNull();
    expect(invitePathFromUrl(`https://blakkiskili.party.evil.test/liity/${code}`, origin)).toBeNull();
    expect(invitePathFromUrl(`${origin}/settings`, origin)).toBeNull();
    expect(invitePathFromUrl(`${origin}/liity/short`, origin)).toBeNull();
    expect(invitePathFromUrl(`${origin}/liity/${code}/../../admin`, origin)).toBeNull();
    expect(invitePathFromUrl(`${origin}/groups/${group}/x`, origin)).toBeNull();
    expect(invitePathFromUrl(`${origin}/liity/${code}`, null)).toBeNull();
    // as shared: an invite message with the link in its text, before any product link
    expect(parseShared({ origin, text: `Liity Saunailta-ryhmään Bläkkiskilissä: ${origin}/liity/${code} https://www.alko.fi/tuotteet/319027/` })).toEqual({ kind: "page", path: `/liity/${code}` });
  });

  test("a link wins over a barcode, a barcode over words", () => {
    expect(parseShared({ title: "Karhu III", text: "Katso tämä https://www.alko.fi/tuotteet/319027/Karhu/", url: null })).toEqual({ kind: "product", id: "319027" });
    expect(parseShared({ url: "https://alkometriikka.fi/tuotteet/319027/" })).toEqual({ kind: "product", id: "319027" });
    expect(parseShared({ text: "6413600010012" })).toEqual({ kind: "ean", ean: "6413600010012" });
    // digits inside a link aren't a barcode
    expect(parseShared({ text: "https://example.test/item/6413600010012" })).toBeNull();
    expect(parseShared({ title: "Lapin Kulta  III", text: "https://example.test/x" })).toEqual({ kind: "search", query: "Lapin Kulta III" });
    expect(parseShared({ title: "", text: "jaloviina" })).toEqual({ kind: "search", query: "jaloviina" });
    expect(parseShared({})).toBeNull();
    expect(parseShared({ text: "12345" })).toBeNull();
  });
});
