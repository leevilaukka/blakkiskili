// Calibrate: the algorithm registry, units, input checks, comparisons, statistics, the service,
// the research opt-in and the API.

import { modelHistory } from "../src/services/bacmodel.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { calculateEbac, type BodyProfile, type DrinkSample } from "../src/lib/alcomath.ts";
import { ALGORITHMS, algorithmKey, BLAKKISVUOHI_V1, DEFAULT_ALGORITHM, drinksBefore, findAlgorithm } from "../src/lib/bac.ts";
import {
  BREATH_RATIO,
  compare,
  errorStats,
  MIN_STATS_SAMPLE,
  parseObservation,
  parseReadingText,
  sessionAt,
  toPermille,
} from "../src/lib/calibration.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { lastClockTime } from "../src/lib/format.ts";
import { MAX_OBSERVATIONS } from "../src/services/calibration.ts";
import { SESSION_GAP_MS } from "../src/services/drinks.ts";
import { RESEARCH_CONSENT_VERSION } from "../src/services/research.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";
import { toCsv } from "../src/lib/csv.ts";
import { legacyHash } from "../src/lib/ids.ts";
import { sealBody } from "../src/db/body.ts";
import { sealReading } from "../src/db/reading.ts";

const T0 = Date.parse("2026-11-06T18:00:00Z");
const BODY: BodyProfile = { weight: 80, height: 180, gender: "mies" };
const DRINKS: DrinkSample[] = [
  { alcoholMg: 12000, createdAt: T0 },
  { alcoholMg: 12000, createdAt: T0 + HOUR_MS },
  { alcoholMg: 15000, createdAt: T0 + 2 * HOUR_MS },
];

describe("algorithms", () => {
  test("Bläkkisvuohi v1 is calculateEbac, unchanged, over the drinks before the moment", () => {
    for (const at of [T0 + 30 * MINUTE_MS, T0 + 2 * HOUR_MS + 10 * MINUTE_MS, T0 + 3 * HOUR_MS, T0 + 8 * HOUR_MS]) {
      const expected = calculateEbac(BODY, DRINKS.filter((d) => d.createdAt < at), at).permilles;
      expect(BLAKKISVUOHI_V1.estimate(BODY, DRINKS, at)).toBe(expected);
    }
  });

  test("its numbers are pinned", () => {
    expect(BLAKKISVUOHI_V1.estimate(BODY, DRINKS, T0 + 2 * HOUR_MS + 10 * MINUTE_MS)).toBeCloseTo(0.36927204586527745, 15);
    expect(BLAKKISVUOHI_V1.estimate(BODY, DRINKS, T0 + 3 * HOUR_MS)).toBeCloseTo(0.3376103303642253, 15);
    expect(BLAKKISVUOHI_V1.estimate(BODY, DRINKS, T0 + 5 * HOUR_MS)).toBe(0);
  });

  test("drinks at or after the moment are never used", () => {
    const at = T0 + 3 * HOUR_MS;
    const before = BLAKKISVUOHI_V1.estimate(BODY, DRINKS, at);
    // calculateEbac itself, given a later drink, would start a new session from it and answer 0.
    const later = [...DRINKS, { alcoholMg: 20000, createdAt: at }, { alcoholMg: 20000, createdAt: at + 10 * HOUR_MS }];
    expect(calculateEbac(BODY, later, at).permilles).toBe(0);
    expect(BLAKKISVUOHI_V1.estimate(BODY, later, at)).toBe(before);
    expect(drinksBefore(later, at, BLAKKISVUOHI_V1.windowMs)).toEqual(DRINKS);
  });

  test("only the 3 days before the moment count", () => {
    const old = { alcoholMg: 50000, createdAt: T0 - 3 * 24 * HOUR_MS - 1 };
    expect(drinksBefore([old, ...DRINKS], T0 + HOUR_MS, BLAKKISVUOHI_V1.windowMs)).toEqual([DRINKS[0]!]);
  });

  test("are identified by id and version; the default is the bot's own", () => {
    expect(DEFAULT_ALGORITHM).toBe(BLAKKISVUOHI_V1);
    expect(ALGORITHMS[0]).toBe(DEFAULT_ALGORITHM);
    expect(algorithmKey(BLAKKISVUOHI_V1)).toBe("blakkisvuohi@1");
    expect(findAlgorithm("blakkisvuohi", "1")).toBe(BLAKKISVUOHI_V1);
    expect(findAlgorithm("blakkisvuohi", "2")).toBeUndefined();
    expect(new Set(ALGORITHMS.map(algorithmKey)).size).toBe(ALGORITHMS.length);
  });
});

describe("units", () => {
  test("‰ as it is, % times ten, mg/l of breath with the ratio", () => {
    expect(toPermille(0.5, "permille")).toBe(0.5);
    expect(toPermille(0.05, "percent")).toBeCloseTo(0.5, 12);
    expect(BREATH_RATIO).toBe(2100);
    expect(toPermille(0.25, "mg_l")).toBeCloseTo(0.525, 12);
    expect(toPermille(0.22, "mg_l", 2300)).toBeCloseTo(0.506, 12);
  });
});

describe("checking a measurement", () => {
  const now = T0;
  const ok = { measuredAt: now - HOUR_MS, value: 0.45, unit: "permille" };

  test("takes a good one, trimmed and rounded", () => {
    expect(parseObservation({ ...ok, value: 0.45678, deviceMaker: "  Alcosense ", deviceModel: "", notes: " syöty\nhyvin " }, now)).toEqual({
      measuredAt: now - HOUR_MS,
      value: 0.457,
      unit: "permille",
      deviceMaker: "Alcosense",
      deviceModel: null,
      notes: "syöty\nhyvin",
    });
  });

  test("times: epoch ms, not in the future (a minute of clock drift is now), not before 2015", () => {
    expect(parseObservation({ ...ok, measuredAt: now + 30_000 }, now)).toMatchObject({ measuredAt: now });
    expect(parseObservation({ ...ok, measuredAt: now + 2 * MINUTE_MS }, now)).toBe("invalid_time");
    expect(parseObservation({ ...ok, measuredAt: Date.parse("2014-12-31T00:00:00Z") }, now)).toBe("invalid_time");
    expect(parseObservation({ ...ok, measuredAt: "2026-11-06T17:00" }, now)).toBe("invalid_time");
    expect(parseObservation({ ...ok, measuredAt: 1.5 }, now)).toBe("invalid_time");
    expect(parseObservation({ ...ok, measuredAt: undefined }, now)).toBe("invalid_time");
  });

  test("values within each unit's range", () => {
    expect(parseObservation({ ...ok, value: 0 }, now)).toMatchObject({ value: 0 });
    expect(parseObservation({ ...ok, value: -0.1 }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, value: 5.01 }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, value: 0.6, unit: "percent" }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, value: 0.3, unit: "percent" }, now)).toMatchObject({ unit: "percent" });
    expect(parseObservation({ ...ok, value: 2.6, unit: "mg_l" }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, value: Number.NaN }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, value: "0.5" }, now)).toBe("invalid_value");
    expect(parseObservation({ ...ok, unit: "g/dl" }, now)).toBe("invalid_unit");
  });

  test("device and notes: short text without control characters", () => {
    expect(parseObservation({ ...ok, deviceMaker: "x".repeat(61) }, now)).toBe("invalid_device");
    expect(parseObservation({ ...ok, deviceModel: "a\u0000b" }, now)).toBe("invalid_device");
    expect(parseObservation({ ...ok, deviceModel: 5 }, now)).toBe("invalid_device");
    expect(parseObservation({ ...ok, notes: "x".repeat(501) }, now)).toBe("invalid_notes");
    expect(parseObservation({ ...ok, notes: "a‮b" }, now)).toBe("invalid_notes");
  });
});

describe("a reading typed in a chat", () => {
  test("number, optional unit (‰ by default), optional time", () => {
    expect(parseReadingText("0,45")).toEqual({ value: 0.45, unit: "permille", clock: null });
    expect(parseReadingText(" 0.45‰ ")).toEqual({ value: 0.45, unit: "permille", clock: null });
    expect(parseReadingText("0,45 promillea")).toMatchObject({ unit: "permille" });
    expect(parseReadingText("0,045 %")).toEqual({ value: 0.045, unit: "percent", clock: null });
    expect(parseReadingText("0,21 mg/l klo 23.10")).toEqual({ value: 0.21, unit: "mg_l", clock: { hour: 23, minute: 10 } });
    expect(parseReadingText("0,21 MG / L 7:05")).toEqual({ value: 0.21, unit: "mg_l", clock: { hour: 7, minute: 5 } });
  });

  test("anything else is not a reading", () => {
    for (const bad of ["", "paljon", "-0,3", "0,3 ppm", "0,3 klo 24.00", "0,3 klo 23.60", "0,3 klo", "1e3"]) expect(parseReadingText(bad)).toBeNull();
  });

  test("a typed time is the latest such moment in Helsinki, today or yesterday", () => {
    const now = Date.parse("2026-11-06T20:00:00Z"); // 22.00 in Helsinki (UTC+2)
    expect(lastClockTime(now, 21, 30)).toBe(Date.parse("2026-11-06T19:30:00Z"));
    expect(lastClockTime(now, 22, 0)).toBe(now);
    expect(lastClockTime(now, 23, 0)).toBe(Date.parse("2026-11-05T21:00:00Z"));
    // Across the change to summer time (29.3.2026 at 03.00 EET → 04.00 EEST)
    const spring = Date.parse("2026-03-29T12:00:00Z"); // 15.00 EEST
    expect(lastClockTime(spring, 12, 0)).toBe(Date.parse("2026-03-29T09:00:00Z"));
    expect(lastClockTime(spring, 23, 0)).toBe(Date.parse("2026-03-28T21:00:00Z"));
  });
});

describe("comparing", () => {
  test("estimate, difference (estimate − measurement), relative difference and phase", () => {
    const rising = compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0 + 2 * HOUR_MS + 10 * MINUTE_MS, 0.5);
    expect(rising).toEqual({
      algorithm: { id: "blakkisvuohi", version: "1", name: "Bläkkisvuohi" },
      status: "ok",
      estimate: 0.369,
      difference: -0.131,
      relative: -0.261,
      phase: "absorption",
      drinks: 3,
    });
    expect(compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0 + 3 * HOUR_MS, 0.3)).toMatchObject({ estimate: 0.338, difference: 0.038, phase: "elimination" });
  });

  test("no relative difference for a small measurement; no phase when the estimate is 0", () => {
    expect(compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0 + 3 * HOUR_MS, 0.1)).toMatchObject({ relative: null, difference: 0.238 });
    expect(compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0 + 5 * HOUR_MS, 0)).toMatchObject({ status: "ok", estimate: 0, difference: 0, phase: null });
  });

  test("without drinks before the measurement there is nothing to compare", () => {
    const none = { status: "no_drinks", estimate: null, difference: null, relative: null, phase: null, drinks: 0 };
    expect(compare(BLAKKISVUOHI_V1, BODY, [], T0, 0.2)).toMatchObject(none);
    // only drinks after it
    expect(compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0, 0.2)).toMatchObject(none);
    // only drinks long before it
    expect(compare(BLAKKISVUOHI_V1, BODY, DRINKS, T0 + 4 * 24 * HOUR_MS, 0)).toMatchObject(none);
  });

  test("a drink logged after the measurement changes nothing", () => {
    const at = T0 + 2 * HOUR_MS + 30 * MINUTE_MS;
    const later = [...DRINKS, { alcoholMg: 30000, createdAt: at + MINUTE_MS }];
    expect(compare(BLAKKISVUOHI_V1, BODY, later, at, 0.4)).toEqual(compare(BLAKKISVUOHI_V1, BODY, DRINKS, at, 0.4));
  });

  test("the session: drinks before the measurement without a 6 h pause", () => {
    const evening = [{ alcoholMg: 12000, createdAt: T0 - 24 * HOUR_MS }, ...DRINKS];
    expect(sessionAt(evening, T0 + 3 * HOUR_MS, SESSION_GAP_MS, 0.3)).toEqual({ start: T0, end: T0 + 2 * HOUR_MS, drinks: 3 });
    // the next morning, long after: no session unless the estimate is still up
    expect(sessionAt(evening, T0 + 12 * HOUR_MS, SESSION_GAP_MS, 0)).toBeNull();
    expect(sessionAt(evening, T0 + 12 * HOUR_MS, SESSION_GAP_MS, 0.1)).toMatchObject({ start: T0 });
    expect(sessionAt(evening, T0 - 25 * HOUR_MS, SESSION_GAP_MS, null)).toBeNull();
  });
});

describe("statistics", () => {
  test("nothing but the count below the minimum sample", () => {
    expect(MIN_STATS_SAMPLE).toBe(3);
    expect(errorStats([])).toEqual({ n: 0, meanError: null, meanAbsoluteError: null, medianAbsoluteError: null });
    expect(errorStats([0.1, -0.2])).toEqual({ n: 2, meanError: null, meanAbsoluteError: null, medianAbsoluteError: null });
  });

  test("mean error, mean and median absolute error", () => {
    expect(errorStats([0.1, -0.2, 0.4])).toEqual({ n: 3, meanError: 0.1, meanAbsoluteError: 0.233, medianAbsoluteError: 0.2 });
    expect(errorStats([0.1, -0.2, 0.4, -0.3])).toEqual({ n: 4, meanError: 0, meanAbsoluteError: 0.25, medianAbsoluteError: 0.25 });
    expect(errorStats([0.5], 1)).toEqual({ n: 1, meanError: 0.5, meanAbsoluteError: 0.5, medianAbsoluteError: 0.5 });
  });
});

describe("the service", () => {
  const input = (over: Partial<Parameters<ReturnType<typeof setup>["services"]["calibration"]["add"]>[2]> = {}) => ({
    measuredAt: T0 + 3 * HOUR_MS,
    value: 0.3,
    unit: "permille" as const,
    deviceMaker: "Alcosense",
    deviceModel: "Pro",
    notes: "Hampaat pesty",
    ...over,
  });

  function world() {
    const w = setup(T0 + 4 * HOUR_MS);
    const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    for (const d of DRINKS) w.services.drinks.add(alice.id, d.alcoholMg, "Olut", { at: d.createdAt });
    return { ...w, alice };
  }

  test("add, edit, delete; notes are stored encrypted", () => {
    const { services, alice, db } = world();
    const added = services.calibration.add(alice.id, alice, input());
    if (added === "full") throw new Error("full");
    expect(added).toMatchObject({ value: 0.3, unit: "permille", permille: 0.3, breathRatio: null, notes: "Hampaat pesty", body: { weight: 80, height: 180, gender: "mies" } });
    const stored = db.query("SELECT notes_enc FROM calibration_observations").get() as { notes_enc: string };
    expect(stored.notes_enc).not.toContain("Hampaat");

    const edited = services.calibration.update(alice.id, added.id, input({ value: 0.12, unit: "mg_l", notes: null }));
    expect(edited).toMatchObject({ value: 0.12, unit: "mg_l", breathRatio: 2100, permille: 0.252, notes: null });
    expect(services.calibration.delete(alice.id, added.id)).toBe(true);
    expect(services.calibration.delete(alice.id, added.id)).toBe(false);
    expect(services.calibration.list(alice.id)).toEqual([]);
  });

  test("comparisons use the body data from when the measurement was added", () => {
    const { services, alice } = world();
    const added = services.calibration.add(alice.id, alice, input());
    if (added === "full") throw new Error("full");
    const before = services.calibration.evaluate(alice.id, added);
    expect(before.comparisons[0]).toMatchObject({ status: "ok", estimate: 0.338, difference: 0.038 });
    services.accounts.updateWeight(alice.id, 60);
    expect(services.calibration.evaluate(alice.id, services.calibration.get(alice.id, added.id)!)).toEqual(before);
  });

  test("a drink logged later at a time after the measurement doesn't change it; one backdated before it does", () => {
    const { services, alice } = world();
    const added = services.calibration.add(alice.id, alice, input());
    if (added === "full") throw new Error("full");
    const first = services.calibration.evaluate(alice.id, added).comparisons[0]!;
    services.drinks.add(alice.id, 20000, "Myöhempi", { at: T0 + 3 * HOUR_MS + MINUTE_MS });
    expect(services.calibration.evaluate(alice.id, added).comparisons[0]).toEqual(first);
    services.drinks.add(alice.id, 20000, "Unohtunut", { at: T0 + 2 * HOUR_MS + 30 * MINUTE_MS });
    expect(services.calibration.evaluate(alice.id, added).comparisons[0]!.drinks).toBe(4);
  });

  test("summary: totals, sessions and error statistics of the default algorithm", () => {
    const { services, alice } = world();
    for (const [minutes, value] of [[130, 0.5], [180, 0.3], [200, 0.25], [240, 0.2]] as const) {
      services.calibration.add(alice.id, alice, input({ measuredAt: T0 + minutes * MINUTE_MS, value }));
    }
    // one with nothing to compare against
    services.calibration.add(alice.id, alice, input({ measuredAt: T0 - 10 * HOUR_MS, value: 0 }));
    const items = services.calibration.items(alice.id);
    expect(items.map((i) => i.measuredAt)).toEqual([...items.map((i) => i.measuredAt)].sort((a, b) => b - a));
    const summary = services.calibration.summary(items);
    expect(summary).toMatchObject({ algorithm: { id: "blakkisvuohi", version: "1" }, observations: 5, comparable: 4, sessions: 1, minSample: 3 });
    expect(summary.all.n).toBe(4);
    expect(summary.all.meanAbsoluteError).not.toBeNull();
    expect(summary.absorption.n + summary.elimination.n).toBe(4);
    expect(summary.absorption.n).toBe(1);
    expect(summary.absorption.meanError).toBeNull();
  });

  test("at most MAX_OBSERVATIONS per account", () => {
    const { services, alice, db, crypto } = world();
    const insert = db.query(
      "INSERT INTO calibration_observations (user_id, measured_at, reading_enc, body_enc, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)",
    );
    const body = sealBody(crypto, "calibration_observations.body_enc", alice.id, { weight: 80, height: 180, gender: "mies" });
    const zero = sealReading(crypto, alice.id, { value: 0, unit: "permille", breathRatio: null, permille: 0, deviceMaker: null, deviceModel: null });
    db.transaction(() => {
      for (let i = 0; i < MAX_OBSERVATIONS; i++) insert.run(alice.id, T0 - i, zero, body);
    })();
    expect(services.calibration.add(alice.id, alice, input())).toBe("full");
  });

  test("deleting them all, or the account, takes them away; exports include them", () => {
    const { services, alice, db } = world();
    services.calibration.add(alice.id, alice, input());
    services.calibration.add(alice.id, alice, input({ value: 0.2 }));
    const gdpr = services.accounts.exportGdpr(alice.id)!["calibration.json"] as any;
    expect(gdpr.calibrationObservations).toHaveLength(2);
    expect(gdpr.calibrationObservations[0]).toMatchObject({ value: 0.3, unit: "permille", notes: "Hampaat pesty", bodyWhenAdded: { weight: 80 } });
    expect(gdpr.researchConsent).toBeNull();
    const csv = services.accounts.exportCsv(alice.id, 1)!.find((f) => f.filename === "calibration.csv");
    expect(csv?.csv).toContain("Hampaat pesty");

    expect(services.calibration.deleteAll(alice.id)).toBe(2);
    expect(services.accounts.exportCsv(alice.id, 1)!.some((f) => f.filename === "calibration.csv")).toBe(false);
    services.calibration.add(alice.id, alice, input());
    services.research.consent(alice.id, RESEARCH_CONSENT_VERSION);
    services.accounts.delete(alice.id);
    expect((db.query("SELECT count(*) AS n FROM calibration_observations").get() as { n: number }).n).toBe(0);
    expect((db.query("SELECT count(*) AS n FROM research_consents").get() as { n: number }).n).toBe(0);
  });
});

describe("research opt-in", () => {
  test("off by default; consent to the current text only; withdrawal deletes it", () => {
    const { services, clock } = setup(T0);
    const alice = services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    expect(services.research.get(alice.id)).toBeNull();
    expect(services.research.hasCurrentConsent(alice.id)).toBe(false);
    expect(services.research.consent(alice.id, "0")).toBe(false);
    expect(services.research.get(alice.id)).toBeNull();

    expect(services.research.consent(alice.id, RESEARCH_CONSENT_VERSION)).toBe(true);
    expect(services.research.get(alice.id)).toEqual({ version: RESEARCH_CONSENT_VERSION, grantedAt: clock.now });
    expect(services.research.hasCurrentConsent(alice.id)).toBe(true);
    expect(services.accounts.exportGdpr(alice.id)!["calibration.json"]!.researchConsent).toEqual({ version: RESEARCH_CONSENT_VERSION, grantedAt: new Date(clock.now).toISOString() });

    expect(services.research.withdraw(alice.id)).toBe(true);
    expect(services.research.withdraw(alice.id)).toBe(false);
    expect(services.research.hasCurrentConsent(alice.id)).toBe(false);
  });

  test("an older version's consent doesn't cover the current text", () => {
    const { services, db } = setup(T0);
    const alice = services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    db.query("INSERT INTO research_consents (user_id, version, granted_at) VALUES (?, '0', 1)").run(alice.id);
    expect(services.research.hasCurrentConsent(alice.id)).toBe(false);
  });

  test("consenting copies no measurement anywhere", () => {
    const { services, db } = setup(T0);
    const alice = services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    services.calibration.add(alice.id, alice, { measuredAt: T0, value: 0.2, unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
    const tables = () => (db.query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    const counts = () => tables().map((t) => (db.query(`SELECT count(*) AS n FROM "${t}"`).get() as { n: number }).n);
    const before = counts();
    services.research.consent(alice.id, RESEARCH_CONSENT_VERSION);
    const after = counts();
    // only research_consents gained a row
    expect(tables().filter((_, i) => after[i] !== before[i])).toEqual(["research_consents"]);
  });
});

// ---------- API ----------

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function apiWorld() {
  const w = setup(T0 + 4 * HOUR_MS);
  const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
  const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 90, height: 185, gender: "mies" }).profile;
  for (const d of DRINKS) w.services.drinks.add(alice.id, d.alcoholMg, "Olut", { at: d.createdAt });
  const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN });
  apps.push(app);
  const cookie = (accountId: string) => `__Host-kili=${w.services.webSessions.createSession(accountId, null).sessionToken}`;
  const call = async (method: string, path: string, opts: { cookie?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.cookie) headers.cookie = opts.cookie;
    if (method !== "GET") {
      headers.origin = ORIGIN;
      headers["x-kili"] = "1";
    }
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...w, alice, bob, call, a: cookie(alice.id), b: cookie(bob.id) };
}

describe("API: calibration", () => {
  const reading = { measuredAt: T0 + 3 * HOUR_MS, value: 0.3, unit: "permille", deviceMaker: "Alcosense", deviceModel: null, notes: null };

  test("add, list, edit, delete", async () => {
    const { call, a } = apiWorld();
    const added = await call("POST", "/api/calibration", { cookie: a, body: reading });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ value: 0.3, permille: 0.3, session: { start: T0, drinks: 3 } });
    expect(added.body.comparisons[0]).toMatchObject({ algorithm: { id: "blakkisvuohi", version: "1" }, status: "ok", estimate: 0.338 });

    const view = await call("GET", "/api/calibration", { cookie: a });
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ observations: [{ id: added.body.id }], summary: { observations: 1, comparable: 1, all: { n: 1, meanError: null } }, breathRatio: 2100 });
    expect(view.body.algorithms[0]).toMatchObject({ id: "blakkisvuohi", version: "1" });
    expect(view.body.research).toMatchObject({ consented: false, collecting: false, version: RESEARCH_CONSENT_VERSION });
    expect(view.body.research.text.length).toBeGreaterThan(0);

    const edited = await call("PUT", `/api/calibration/${added.body.id}`, { cookie: a, body: { ...reading, value: 0.05, unit: "percent" } });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({ id: added.body.id, unit: "percent", permille: 0.5 });

    expect((await call("DELETE", `/api/calibration/${added.body.id}`, { cookie: a })).status).toBe(200);
    expect((await call("DELETE", `/api/calibration/${added.body.id}`, { cookie: a })).status).toBe(404);
  });

  test("checks the input on the server", async () => {
    const { call, a, clock } = apiWorld();
    const post = (body: unknown) => call("POST", "/api/calibration", { cookie: a, body });
    expect((await post({ ...reading, measuredAt: clock.now + HOUR_MS })).body).toEqual({ error: "invalid_time" });
    expect((await post({ ...reading, value: 9 })).body).toEqual({ error: "invalid_value" });
    expect((await post({ ...reading, unit: "ppm" })).body).toEqual({ error: "invalid_unit" });
    expect((await post({ ...reading, notes: "x".repeat(501) })).status).toBe(422);
    expect((await post([1])).status).toBe(400);
  });

  test("measurements are the account's own", async () => {
    const { call, a, b } = apiWorld();
    const added = await call("POST", "/api/calibration", { cookie: a, body: reading });
    expect((await call("PUT", `/api/calibration/${added.body.id}`, { cookie: b, body: reading })).status).toBe(404);
    expect((await call("DELETE", `/api/calibration/${added.body.id}`, { cookie: b })).status).toBe(404);
    expect((await call("GET", "/api/calibration", { cookie: b })).body.observations).toEqual([]);
    expect((await call("GET", "/api/calibration")).status).toBe(401);
    expect((await call("POST", "/api/calibration", { body: reading })).status).toBe(401);
    expect((await call("GET", "/api/calibration", { cookie: a })).body.observations).toHaveLength(1);
  });

  test("a measurement with no drinks before it says so", async () => {
    const { call, b } = apiWorld();
    const added = await call("POST", "/api/calibration", { cookie: b, body: reading });
    expect(added.body.comparisons[0]).toMatchObject({ status: "no_drinks", estimate: null, difference: null });
    expect(added.body.session).toBeNull();
  });

  test("deleting all needs a confirmation", async () => {
    const { call, a } = apiWorld();
    await call("POST", "/api/calibration", { cookie: a, body: reading });
    await call("POST", "/api/calibration", { cookie: a, body: reading });
    expect((await call("DELETE", "/api/calibration", { cookie: a, body: {} })).status).toBe(400);
    expect((await call("DELETE", "/api/calibration", { cookie: a, body: { confirm: true } })).body).toEqual({ ok: true, deleted: 2 });
  });

  test("research consent: the shown version, and withdrawal", async () => {
    const { call, a, services, alice } = apiWorld();
    expect((await call("PUT", "/api/research/consent", { cookie: a, body: { consent: true } })).body).toEqual({ error: "consent_outdated" });
    expect((await call("PUT", "/api/research/consent", { cookie: a, body: { consent: true, version: "old" } })).status).toBe(409);
    expect((await call("PUT", "/api/research/consent", { cookie: a, body: { consent: "yes" } })).status).toBe(400);
    const given = await call("PUT", "/api/research/consent", { cookie: a, body: { consent: true, version: RESEARCH_CONSENT_VERSION } });
    expect(given.body).toMatchObject({ consented: true, consentedVersion: RESEARCH_CONSENT_VERSION, collecting: false });
    expect(services.research.hasCurrentConsent(alice.id)).toBe(true);
    const withdrawn = await call("PUT", "/api/research/consent", { cookie: a, body: { consent: false } });
    expect(withdrawn.body).toMatchObject({ consented: false, consentedAt: null });
    expect(services.research.get(alice.id)).toBeNull();
  });
});

// ---------- the personal model ----------

import { DEFAULT_PARAMS, estimateFor, estimateWith, paramsAt, PERSONAL_MODEL, scaleDrinks, type PersonalParams } from "../src/lib/bac.ts";
import {
  boundOf,
  BURN_RANGE,
  DOSE_RANGE,
  fitPersonalModel,
  fittedEstimate,
  isFittable,
  MIN_FIT_SAMPLES,
  MIN_FIT_SESSIONS,
  type FitSample,
} from "../src/lib/calibration.ts";
import { METABOLISM_RATE } from "../src/lib/units.ts";

const DAY = 24 * HOUR_MS;
/** Three evenings two days apart, three drinks each (the second bigger, the third a little). */
const EVENING_STARTS = [T0, T0 + 2 * DAY, T0 + 4 * DAY];
const EVENINGS: DrinkSample[] = EVENING_STARTS.flatMap((start, e) =>
  DRINKS.map((d) => ({ alcoholMg: d.alcoholMg * [1, 1.5, 1.2][e]!, createdAt: d.createdAt - T0 + start })),
);
/** Readings while the estimate falls, an hour or more after the last drink: two or three an evening. */
const READING_TIMES = [
  T0 + 3 * HOUR_MS, T0 + 3.5 * HOUR_MS, T0 + 4 * HOUR_MS,
  T0 + 2 * DAY + 3 * HOUR_MS, T0 + 2 * DAY + 4 * HOUR_MS,
  T0 + 4 * DAY + 3 * HOUR_MS, T0 + 4 * DAY + 3.5 * HOUR_MS,
];
const TRUTH: PersonalParams = { doseFactor: 1.25, eliminationRate: 0.15 };
/** What a breathalyzer would show for someone whose body works by `truth`. */
const readingFor = (truth: PersonalParams, at: number) =>
  Math.round(estimateWith(BODY, drinksBefore(EVENINGS, at, 3 * DAY), at, truth).permilles * 1000) / 1000;
const sessionOf = (at: number) => EVENING_STARTS.findLast((s) => s <= at)!;
const samplesFor = (truth: PersonalParams, times = READING_TIMES): FitSample[] =>
  times.map((at) => ({ body: BODY, drinks: drinksBefore(EVENINGS, at, 3 * DAY), at, measured: readingFor(truth, at), session: sessionOf(at) }));

describe("the personal model", () => {
  test("no model, or the default parameters, is the default calculation exactly", () => {
    const at = T0 + 3 * HOUR_MS;
    expect(scaleDrinks(DRINKS, 1)).toBe(DRINKS);
    expect(estimateFor(BODY, DRINKS, at)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(estimateFor({ ...BODY, model: [] }, DRINKS, at)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(estimateFor({ ...BODY, model: [{ from: 0, params: null }] }, DRINKS, at)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(estimateWith(BODY, DRINKS, at, DEFAULT_PARAMS)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(calculateEbac(BODY, DRINKS, at, METABOLISM_RATE)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(PERSONAL_MODEL).toEqual({ id: "blakkisvuohi-personal", version: "1", name: "Oma kalibroitu malli" });
  });

  test("the parameters multiply the drinks' alcohol and set the burning", () => {
    const at = T0 + 3 * HOUR_MS;
    const scaled = DRINKS.map((d) => ({ ...d, alcoholMg: d.alcoholMg * 1.25 }));
    expect(estimateWith(BODY, DRINKS, at, TRUTH)).toEqual(calculateEbac(BODY, scaled, at, 0.15));
    const slow = estimateWith(BODY, DRINKS, at, { doseFactor: 1, eliminationRate: 0.12 });
    expect(slow.permilles).toBeGreaterThan(calculateEbac(BODY, DRINKS, at).permilles);
    expect(slow.burnHours).toBeGreaterThan(calculateEbac(BODY, DRINKS, at).burnHours);
  });

  test("a change applies from its moment on: earlier estimates use what was in force then", () => {
    const switchAt = T0 + 3 * HOUR_MS;
    const model = [
      { from: switchAt, params: TRUTH },
      { from: switchAt + HOUR_MS, params: null },
    ];
    expect(paramsAt(model, switchAt - 1)).toBeNull();
    expect(paramsAt(model, switchAt)).toEqual(TRUTH);
    expect(paramsAt(model, switchAt + HOUR_MS)).toBeNull();
    const body = { ...BODY, model };
    for (const at of [T0 + HOUR_MS, switchAt - 1]) expect(estimateFor(body, DRINKS, at)).toEqual(calculateEbac(BODY, DRINKS, at));
    expect(estimateFor(body, DRINKS, switchAt + 30 * MINUTE_MS)).toEqual(estimateWith(BODY, DRINKS, switchAt + 30 * MINUTE_MS, TRUTH));
    expect(estimateFor(body, DRINKS, switchAt + 2 * HOUR_MS)).toEqual(calculateEbac(BODY, DRINKS, switchAt + 2 * HOUR_MS));
  });

  test("the fit's fast estimate is calculateEbac's", () => {
    for (const s of samplesFor(DEFAULT_PARAMS)) {
      for (const p of [DEFAULT_PARAMS, TRUTH, { doseFactor: 0.8, eliminationRate: 0.2 }, { doseFactor: 1.9, eliminationRate: 0.1 }]) {
        expect(fittedEstimate(s, p)).toBeCloseTo(estimateWith(BODY, drinksBefore(s.drinks, s.at, 3 * DAY), s.at, p).permilles, 12);
      }
    }
  });

  test("fitting finds the person's numbers from enough readings, shrunk towards the default from few", () => {
    const fit = fitPersonalModel(samplesFor(TRUTH));
    expect(fit.params.doseFactor).toBeGreaterThan(1.15);
    expect(fit.params.eliminationRate).toBeLessThan(METABOLISM_RATE);
    expect(fit.bound).toBeNull();
    // Tested on evenings it wasn't fitted to, it beats the default.
    expect(fit.better).toBe(true);
    expect(fit.cv!.calibrated).toBeLessThan(fit.cv!.default / 2);
    expect(fit.cv!.sessions).toBe(3);

    // The same evenings, many times over, say the same more surely: closer to the truth.
    const many = fitPersonalModel(
      EVENING_STARTS.flatMap((start, e) =>
        Array.from({ length: 12 }, (_, k) => {
          const at = start + 2.5 * HOUR_MS + k * 10 * MINUTE_MS;
          return { body: BODY, drinks: drinksBefore(EVENINGS, at, 3 * DAY), at, measured: readingFor(TRUTH, at), session: start + e };
        }),
      ).filter((s) => estimateWith(BODY, s.drinks, s.at, DEFAULT_PARAMS).permilles >= 0.1),
    );
    const few = fitPersonalModel(samplesFor(TRUTH, [READING_TIMES[0]!, READING_TIMES[3]!]));
    expect(Math.abs(few.params.doseFactor - 1)).toBeLessThan(Math.abs(fit.params.doseFactor - 1) + 1e-9);
    expect(Math.abs(many.params.doseFactor - TRUTH.doseFactor)).toBeLessThan(0.1);
  });

  test("an evening's readings count together as one", () => {
    const samples = samplesFor(TRUTH);
    const threeAt = (k: number) => Array.from({ length: k }, () => samples[0]!);
    const a = fitPersonalModel([...threeAt(3), ...samples.slice(3)]);
    const b = fitPersonalModel([...threeAt(12), ...samples.slice(3)]);
    expect(b.params).toEqual(a.params);
  });

  test("one odd reading pulls only so much", () => {
    const clean = fitPersonalModel(samplesFor(TRUTH));
    const samples = samplesFor(TRUTH);
    samples[1] = { ...samples[1]!, measured: samples[1]!.measured + 1.5 }; // alcohol in the mouth
    const odd = fitPersonalModel(samples);
    expect(Math.abs(odd.params.doseFactor - clean.params.doseFactor)).toBeLessThan(0.1);
  });

  test("held to its ranges, tighter on the side that lowers estimates", () => {
    const high = fitPersonalModel(samplesFor(TRUTH).map((s) => ({ ...s, measured: 4.5 })));
    expect(high.params.doseFactor).toBe(DOSE_RANGE.max);
    expect(high.bound).toBe("high_dose");
    const zero = fitPersonalModel(samplesFor(TRUTH).map((s) => ({ ...s, measured: 0 })));
    expect(zero.params.doseFactor).toBeGreaterThanOrEqual(DOSE_RANGE.min);
    expect(zero.params.eliminationRate).toBeLessThanOrEqual(BURN_RANGE.max);
    expect(zero.bound).toBe("low_dose");
    expect(DOSE_RANGE.min).toBe(0.75);
    expect(BURN_RANGE.max).toBe(0.2);
  });

  test("which limit a fit is at: the dose factor first, then the burn rate", () => {
    const mid = { doseFactor: 1, eliminationRate: METABOLISM_RATE };
    expect(boundOf(mid)).toBeNull();
    expect(boundOf({ ...mid, doseFactor: DOSE_RANGE.min })).toBe("low_dose");
    expect(boundOf({ ...mid, doseFactor: DOSE_RANGE.max })).toBe("high_dose");
    expect(boundOf({ ...mid, eliminationRate: BURN_RANGE.min })).toBe("burn");
    expect(boundOf({ ...mid, eliminationRate: BURN_RANGE.max })).toBe("burn");
    expect(boundOf({ doseFactor: DOSE_RANGE.min, eliminationRate: BURN_RANGE.max })).toBe("low_dose");
  });

  test("not offered when the default already does as well", () => {
    const fit = fitPersonalModel(samplesFor(DEFAULT_PARAMS));
    expect(fit.better).toBe(false);
    expect(fit.params.doseFactor).toBeCloseTo(1, 1);
  });

  test("only readings with a falling estimate of at least 0.1 ‰, 20 minutes or more after a drink, are fitted", () => {
    const fittable = (at: number, drinks = DRINKS) => isFittable(compare(BLAKKISVUOHI_V1, BODY, drinks, at, 0.3), drinks, at);
    expect(fittable(T0 + 3 * HOUR_MS)).toBe(true);
    expect(fittable(T0 + 2 * HOUR_MS + 10 * MINUTE_MS)).toBe(false); // rising
    expect(fittable(T0 + 4.5 * HOUR_MS)).toBe(false); // under 0.1 ‰
    expect(fittable(T0)).toBe(false); // nothing to compare
    const sip = [...DRINKS, { alcoholMg: 500, createdAt: T0 + 3 * HOUR_MS - 10 * MINUTE_MS }];
    expect(fittable(T0 + 3 * HOUR_MS, sip)).toBe(false); // a sip 10 minutes before
  });
});

describe("the personal model, in the service", () => {
  const NOW = T0 + 5 * DAY;
  function modelWorld() {
    const w = setup(NOW);
    const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    const bob = w.services.accounts.register(tg(2), { name: "bob", weight: 80, height: 180, gender: "mies" }).profile;
    for (const id of [alice.id, bob.id]) for (const d of EVENINGS) w.services.drinks.add(id, d.alcoholMg, "Olut", { at: d.createdAt });
    const read = (accountId: string, times = READING_TIMES, truth = TRUTH) => {
      for (const at of times) {
        w.services.calibration.add(accountId, BODY, { measuredAt: at, value: readingFor(truth, at), unit: "permille", deviceMaker: null, deviceModel: null, notes: null });
      }
    };
    const history = (id: string) => modelHistory(w.services.deps, id).map((m) => ({ from_at: m.from, dose_factor: m.params?.doseFactor ?? null, elimination_rate: m.params?.eliminationRate ?? null, model_version: m.version }));
    return { ...w, alice, bob, read, history, profile: (id: string) => w.services.accounts.get(id)! };
  }

  test("one evening isn't enough to be ready, but the model can be tried", () => {
    const { services, alice, read, profile, history } = modelWorld();
    read(alice.id, READING_TIMES.slice(0, 1));
    expect(services.calibration.model(alice.id)).toMatchObject({ status: "need_more", canTry: false, fitted: null, samples: 1 });
    expect(services.calibration.setModel(alice.id, "calibrated", true)).toBe("not_ready"); // nothing to try yet

    read(alice.id, READING_TIMES.slice(1, 3)); // the rest of the first evening
    const m = services.calibration.model(alice.id);
    expect(m).toMatchObject({ status: "need_more", canTry: true, choice: "default", trial: false, inUse: null, cv: null, samples: 3, sessions: 1, minSamples: MIN_FIT_SAMPLES, minSessions: MIN_FIT_SESSIONS });
    expect(services.calibration.setModel(alice.id, "calibrated")).toBe("not_ready");
    expect(profile(alice.id)).toMatchObject({ bacModel: "default", model: [] });
    expect(history(alice.id)).toEqual([]);

    // Anyway: in force now, a trial.
    expect(services.calibration.setModel(alice.id, "calibrated", true)).toBe("ok");
    const trial = services.calibration.model(alice.id);
    expect(trial).toMatchObject({ choice: "calibrated", trial: true, status: "need_more", inUse: { ...m.fitted!, since: NOW } });
    // Few readings: near the default (the prior), but moved the way the readings point.
    expect(trial.fitted!.doseFactor).toBeGreaterThan(1);
    expect(trial.fitted!.doseFactor).toBeLessThan(TRUTH.doseFactor);

    // Choosing it again without "anyway" ends the trial (not ready, so the default from now on).
    expect(services.calibration.setModel(alice.id, "calibrated")).toBe("not_ready");
    expect(services.calibration.setModel(alice.id, "default")).toBe("ok");
    expect(profile(alice.id).model.at(-1)).toEqual({ from: NOW, params: null });
  });

  test("two evenings are enough to be ready", () => {
    const { services, alice, read } = modelWorld();
    read(alice.id, READING_TIMES.slice(0, 5));
    expect(services.calibration.model(alice.id)).toMatchObject({ status: "ready", sessions: 2, samples: 5 });
  });

  test("not offered to someone the default already fits", () => {
    const { services, alice, read } = modelWorld();
    read(alice.id, READING_TIMES, DEFAULT_PARAMS);
    expect(services.calibration.model(alice.id).status).toBe("no_better");
    expect(services.calibration.setModel(alice.id, "calibrated")).toBe("not_ready");
  });

  test("chosen: estimates from then on use it, earlier ones stay; back to the default from then on", () => {
    const { services, alice, bob, read, profile, clock, history } = modelWorld();
    read(alice.id);
    const ready = services.calibration.model(alice.id);
    expect(ready).toMatchObject({ status: "ready", inUse: null, sessions: 3, base: { id: "blakkisvuohi", version: "1" } });
    expect(ready.cv!.calibrated).toBeLessThan(ready.cv!.default);

    const changes: unknown[] = [];
    services.bus.subscribe((c) => changes.push(c));
    expect(services.calibration.setModel(alice.id, "calibrated")).toBe("ok");
    expect(changes).toContainEqual({ accountId: alice.id }); // live views redraw
    const p = profile(alice.id);
    expect(p.bacModel).toBe("calibrated");
    expect(p.model).toEqual([{ from: NOW, params: ready.fitted }]);
    expect(services.calibration.model(alice.id).inUse).toEqual({ ...ready.fitted!, since: NOW });
    expect(history(alice.id)).toEqual([{ from_at: NOW, dose_factor: ready.fitted!.doseFactor, elimination_rate: ready.fitted!.eliminationRate, model_version: "1" }]);

    // The evenings before: as they were.
    const during = T0 + 4 * DAY + 3 * HOUR_MS;
    const drinksThen = services.drinks.since(alice.id, during - 3 * DAY).filter((d) => d.createdAt < during);
    expect(estimateFor(p, drinksThen, during)).toEqual(calculateEbac(BODY, drinksThen, during));

    // An evening after: with the own model, higher than the default (as the readings were).
    clock.now = NOW + HOUR_MS;
    services.drinks.add(alice.id, 15000, "Olut", { at: clock.now - 50 * MINUTE_MS });
    services.drinks.add(bob.id, 15000, "Olut", { at: clock.now - 50 * MINUTE_MS });
    const recent = services.drinks.since(alice.id, clock.now - 3 * DAY);
    const own = services.drinks.ebacFor(profile(alice.id)).permilles;
    expect(own).toBe(estimateWith(BODY, recent, clock.now, ready.fitted).permilles);
    expect(own).toBeGreaterThan(calculateEbac(BODY, recent, clock.now).permilles);
    // Bob, with the same drinks, keeps the default.
    expect(services.drinks.ebacFor(profile(bob.id))).toEqual(calculateEbac(BODY, services.drinks.since(bob.id, clock.now - 3 * DAY), clock.now));
    // Groups show it too.
    services.groups.join(alice.id, -100, "G");
    services.groups.join(bob.id, -100, "G");
    expect(services.groups.memberStatuses(-100).find((s) => s.userId === alice.id)!.permilles).toBe(own);

    // Back to the default: from now on only.
    clock.now += HOUR_MS;
    expect(services.calibration.setModel(alice.id, "default")).toBe("ok");
    const back = profile(alice.id);
    expect(back.bacModel).toBe("default");
    expect(back.model).toEqual([{ from: NOW, params: ready.fitted }, { from: clock.now, params: null }]);
    expect(services.drinks.ebacFor(back)).toEqual(calculateEbac(BODY, services.drinks.since(alice.id, clock.now - 3 * DAY), clock.now));
    const earlier = NOW + HOUR_MS;
    expect(estimateFor(back, recent, earlier).permilles).toBe(own);
  });

  test("refitted after changes, from then on; nothing new when nothing changed", () => {
    const { services, alice, read, profile, clock, history } = modelWorld();
    read(alice.id);
    services.calibration.setModel(alice.id, "calibrated");
    const first = profile(alice.id).model[0]!.params!;

    // A drink after the readings changes no fit: no new segment.
    clock.now += HOUR_MS;
    services.drinks.add(alice.id, 12000, "Olut", { at: clock.now - 10 * MINUTE_MS });
    expect(history(alice.id)).toHaveLength(1);

    // A forgotten drink before the readings: refitted, from now on.
    clock.now += HOUR_MS;
    services.drinks.add(alice.id, 5000, "Unohtunut", { at: T0 + 30 * MINUTE_MS });
    const model = profile(alice.id).model;
    expect(model).toHaveLength(2);
    expect(model[0]!.params).toEqual(first);
    expect(model[1]!.from).toBe(clock.now);
    expect(model[1]!.params).not.toBeNull();
    expect(model[1]!.params).not.toEqual(first);

    // Too few readings left: the default model from now on; the choice stays.
    clock.now += HOUR_MS;
    for (const o of services.calibration.list(alice.id).filter((o) => o.measuredAt > T0 + DAY)) services.calibration.delete(alice.id, o.id);
    expect(profile(alice.id).model.at(-1)).toEqual({ from: clock.now, params: null });
    expect(services.calibration.model(alice.id)).toMatchObject({ choice: "calibrated", trial: false, status: "need_more", inUse: null });
    // …and back by itself with enough readings again.
    clock.now += HOUR_MS;
    read(alice.id, READING_TIMES.slice(3));
    expect(profile(alice.id).model.at(-1)!.params).not.toBeNull();
  });

  test("refitted after a drinks import too", async () => {
    const { services, alice, read, profile, clock } = modelWorld();
    read(alice.id);
    services.calibration.setModel(alice.id, "calibrated");
    const before = profile(alice.id).model[0]!.params;
    clock.now += HOUR_MS;
    const csv = toCsv(["id", "userid", "alcohol", "description", "created"], [
      { id: 1, userid: legacyHash(1), alcohol: 5000, description: "Unohtunut", created: new Date(T0 + 30 * MINUTE_MS) },
    ]);
    expect(await services.importer.import(csv, 1, "alice")).toMatchObject({ ok: true, kind: "drinks", inserted: 1 });
    const model = profile(alice.id).model;
    expect(model).toHaveLength(2);
    expect(model[1]).toMatchObject({ from: clock.now });
    expect(model[1]!.params).not.toEqual(before);
  });

  test("in the export, and gone with the account", () => {
    const { services, alice, read, db } = modelWorld();
    read(alice.id);
    services.calibration.setModel(alice.id, "calibrated");
    const account = (services.accounts.exportGdpr(alice.id)!["account.json"] as any).account;
    expect(account.estimateModel).toBe("calibrated");
    expect(account.estimateModelHistory).toEqual([
      { from: new Date(NOW).toISOString(), doseFactor: expect.any(Number), eliminationRatePermillePerHour: expect.any(Number), modelVersion: "1" },
    ]);
    services.accounts.delete(alice.id);
    expect(db.query("SELECT count(*) AS n FROM bac_model_history").get()).toEqual({ n: 0 });
  });

  test("API: the model in the view, choosing it, and the front page's label", async () => {
    const w = setup(NOW);
    const alice = w.services.accounts.register(tg(1), { name: "alice", weight: 80, height: 180, gender: "mies" }).profile;
    for (const d of EVENINGS) w.services.drinks.add(alice.id, d.alcoholMg, "Olut", { at: d.createdAt });
    const app = serveTestApp({ services: w.services, botToken: "123:TEST", botUsername: "kili_bot", origin: ORIGIN });
    apps.push(app);
    const cookie = `__Host-kili=${w.services.webSessions.createSession(alice.id, null).sessionToken}`;
    const call = async (method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = { cookie };
      if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
      const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as any };
    };

    expect((await call("GET", "/api/calibration")).body.model).toMatchObject({ status: "need_more", choice: "default", samples: 0, inUse: null });
    expect((await call("PUT", "/api/calibration/model", { model: "calibrated" })).body).toEqual({ error: "calibration_not_ready" });
    expect((await call("PUT", "/api/calibration/model", { model: "own" })).status).toBe(400);
    expect((await call("PUT", "/api/calibration/model", { model: "calibrated", anyway: "yes" })).status).toBe(400);
    expect((await call("PUT", "/api/calibration/model", { model: "calibrated", anyway: true })).body).toEqual({ error: "calibration_not_ready" });
    expect((await call("GET", "/api/dashboard")).body.calibration).toBeUndefined();

    for (const at of READING_TIMES.slice(0, 2)) await call("POST", "/api/calibration", { measuredAt: at, value: readingFor(TRUTH, at), unit: "permille" });
    const tried = await call("PUT", "/api/calibration/model", { model: "calibrated", anyway: true });
    expect(tried.body).toMatchObject({ choice: "calibrated", trial: true, status: "need_more", canTry: true, inUse: { since: NOW } });
    for (const at of READING_TIMES.slice(2)) await call("POST", "/api/calibration", { measuredAt: at, value: readingFor(TRUTH, at), unit: "permille" });
    const chosen = await call("PUT", "/api/calibration/model", { model: "calibrated" });
    expect(chosen.status).toBe(200);
    expect(chosen.body).toMatchObject({ choice: "calibrated", trial: false, status: "ready", inUse: { since: NOW }, model: { id: "blakkisvuohi-personal", version: "1" } });
    expect((await call("GET", "/api/dashboard")).body.calibration).toEqual({ ...chosen.body.fitted, since: NOW });

    expect((await call("PUT", "/api/calibration/model", { model: "default" })).body).toMatchObject({ choice: "default", inUse: null });
    expect((await call("GET", "/api/dashboard")).body.calibration).toBeUndefined();
  });
});
