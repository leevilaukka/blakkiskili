import { describe, expect, test } from "bun:test";
import { SPEED_METRICS, SPEED_OVER, SPEED_STEPS, speedStep } from "../shared/pagespeed.ts";
import { DAY_MS } from "../src/lib/units.ts";
import { shiftScore, slowestTap } from "../web/src/lib/app/pagespeed-core.ts";
import { serveTestApp, setup } from "./helpers.ts";

const ORIGIN = "https://kili.test";

describe("the arithmetic", () => {
  test("a layout's jumps count by the worst burst, without those a tap made", () => {
    const score = shiftScore();
    const at = (startTime: number, value: number, hadRecentInput = false) => score.add({ startTime, value, hadRecentInput });
    expect(score.worst()).toBe(0);
    at(100, 0.05);
    at(900, 0.05);
    at(1000, 0.9, true);
    expect(score.worst()).toBeCloseTo(0.1);
    at(1900, 0.06); // a second later: a new burst
    expect(score.worst()).toBeCloseTo(0.1);
    at(2500, 0.07);
    expect(score.worst()).toBeCloseTo(0.13);
  });

  test("a burst lasts five seconds at most", () => {
    const score = shiftScore();
    for (let t = 100; t < 10_100; t += 500) score.add({ startTime: t, value: 0.01, hadRecentInput: false });
    expect(score.worst()).toBeCloseTo(0.1);
  });

  test("the slowest tap counts once however many events it made, and one in fifty is passed over", () => {
    const taps = slowestTap();
    expect(taps.ms()).toBeNull();
    taps.add({ interactionId: 0, duration: 5000 }); // not a tap or a key: a pointer moving
    expect(taps.ms(3)).toBeNull();
    taps.add({ interactionId: 7, duration: 40 });
    taps.add({ interactionId: 7, duration: 320 });
    taps.add({ interactionId: 8, duration: 90 });
    expect(taps.ms()).toBe(320);
    expect(taps.ms(49)).toBe(320);
    expect(taps.ms(50)).toBe(90);
    expect(taps.ms(500)).toBe(90); // the rest were too quick to be told of
  });

  test("the good limit is a step of its own", () => {
    for (const m of SPEED_METRICS) {
      const { good, edges } = SPEED_STEPS[m];
      expect(edges).toContain(good);
      expect([...edges].sort((a, b) => a - b)).toEqual([...edges]);
      expect(speedStep(m, good)).toBe(good);
      expect(speedStep(m, good + 1)).toBeGreaterThan(good);
      expect(speedStep(m, 0)).toBe(edges[0]!);
      expect(speedStep(m, edges.at(-1)! + 1)).toBe(SPEED_OVER);
    }
  });
});

describe("the counts", () => {
  test("a day's loads by step, and what 75 in a hundred got", () => {
    const { db, services, clock } = setup();
    for (const lcp of [400, 900, 950, 7000]) services.stats.recordPageSpeed({ page: "/login", device: "phone", lcp, cls: 0 });
    services.stats.recordPageSpeed({ page: "/login", device: "wide", inp: 9000 });
    expect(db.query("SELECT page, device, metric, step, uses FROM page_speed_usage ORDER BY device, metric, step").all()).toEqual([
      { page: "/login", device: "phone", metric: "cls", step: 10, uses: 4 },
      { page: "/login", device: "phone", metric: "lcp", step: 500, uses: 1 },
      { page: "/login", device: "phone", metric: "lcp", step: 1000, uses: 2 },
      { page: "/login", device: "phone", metric: "lcp", step: 10_000, uses: 1 },
      { page: "/login", device: "wide", metric: "inp", step: SPEED_OVER, uses: 1 },
    ]);
    expect(services.stats.pageSpeed()).toEqual([
      { page: "/login", device: "phone", metric: "lcp", uses: 4, p75: 1000, good: 0.75 },
      { page: "/login", device: "phone", metric: "cls", uses: 4, p75: 10, good: 1 },
      { page: "/login", device: "wide", metric: "inp", uses: 1, p75: null, good: 0 },
    ]);
    clock.now += 29 * DAY_MS;
    expect(services.stats.pageSpeed()).toHaveLength(3);
    clock.now += DAY_MS;
    expect(services.stats.pageSpeed()).toEqual([]);
  });

  test("the server takes what a browser could measure from anyone, and nothing made up", async () => {
    const { db, services } = setup();
    const app = serveTestApp({ services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN });
    const post = async (body: unknown) =>
      (await app(new Request(`${ORIGIN}/api/page-speed`, { method: "POST", headers: { origin: ORIGIN, "x-kili": "1", "content-type": "application/json" }, body: JSON.stringify(body) }))).status;
    try {
      expect(await post({ page: "/groups/[id]", device: "phone", lcp: 1200, inp: 48, cls: 0 })).toBe(200);
      expect(await post({ page: "/", device: "wide", inp: 60 })).toBe(200);
      const load = { page: "/", device: "phone", lcp: 1200 };
      for (const wrong of [{}, { ...load, page: "/groups/0123" }, { ...load, device: "tv" }, { ...load, lcp: -1 }, { ...load, lcp: "1" }, { ...load, lcp: 1e12 }, { page: "/", device: "phone" }]) {
        expect(await post(wrong)).toBe(400);
      }
      expect(db.query("SELECT SUM(uses) AS n FROM page_speed_usage").get()).toEqual({ n: 4 });
    } finally {
      app.close();
    }
  });
});
