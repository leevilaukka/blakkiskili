// Europe/Helsinki's clocks: midnight, the change of year, and the two nights a year the clocks
// change (2026-03-29 03:00 → 04:00, 2026-10-25 04:00 → 03:00). And that whoever asks (the bot, the
// site, a group's page, a screen) gets the same estimate at the same moment.

import { afterEach, describe, expect, test } from "bun:test";
import { createBot } from "../src/bot/index.ts";
import { RateLimiter } from "../src/bot/ratelimit.ts";
import type { Config } from "../src/config.ts";
import { estimateFor } from "../src/lib/bac.ts";
import { hhmm, lastClockTime, num } from "../src/lib/format.ts";
import { nightByKey, nightOf } from "../src/lib/hangover.ts";
import { nightWindow } from "../src/lib/recap.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { serveTestApp, setup, TEST_SECRET, tg } from "./helpers.ts";

const at = (s: string) => Date.parse(s);
const iso = (t: number) => new Date(t).toISOString();
/** Around both changes of the clocks and the change of year. */
const SPANS = [
  ["2026-03-28T00:00Z", "2026-03-30T12:00Z"],
  ["2026-10-24T00:00Z", "2026-10-26T12:00Z"],
  ["2026-12-31T00:00Z", "2027-01-01T12:00Z"],
].map(([from, to]) => [at(from!), at(to!)] as const);

describe("typed clock times (klo 23.10)", () => {
  test("mean the latest such moment behind us, on every night of the year", () => {
    const wrong: string[] = [];
    for (const [from, to] of SPANS) {
      for (let now = from; now < to; now += 30 * MINUTE_MS) {
        for (let half = 0; half < 48; half += 1) {
          const asked = `${String(half >> 1).padStart(2, "0")}:${half % 2 ? "30" : "00"}`;
          const got = lastClockTime(now, half >> 1, half % 2 ? 30 : 0);
          // The slow and sure way: back from now until the clock shows it.
          let latest = now;
          while (hhmm(latest) !== asked && latest > now - 49 * HOUR_MS) latest -= 30 * MINUTE_MS;
          // 03:00-03:59 never came on 29 March: an hour later then, as the clock had moved.
          if (hhmm(got) !== asked && got >= at("2026-03-29T01:00Z") && got < at("2026-03-29T02:00Z") && asked.startsWith("03")) continue;
          if (got !== latest) wrong.push(`at ${iso(now)} "${asked}" is ${iso(got)}, not ${iso(latest)}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  test("in the hour that comes twice in October: the one just passed, not a day ago", () => {
    // 03:30 summer time, half an hour before the clocks go back; then 03:30 again in winter time
    expect(iso(lastClockTime(at("2026-10-25T00:30Z"), 3, 0))).toBe("2026-10-25T00:00:00.000Z");
    expect(iso(lastClockTime(at("2026-10-25T01:30Z"), 3, 0))).toBe("2026-10-25T01:00:00.000Z");
    expect(iso(lastClockTime(at("2026-10-25T01:10Z"), 3, 30))).toBe("2026-10-25T00:30:00.000Z");
  });
});

describe("nights, noon to noon", () => {
  test("every moment is in the night it is named after, the last minute before noon too", () => {
    for (const [from, to] of SPANS) {
      for (let t = from; t < to; t += 20_000) {
        const night = nightOf(t);
        if (!(night.from <= t && t < night.to)) throw new Error(`${iso(t)} isn't in ${night.key}`);
        if (t % HOUR_MS === 0) {
          expect(nightByKey(night.key)).toEqual(night);
          expect([hhmm(night.from), hhmm(night.to), hhmm(nightWindow(t).from)]).toEqual(["12:00", "12:00", "12:00"]);
        }
      }
    }
  });

  test("a drink a minute before noon is listed with its own night's numbers", () => {
    const { services, clock } = setup(at("2026-11-07T18:00:00Z"));
    const { profile } = services.accounts.register(tg(1), { name: "a", weight: 80, height: 180, gender: "mies" });
    services.drinks.add(profile.id, 12_000, "Aamukalja", { at: at("2026-11-07T09:59:30Z") }); // 11:59:30
    clock.now += DAY_MS;
    const nights = services.hangovers.nights({ ...services.accounts.get(profile.id)! });
    expect(nights.map((n) => [n.night.key, n.drinks])).toEqual([["2026-11-06", 1]]);
  });
});

describe("the same estimate everywhere", () => {
  let close = () => {};
  afterEach(() => close());

  const config = {
    botToken: "123:TEST", appSecret: TEST_SECRET, dbPath: ":memory:", adminIds: [], mode: "polling", port: 0,
    inactivity: { deleteAfterDays: 730, warnDaysBefore: 30 }, backup: {}, accountLinking: false, web: { enabled: false, origin: "" }, auth: {},
  } as unknown as Config;

  for (const [name, start] of [
    ["an ordinary midnight", "2026-11-06T20:00:00Z"],
    ["the night the clocks go forward", "2026-03-28T21:00:00Z"],
    ["the night the clocks go back", "2026-10-24T21:00:00Z"],
    ["New Year", "2026-12-31T19:00:00Z"],
  ] as const) {
    test(name, async () => {
      const w = setup(at(start));
      const { services, clock } = w;
      const ORIGIN = "https://kili.test";
      const app = serveTestApp({ services, botToken: "1:x", botUsername: "b", origin: ORIGIN, live: { tickMs: 1_000_000 } });
      close = () => app.close();
      const { id } = services.accounts.register(tg(1), { name: "Testaaja", weight: 80, height: 180, gender: "mies" }).profile;
      const session = `__Host-kili=${services.webSessions.createSession(id, null).sessionToken}`;
      const call = async (method: string, path: string, body?: unknown, cookie = session) => {
        const headers = { cookie, ...(method === "GET" ? {} : { origin: ORIGIN, "x-kili": "1" }) };
        const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
        return (await res.json()) as any;
      };

      const said: string[] = [];
      const bot = createBot(config, services, { limiter: new RateLimiter(10_000, 60_000) });
      bot.botInfo = { id: 42, is_bot: true, first_name: "Kili", username: "kili_test_bot" } as typeof bot.botInfo;
      bot.api.config.use(async (_prev, _method, payload) => {
        if ("text" in payload) said.push(String(payload.text));
        return { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: "private" }, text: "" } } as any;
      });
      let updates = 0;
      const command = async (text: string) => {
        said.length = 0;
        updates += 1;
        const chat = { id: 1, type: "private" as const, first_name: "T" };
        const from = { id: 1, is_bot: false, first_name: "Testaaja" };
        const entities = [{ type: "bot_command" as const, offset: 0, length: text.length }];
        await bot.handleUpdate({ update_id: updates, message: { message_id: updates, date: 0, text, from, chat, entities } });
        return said.join("\n");
      };

      const group = await call("POST", "/api/groups", { name: "Bileet" });
      const token = services.screens.create({ groupId: group.id }, id, 12 * HOUR_MS);
      const screenCookie = `__Host-kili-screen=${(token as { token: string }).token}`;

      // One an hour from both: the bot's shortcut and the site.
      for (let h = 0; h < 8; h += 1) {
        if (h < 5) await (h % 2 ? call("POST", "/api/drinks", { kind: "preset", id: "b33a" }) : command("/kalja033"));
        clock.now += HOUR_MS;
        const body = services.accounts.get(id)!;
        const drinks = services.drinks.since(id, clock.now - 3 * DAY_MS);
        expect(drinks).toHaveLength(Math.min(h + 1, 5));
        const { permilles } = estimateFor(body, drinks, clock.now);
        const dashboard = await call("GET", "/api/dashboard");
        const view = await call("GET", `/api/groups/${group.id}`);
        const screen = await call("GET", "/api/screen", undefined, screenCookie);
        expect({
          site: dashboard.permille,
          group: view.members[0].permille,
          screen: screen.members[0].permille,
          listing: services.groups.statusesOf(group.id)[0]!.permilles,
          // someone under 0.1 ‰ the whole time has no line
          chart: screen.chart.lines[0]?.current ?? permilles,
        }).toEqual({ site: permilles, group: permilles, screen: permilles, listing: permilles, chart: permilles });
        if (permilles > 0) expect(await command("/promillet")).toContain(num(permilles));
      }

      // The clock on the wall jumped or not, eight hours have burned eight hours' worth: an estimate
      // of the same drinks at the same distances on a plain day is the same.
      const plain = at("2026-06-06T12:00:00Z");
      const shift = plain - clock.now;
      const moved = services.drinks.since(id, 0).map((d) => ({ ...d, createdAt: d.createdAt + shift }));
      expect(estimateFor(services.accounts.get(id)!, moved, plain).permilles).toBe(
        estimateFor(services.accounts.get(id)!, services.drinks.since(id, 0), clock.now).permilles,
      );
    });
  }
});
