import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { contactExtras, controllerText } from "../src/bot/context.ts";
import { buildVersion, configSecrets, loadConfig, type Config } from "../src/config.ts";
import { fmt } from "../src/lib/format.ts";
import { S } from "../src/strings.ts";

const base = { botToken: "1:x", appSecret: "x".repeat(32) } as Config;
const render = (c: Partial<Config>) => {
  const extras = contactExtras({ ...base, ...c });
  return { about: fmt(S.about, extras), faq: fmt(S.help.faq.koodi.text, extras) };
};

test("every secret in .env.example is masked in the log", () => {
  const names = [...readFileSync(new URL("../.env.example", import.meta.url), "utf8").matchAll(/^#? ?([A-Z_]*(?:TOKEN|SECRET|PRIVATE_KEY))=/gm)].map((m) => m[1]!);
  expect(names).toContain("APP_SECRET");
  const before = { ...process.env };
  try {
    for (const n of names) process.env[n] = `value-of-${n}`.padEnd(40, "x");
    // what the secrets can't be set without
    for (const p of ["DISCORD", "GOOGLE", "MICROSOFT", "GITHUB"]) process.env[`${p}_CLIENT_ID`] = "123";
    process.env.DISCORD_PUBLIC_KEY = "a".repeat(64);
    process.env.VAPID_PUBLIC_KEY = "public";
    process.env.WEB_ENABLED = "1";
    process.env.WEB_ORIGIN = "https://kili.test";
    const secrets = configSecrets(loadConfig());
    expect(names.filter((n) => !secrets.includes(process.env[n]!))).toEqual([]);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
});

describe("build version", () => {
  const sha = "1aa37a2e15b2e7c2c412dd75e776feab5b8c6c72";

  test("the commit, linked to its page on GitHub", () => {
    const version = buildVersion({ GIT_COMMIT: sha, GIT_REPO_URL: "https://github.com/leevilaukka/blakkiskili" });
    expect(version).toEqual({ commit: sha, url: `https://github.com/leevilaukka/blakkiskili/commit/${sha}` });
    const r = render({ version });
    const link = `<a href="https://github.com/leevilaukka/blakkiskili/commit/${sha}">1aa37a2</a>`;
    expect(r.about).toContain(`Versio: ${link}.`);
    expect(r.faq).toContain(`Versio: ${link}.`);
  });

  test("a GitHub SOURCE_URL stands in for the repository; anything else gives no link", () => {
    expect(buildVersion({ GIT_COMMIT: sha, SOURCE_URL: "https://github.com/a/b.git/" })?.url).toBe(`https://github.com/a/b/commit/${sha}`);
    expect(buildVersion({ GIT_COMMIT: sha, SOURCE_URL: "https://example.test/src" })).toEqual({ commit: sha });
    expect(buildVersion({ GIT_COMMIT: sha, GIT_REPO_URL: 'https://github.com/a/b"><x' })).toEqual({ commit: sha });
    expect(render({ version: { commit: sha } }).about).toContain("Versio: <code>1aa37a2</code>.");
  });

  test("the commit's day, left out when it isn't a date", () => {
    expect(buildVersion({ GIT_COMMIT: sha, GIT_COMMIT_DATE: "2027-01-02" })).toEqual({ commit: sha, date: "2027-01-02" });
    for (const bad of ["", "2.1.2027", "2027-13-40"]) expect(buildVersion({ GIT_COMMIT: sha, GIT_COMMIT_DATE: bad })).toEqual({ commit: sha });
  });

  test("no commit, or not a hash: no version at all", () => {
    expect(buildVersion({})).toBeUndefined();
    expect(buildVersion({ GIT_COMMIT: "" })).toBeUndefined();
    expect(buildVersion({ GIT_COMMIT: "<b>main</b>" })).toBeUndefined();
    expect(render({}).about).not.toContain("Versio");
  });
});

describe("maintainer contact", () => {
  test("name and Telegram handle", () => {
    const r = render({ maintainer: "leevilaukka", maintainerTelegram: "leevi_l", sourceUrl: "https://example.test/src" });
    expect(r.faq).toContain("Ylläpitäjä: leevilaukka (@leevi_l). Kysymykset, ideat ja bugiraportit voi lähettää suoraan Telegramissa.");
    expect(r.faq).toContain("Lähdekoodi: https://example.test/src.");
    expect(r.about).toContain("Ylläpitäjä: leevilaukka (@leevi_l).");
    expect(r.about).toContain("Lähdekoodi: https://example.test/src.");
    expect(r.about).toContain("Käyttöehdot: /terms");
  });

  test("only one of them, or neither", () => {
    expect(render({ maintainerTelegram: "leevi_l" }).faq).toContain("Ylläpitäjä: @leevi_l.");
    expect(render({ maintainer: "leevilaukka" }).faq).toContain("Ylläpitäjä: leevilaukka.");
    expect(render({ maintainer: "leevilaukka" }).faq).not.toContain("Telegramissa");
    expect(render({}).faq).not.toContain("Ylläpitäjä");
    expect(render({ maintainer: "<b>x</b>" }).faq).toContain("&lt;b&gt;x&lt;/b&gt;"); // escaped
  });
});

describe("MAINTAINER_TELEGRAM", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const load = (handle: string) => {
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), MAINTAINER_TELEGRAM: handle };
    return loadConfig().maintainerTelegram;
  };

  test("accepts a handle with or without @, rejects anything else", () => {
    expect(load("@leevi_l")).toBe("leevi_l");
    expect(load("leevi_l")).toBe("leevi_l");
    expect(load("")).toBeUndefined();
    expect(() => load("ab")).toThrow(/Telegram username/);
    expect(() => load("<script>")).toThrow(/Telegram username/);
  });
});

describe("MAINTAINER_EMAIL", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const load = (address: string) => {
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), MAINTAINER_EMAIL: address };
    return loadConfig().maintainerEmail;
  };

  test("accepts a plain address, rejects anything else", () => {
    expect(load(" tietosuoja@blakkiskili.party ")).toBe("tietosuoja@blakkiskili.party");
    expect(load("")).toBeUndefined();
    expect(() => load("Leevi <a@b.fi>")).toThrow(/plain email address/);
    expect(() => load("mailto:a@b.fi")).toThrow(/plain email address/);
    expect(() => load("a@localhost")).toThrow(/plain email address/);
  });

  test("the privacy text's contact sentence", () => {
    const text = (c: Partial<Config>) => controllerText({ ...base, maintainer: "Ylläpitäjä", ...c }).html;
    expect(text({ maintainerEmail: "t@example.fi" })).toBe(
      "Bläkkiskilin rekisterinpitäjä on sen ylläpitäjä Ylläpitäjä. Tietosuoja-asioissa voit ottaa yhteyttä sähköpostitse t@example.fi.",
    );
    expect(text({ maintainerEmail: "t@example.fi", maintainerTelegram: "leevi_l" })).toContain(
      "sähköpostitse t@example.fi tai Telegramissa @leevi_l.",
    );
    expect(text({ maintainerTelegram: "leevi_l" })).toContain("Tietosuoja-asioissa voit ottaa yhteyttä Telegramissa @leevi_l.");
    expect(text({})).not.toContain("Tietosuoja-asioissa");
  });
});

describe("Discord bot settings", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const load = (env: Record<string, string>) => {
    process.env = {
      ...saved,
      BOT_TOKEN: "1:x",
      APP_SECRET: "x".repeat(32),
      DISCORD_BOT_TOKEN: "",
      DISCORD_PUBLIC_KEY: "",
      DISCORD_CLIENT_ID: "",
      DISCORD_CLIENT_SECRET: "",
      DISCORD_ACTIVITY: "",
      WEB_ENABLED: "",
      ...env,
    };
    return loadConfig();
  };
  const KEY = "ab".repeat(32);
  const full = { DISCORD_BOT_TOKEN: "t", DISCORD_PUBLIC_KEY: KEY, DISCORD_CLIENT_ID: "123", DISCORD_CLIENT_SECRET: "s", WEB_ENABLED: "1", WEB_ORIGIN: "https://kili.test" };

  test("on with the token, the key, the web sign-in's application and the website", () => {
    expect(load({}).discord).toBeUndefined();
    expect(load(full).discord).toEqual({ applicationId: "123", clientSecret: "s", botToken: "t", publicKey: KEY, activity: false, userInstall: false });
  });

  test("the Activity is a separate switch, and needs the bot", () => {
    expect(load({ ...full, DISCORD_ACTIVITY: "1" }).discord?.activity).toBe(true);
    expect(() => load({ DISCORD_ACTIVITY: "1" })).toThrow("DISCORD_ACTIVITY");
  });

  test("a half-done setup stops the start", () => {
    expect(() => load({ ...full, DISCORD_PUBLIC_KEY: "" })).toThrow("together");
    expect(() => load({ ...full, DISCORD_PUBLIC_KEY: "nothex" })).toThrow("64 hex");
    expect(() => load({ ...full, DISCORD_CLIENT_ID: "", DISCORD_CLIENT_SECRET: "" })).toThrow("DISCORD_CLIENT_ID");
    expect(() => load({ ...full, WEB_ENABLED: "" })).toThrow("WEB_ENABLED");
  });

  test("ADMIN_IDS takes Discord ids as discord:<id>", () => {
    const c = load({ ADMIN_IDS: "12, discord:123456789012345678, x, discord:abc" });
    expect(c.adminIds).toEqual([12]);
    expect(c.adminDiscordIds).toEqual(["123456789012345678"]);
  });
});

describe("legal texts", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  test("terms: the export as it is now, the website's copy, shared content, and who sees data", async () => {
    const { termsHtml } = await import("../src/bot/context.ts");
    const { testConfig } = await import("./helpers.ts");
    const c = testConfig();
    const off = termsHtml({ ...c, web: { ...c.web, enabled: false } });
    expect(off).toContain("/tiedot tai Asetukset → Lataa kaikki tiedot");
    expect(off).not.toContain("komennolla /data");
    expect(off).not.toContain("koskaan anneta");
    expect(off).toContain("Cloudflare");
    expect(off).toContain("Jaettu sisältö");
    expect(off).toContain("näkyvät kaikille käyttäjille");
    expect(off).toContain("Näyttölinkin tai pikakutsun luoja vastaa");
    expect(off).toMatch(/\/terms-komennolla\.$/);
    expect(termsHtml({ ...c, web: { ...c.web, enabled: true, origin: "https://kili.test" } })).toMatch(/\/terms-komennolla ja verkkosivulla https:\/\/kili\.test\/terms\.$/);
  });

  test("privacy: the Discord paragraph only with the bot, the Activity only with DISCORD_ACTIVITY", async () => {
    const { privacyHtml } = await import("../src/bot/context.ts");
    const { testConfig } = await import("./helpers.ts");
    const c = { ...testConfig(), web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "" } };
    const bot = { applicationId: "1", clientSecret: "s", botToken: "t", publicKey: "ab".repeat(32), activity: false, userInstall: false };
    expect(privacyHtml(c)).not.toContain("<b>Discord</b>");
    const withBot = privacyHtml({ ...c, discord: bot });
    expect(withBot).toContain("<b>Discord</b>");
    expect(withBot).toContain("tiiviste palvelimen tunnisteesta");
    expect(withBot).not.toContain("Discord-aktiviteetti");
    const withActivity = privacyHtml({ ...c, discord: { ...bot, activity: true } });
    expect(withActivity).toContain("Discord-aktiviteetti näyttää");
    expect(withActivity).toContain("Nimetön");
    // Before the website part, so the copies Telegram and Discord clip still have it.
    expect(withActivity.indexOf("<b>Discord</b>")).toBeLessThan(withActivity.indexOf("<b>Verkkosivu</b>"));
    // Push is for announcements too; where the server is.
    const web = { ...c.web, enabled: true };
    expect(privacyHtml({ ...c, web })).not.toMatch(/ryhmän tapahtumalle|\{events\}/);
    expect(privacyHtml({ ...c, web, groupEvents: true })).toContain("ryhmän tapahtumalle alku- ja loppuajan");
    expect(privacyHtml(c)).toContain("tiedotteita");
    expect(privacyHtml(c)).toContain("Palvelin on Suomessa");
  });

  test("MAINTAINER (the controller) is required in production", () => {
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), MAINTAINER: "", NODE_ENV: "production" };
    expect(() => loadConfig()).toThrow("MAINTAINER");
    process.env.MAINTAINER = "Ylläpitäjä";
    expect(loadConfig().maintainer).toBe("Ylläpitäjä");
    process.env = { ...saved, BOT_TOKEN: "1:x", APP_SECRET: "x".repeat(32), MAINTAINER: "", NODE_ENV: "development" };
    expect(loadConfig().maintainer).toBeUndefined();
  });
});
