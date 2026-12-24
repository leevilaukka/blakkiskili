import { describe, expect, test } from "bun:test";
import { GrammyError, HttpError, type Api } from "grammy";
import { postYear, runGroupYearPosts } from "../src/bot/groupyearpost.ts";
import { setup, tg } from "./helpers.ts";

const at = (iso: string) => Date.parse(`${iso}+02:00`);
const NOON = at("2026-12-05T22:00:00");
const POST = at("2027-01-01T15:00:00");

/** Telegram groups by chat id, each with this many members who drank in 2026. */
function world(groups: Record<number, number>) {
  const w = setup(NOON);
  let user = 1;
  for (const [chat, drinkers] of Object.entries(groups)) {
    for (let i = 0; i < drinkers; i++) {
      const p = w.services.accounts.register(tg(user++), { name: "n", weight: 80, height: 180, gender: "mies" }).profile;
      w.services.groups.join(p.id, Number(chat), "Kerho");
      w.services.drinks.add(p.id, 12_000, "Lonkero", { at: NOON - 60_000 });
    }
    w.services.groups.rememberChat(Number(chat));
  }
  const sent: { chat: number; text: string; opts: any }[] = [];
  let fail: (chat: number) => Error | null = () => null;
  const api = {
    sendMessage: async (chat: number, text: string, opts: unknown) => {
      const e = fail(chat);
      if (e) throw e;
      sent.push({ chat, text, opts });
    },
  } as unknown as Api;
  const run = (appLink: (path: string) => string | null = () => null) => runGroupYearPosts({ api, services: w.services, appLink, webOrigin: "https://kili.test" }, async () => {});
  return { ...w, sent, run, failWith: (f: typeof fail) => (fail = f) };
}
const refused = (code: number) => new GrammyError("x", { ok: false, error_code: code, description: "x" }, "sendMessage", {});

describe("the yearly post to Telegram groups", () => {
  test("1 January from 15:00, then by day until the 3rd", () => {
    for (const t of ["2026-12-31T16:00:00", "2027-01-01T11:00:00", "2027-01-01T14:59:00", "2027-01-01T21:00:00", "2027-01-02T03:00:00", "2027-01-04T15:00:00", "2027-02-01T15:00:00"]) expect(postYear(at(t))).toBeNull();
    for (const t of ["2027-01-01T15:00:00", "2027-01-02T12:00:00", "2027-01-03T20:59:00"]) expect(postYear(at(t))).toBe(2026);
  });

  test("once, silently, without numbers or names, and only to groups with a review", async () => {
    const w = world({ [-1001]: 3, [-1002]: 2 });
    expect(await w.run()).toEqual({ sent: 0, undeliverable: 0, failed: 0 }); // December
    w.clock.now = POST;
    expect(await w.run()).toEqual({ sent: 1, undeliverable: 0, failed: 0 });
    const id = w.services.deps.crypto.groupKey(-1001);
    expect(w.sent[0]).toMatchObject({ chat: -1001, opts: { disable_notification: true, parse_mode: "HTML" } });
    expect(w.sent[0]!.text).toContain("Ryhmän vuosi 2026");
    expect(w.sent[0]!.text).not.toContain("Kerho");
    expect(w.sent[0]!.opts.reply_markup.inline_keyboard[0][0].url).toBe(`https://kili.test/groups/${id}/year`);
    expect((await w.run()).sent).toBe(0);
    // next year again, if there is a year to tell of
    w.clock.now = at("2028-01-01T15:00:00");
    expect((await w.run()).sent).toBe(0);
  });

  test("the link opens the Mini App where there is one", async () => {
    const w = world({ [-1001]: 3 });
    w.clock.now = POST;
    await w.run((path) => `https://t.me/b?startapp=${path}`);
    expect(w.sent[0]!.opts.reply_markup.inline_keyboard[0][0].url).toStartWith("https://t.me/b?startapp=/groups/");
  });

  test("a group that turned them off gets none", async () => {
    const w = world({ [-1001]: 3 });
    const id = w.services.deps.crypto.groupKey(-1001);
    w.clock.now = POST;
    w.services.groups.setPosts(id, false);
    expect((await w.run()).sent).toBe(0);
    w.services.groups.setPosts(id, true);
    expect((await w.run()).sent).toBe(1);
  });

  test("a chat the bot is out of is given up on; when Telegram is down the rest wait", async () => {
    const w = world({ [-1001]: 3, [-1002]: 3, [-1003]: 3 });
    w.clock.now = POST;
    w.failWith((chat) => (chat === -1001 ? refused(403) : chat === -1002 ? new HttpError("down", new Error("reset")) : null));
    const first = await w.run();
    expect(first.failed).toBe(1);
    w.failWith((chat) => (chat === -1001 ? refused(403) : null));
    await w.run();
    expect(w.sent.map((s) => s.chat).sort()).toEqual([-1002, -1003].sort());
    expect(await w.run()).toEqual({ sent: 0, undeliverable: 0, failed: 0 });
  });
});
