// Google Cast: only its two pages may run Google's scripts, and only with CAST_APP_ID.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { webPrivacyText } from "../src/bot/context.ts";
import { loadConfig } from "../src/config.ts";
import { StaticSite } from "../src/server/static.ts";
import { accentIn, LOOK, lookOf, parseChoices, themeIn } from "../web/src/lib/screen/cast-core.ts";
import { testConfig } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "kili-cast-"));
writeFileSync(join(dir, "index.html"), "<!doctype html><head><script>boot()</script></head>");

const policy = async (site: StaticSite, path: string) => (await site.serve(path)).headers.get("content-security-policy")!;

describe("Cast pages' policy", () => {
  const on = new StaticSite(dir, undefined, undefined, true);

  test("the receiver may load the SDK and reach the Cast device", async () => {
    const csp = await policy(on, "/cast");
    expect(csp).toMatch(/script-src [^;]*https:\/\/www\.gstatic\.com/);
    expect(csp).toContain("connect-src 'self' ws://localhost:8008");
    expect(csp).toContain("'sha256-"); // the app's own bootstrap script still runs
    expect(csp).toContain("frame-ancestors 'none'");
  });

  test("the sender may load the SDK and Chrome's Cast component", async () => {
    const csp = await policy(on, "/cast/send");
    expect(csp).toMatch(/script-src [^;]*https:\/\/www\.gstatic\.com chrome-extension:\/\//);
    expect(csp).toContain("connect-src 'self';");
  });

  test("our own pages may frame the sender (the header's popup) and nothing else", async () => {
    expect(await policy(on, "/cast/send")).toContain("frame-ancestors 'self'");
    expect(await policy(on, "/")).toContain("frame-src 'self'");
    for (const path of ["/", "/screen", "/cast", "/settings"]) expect(await policy(on, path)).toContain("frame-ancestors 'none'");
    for (const path of ["/cast", "/cast/send", "/tg"]) expect(await policy(on, path)).toContain("frame-src 'none'");
    expect(await policy(new StaticSite(dir), "/")).toContain("frame-src 'none'");
    expect(await policy(new StaticSite(dir), "/cast/send")).toContain("frame-ancestors 'none'");
  });

  test("no other page, and no page with casting off", async () => {
    for (const path of ["/", "/screen", "/cast/other", "/groups/x"]) expect(await policy(on, path)).not.toContain("gstatic");
    for (const path of ["/cast", "/cast/send"]) expect(await policy(new StaticSite(dir), path)).not.toContain("gstatic");
  });
});

describe("CAST_APP_ID", () => {
  const load = (id: string) => {
    const saved = { ...process.env };
    Object.assign(process.env, { BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), CAST_APP_ID: id });
    try {
      return loadConfig().web.castAppId;
    } finally {
      process.env = saved;
    }
  };

  test("is an 8-character hex id, or nothing", () => {
    expect(load(" abcd1234 ")).toBe("ABCD1234");
    expect(load("")).toBeUndefined();
    expect(() => load("not-an-id")).toThrow("CAST_APP_ID");
  });

  test("adds Google to the privacy text", () => {
    const config = testConfig();
    config.web = { ...config.web, enabled: true, castAppId: undefined };
    expect(webPrivacyText(config).toString()).not.toContain("Google Cast");
    config.web.castAppId = "ABCD1234";
    expect(JSON.stringify(webPrivacyText(config))).toContain("Google Cast");
  });
});

describe("the cast menu's choices", () => {
  test("a missing or odd switch is the default (an older sender or TV)", () => {
    expect(lookOf({ type: "options", locale: "sv", oledSaver: false })).toEqual({ ...LOOK, oledSaver: false });
    expect(lookOf({ qr: true, large: "yes", hideNames: 1, token: "x" })).toEqual({ ...LOOK, qr: true });
    for (const odd of [null, undefined, "x", 3, []]) expect(lookOf(odd)).toEqual(LOOK);
  });

  test("are read back as saved, and broken storage is the defaults", () => {
    const look = { large: true, qr: true, hideNames: true, sounds: true, oledSaver: false };
    expect(parseChoices(JSON.stringify({ ...look, locale: "sv" }))).toEqual({ look, accent: "punaviini", theme: "dark", locale: "sv" });
    expect(parseChoices(JSON.stringify({ accent: "lonkero" })).accent).toBe("lonkero");
    for (const raw of [null, "", "{", "null", "7"]) expect(parseChoices(raw)).toEqual({ look: LOOK, accent: "punaviini", theme: "dark", locale: undefined });
  });

  test("the TV is dark unless light was picked", () => {
    expect(themeIn({ type: "options", theme: "light" })).toBe("light");
    expect(parseChoices(JSON.stringify({ theme: "light" })).theme).toBe("light");
    for (const odd of [null, undefined, "light", {}, { theme: "auto" }, { theme: 1 }]) expect(themeIn(odd)).toBe("dark");
  });

  test("a colour missing or unknown (another version's) is the site's red", () => {
    expect(accentIn({ type: "options", accent: "minttu" })).toBe("minttu");
    for (const odd of [null, undefined, "minttu", {}, { accent: 3 }, { accent: "toString" }]) expect(accentIn(odd)).toBe("punaviini");
  });
});
