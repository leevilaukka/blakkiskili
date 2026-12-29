import { describe, expect, test } from "bun:test";
import { changelogText, docsHtml } from "../src/bot/context.ts";
import { CHANGELOG, commitUrl, type ChangelogPost } from "../src/changelog.ts";
import { LOCALES, withLocale } from "../src/i18n.ts";
import { docBlocks } from "../src/server/api/docs.ts";
import { testConfig } from "./helpers.ts";

const items = CHANGELOG.flatMap((p) => p.items);
const hashes = [...new Set(items.flatMap((i) => i.commits ?? []))];
const git = (...args: string[]) => {
  try {
    return Bun.spawnSync(["git", ...args], { cwd: import.meta.dir, stderr: "ignore" });
  } catch {
    return null; // no git here
  }
};
// CI's clone has only the newest commit, so there is nothing to look the hashes up in.
const wholeHistory = git("rev-parse", "--is-shallow-repository")?.stdout.toString().trim() === "false";

describe("changelog", () => {
  test("posts have real dates, newest first, one a day, and something in them", () => {
    const dates = CHANGELOG.map((p) => p.date);
    for (const d of dates) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
    for (const p of CHANGELOG) expect(p.items.length, p.date).toBeGreaterThan(0);
  });

  test("every item is plain text on one line in each language", () => {
    for (const item of items)
      for (const l of LOCALES) {
        expect(item[l].trim(), item.fi).toBe(item[l]);
        expect(item[l], item.fi).toMatch(/^[^<>\n]{5,}$/);
      }
  });

  test("commits are short or full hashes", () => {
    for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{7,40}$/);
  });

  test.skipIf(!wholeHistory)("commits are in this branch's history", () => {
    expect(hashes.filter((h) => git("merge-base", "--is-ancestor", h, "HEAD")?.exitCode !== 0)).toEqual([]);
  });

  test("the site's page has a section for each post and links the commits to GitHub", () => {
    for (const l of LOCALES) {
      const blocks = withLocale(l, () => docBlocks(docsHtml(testConfig()).changelog));
      expect(blocks.filter((b) => b.type === "section")).toHaveLength(CHANGELOG.length);
      const list = blocks.filter((b) => b.type === "item");
      expect(list).toHaveLength(items.length);
      list.forEach((b, i) => {
        expect(b.inline.map((x) => x.text).join("")).toContain(items[i]![l]);
        expect(b.inline.flatMap((x) => (x.href ? [x.href] : []))).toEqual((items[i]!.commits ?? []).map(commitUrl));
      });
    }
  });

  test("the bots show whole posts that fit, always the newest, and the page's address when the site is on", () => {
    const post = (date: string): ChangelogPost => ({ date, items: [{ kind: "new", fi: "a".repeat(100), en: "b".repeat(100), sv: "c".repeat(100), commits: ["abcdef1"] }] });
    const posts = [post("2026-12-03"), post("2026-12-02"), post("2026-12-01")];
    const c = testConfig();
    const off = { ...c, web: { ...c.web, enabled: false } };
    const two = changelogText(off, 320, posts);
    expect(two).toContain("3. joulukuuta 2026");
    expect(two).toContain("2. joulukuuta 2026");
    expect(two).not.toContain("1. joulukuuta 2026");
    expect(two).not.toContain("abcdef1");
    expect(changelogText(off, 10, posts)).toContain("3. joulukuuta 2026");
    const on = { ...c, web: { ...c.web, enabled: true, origin: "https://kili.test" } };
    expect(changelogText(on, 320, posts)).toEndWith("https://kili.test/changelog");
  });
});
