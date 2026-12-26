// A group's last night, note and event on the website, and New Year on its screens.
import { afterEach, describe, expect, test } from "bun:test";
import type { GroupYearDrink } from "../src/lib/groupyear.ts";
import { eventRecap, validEvent } from "../src/lib/eventrecap.ts";
import { calendarFile } from "../src/lib/ics.ts";
import { isMorningAfter } from "../src/lib/recap.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { cleanNote } from "../src/services/groups.ts";
import { nextCount, screenCountdown, untilEvent } from "../web/src/lib/screen/countdown.ts";
import { minutesLeft, newYearAt, nextLook } from "../web/src/lib/screen/newyear.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const at = (iso: string) => Date.parse(iso);
const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

/** Four people in a web group: alice owns it, dave stays off screens. */
function world(start: string, events = true) {
  const w = setup(at(start), [], undefined, undefined, events);
  const [alice, bob, carol, dave, eve] = ["alice", "bob", "carol", "dave", "eve"].map(
    (name, i) => w.services.accounts.register(tg(i + 1), { name, weight: 75, height: 178, gender: "mies" }).profile,
  ) as unknown as [Person, Person, Person, Person, Person];
  const group = w.services.groups.createWeb(alice.id, "Bileet");
  if (group === "limit") throw new Error("limit");
  const { code } = w.services.groups.createInvite(group.id, alice.id);
  for (const p of [bob, carol, dave]) w.services.groups.redeemInvite(code, p.id);
  w.services.groups.setScreen(dave.id, group.id, "absent");
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN });
  apps.push(app);
  const call = async (method: string, path: string, as: Person | { screen: string }, body?: unknown) => {
    const headers: Record<string, string> = "screen" in as ? { authorization: `Bearer ${as.screen}` } : { cookie: `__Host-kili=${w.services.webSessions.createSession(as.id, null).sessionToken}` };
    if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  const drink = (p: Person, iso: string, name = "Lonkero") => w.services.drinks.add(p.id, 12_000, name, { at: at(iso) });
  return { ...w, app, alice, bob, carol, dave, eve, id: group.id, call, drink };
}
type Person = { id: string };

describe("last night", () => {
  test("the drinks are those at least two had, without counts, and none with fewer than three who drank", async () => {
    const w = world("2026-11-06T20:00:00+02:00");
    const path = `/api/groups/${w.id}/night`;
    for (const t of ["19:00", "19:20", "19:40", "20:00"]) w.drink(w.alice, `2026-11-06T${t}:00+02:00`, "Karhu");
    for (const t of ["19:05", "19:25", "19:45"]) w.drink(w.alice, `2026-11-06T${t}:00+02:00`, "Siideri");
    w.drink(w.bob, "2026-11-06T19:10:00+02:00", "Siideri");
    w.drink(w.bob, "2026-11-06T19:30:00+02:00");
    w.clock.now = at("2026-11-07T10:20:00+02:00");
    expect((await w.call("GET", path, w.alice)).body.night.top).toEqual([]);
    w.drink(w.carol, "2026-11-06T19:15:00+02:00");
    const { night } = (await w.call("GET", path, w.alice)).body;
    // Karhu was had the most, but only by alice; of equals the order is by name, not by how many were drunk.
    expect(night.top).toEqual([{ name: "Lonkero", people: 2 }, { name: "Siideri", people: 2 }]);
  });

  test("only on the morning after, and only for members", async () => {
    expect(["04:59", "05:00", "12:00", "17:59", "18:00", "23:00"].map((t) => isMorningAfter(at(`2026-11-07T${t}:00+02:00`)))).toEqual([false, true, true, true, false, false]);
    const w = world("2026-11-06T20:00:00+02:00");
    w.drink(w.alice, "2026-11-06T19:10:00+02:00");
    w.drink(w.bob, "2026-11-06T19:40:00+02:00");
    const path = `/api/groups/${w.id}/night`;
    expect((await w.call("GET", path, w.alice)).body).toEqual({ night: null });
    w.clock.now = at("2026-11-07T10:20:00+02:00");
    const { night } = (await w.call("GET", path, w.carol)).body;
    expect(night).toMatchObject({ drinks: 2, people: 2, top: [], busiestHour: { drinks: 2 } });
    expect(night.chart).toMatchObject({ history: true, from: at("2026-11-06T19:00:00+02:00"), to: at("2026-11-07T10:00:00+02:00") });
    expect(night.chart.lines).toHaveLength(2);
    expect((await w.call("GET", path, w.eve)).status).toBe(404);
    w.clock.now = at("2026-11-08T10:00:00+02:00");
    expect((await w.call("GET", path, w.alice)).body).toEqual({ night: null }); // nobody drank
  });
});

describe("the note", () => {
  test("is the owner's and admins' to write, encrypted, and on screens only when chosen", async () => {
    const w = world("2026-11-06T20:00:00+02:00");
    const path = `/api/groups/${w.id}/note`;
    expect((await w.call("PUT", path, w.bob, { text: "x", onScreen: true })).status).toBe(403);
    expect((await w.call("PUT", path, w.eve, { text: "x", onScreen: true })).status).toBe(404);
    expect((await w.call("PUT", path, w.alice, { text: "x".repeat(501), onScreen: false })).body.error).toBe("invalid_note");
    expect((await w.call("PUT", path, w.alice, { text: " Sauna klo 20 \n\n\n\n Kiliraitti 3 ", onScreen: false })).body.note).toEqual({ text: "Sauna klo 20\n\nKiliraitti 3", onScreen: false });
    expect((await w.call("GET", `/api/groups/${w.id}`, w.bob)).body.note.text).toContain("Kiliraitti");
    expect(JSON.stringify(w.db.query("SELECT * FROM groups").all())).not.toContain("Kiliraitti");

    const screen = w.services.screens.create({ groupId: w.id }, w.alice.id, HOUR_MS);
    if (screen === "limit") throw new Error("limit");
    expect((await w.call("GET", "/api/screen", { screen: screen.token })).body.note).toBeNull();
    await w.call("PUT", path, w.alice, { text: "Sauna", onScreen: true });
    expect((await w.call("GET", "/api/screen", { screen: screen.token })).body.note).toBe("Sauna");
    expect((await w.call("PUT", path, w.alice, { text: "  ", onScreen: true })).body.note).toBeNull();
    expect((await w.call("GET", "/api/screen", { screen: screen.token })).body.note).toBeNull();
  });

  test("keeps emoji whole and drops control characters", () => {
    expect(cleanNote("👨‍👩‍👧 a\u0007b\r\nc")).toBe("👨‍👩‍👧 a b\nc");
    expect(cleanNote("a\n".repeat(13))).toBeNull();
  });
});

describe("the event", () => {
  test("is nowhere while events are off, and one set earlier is kept", async () => {
    const w = world("2026-11-06T17:00:00+02:00", false);
    const times = { from: at("2026-11-06T18:00:00+02:00"), to: at("2026-11-07T02:00:00+02:00"), onInvites: true };
    w.services.deps.db.query("UPDATE groups SET event_from = ?, event_to = ?, event_on_invites = 1 WHERE id = ?").run(times.from, times.to, w.id);
    const path = `/api/groups/${w.id}`;
    expect((await w.call("GET", path, w.alice)).body).toMatchObject({ event: null, events: false });
    for (const [method, sub] of [["GET", "/event"], ["PUT", "/event"], ["DELETE", "/event"], ["GET", "/event/calendar"], ["POST", "/event/calendar"]] as const) {
      expect((await w.call(method, path + sub, w.alice, method === "PUT" ? times : undefined)).status).toBe(404);
    }
    const jam = w.services.groups.startJam(w.id, w.alice.id, HOUR_MS);
    if (jam === "limit") throw new Error("limit");
    expect((await w.call("POST", "/api/jam/preview", w.eve, { code: jam.code })).body.event).toBeNull();
    const screen = w.services.screens.create({ groupId: w.id }, w.alice.id);
    if (screen === "limit") throw new Error("limit");
    expect((await w.call("GET", "/api/screen", { screen: screen.token })).body).toMatchObject({ startsAt: null, closing: null });
    w.clock.now = times.to;
    expect((await w.call("GET", "/api/screen", { screen: screen.token })).body.closing).toBeNull();
    expect(w.services.deps.db.query("SELECT event_from, event_to FROM groups WHERE id = ?").get(w.id)).toEqual({ event_from: times.from, event_to: times.to });
  });

  const now = at("2026-11-06T20:00:00+02:00");
  test("lasts from an hour to a week and can't be moved over earlier evenings", () => {
    const ok = (from: number, to: number, was: { from: number; to: number } | null = null) => validEvent({ from: now + from, to: now + to }, now, was);
    expect(ok(0, HOUR_MS)).toBe(true);
    expect(ok(0, HOUR_MS - 1)).toBe(false);
    expect(ok(0, 7 * DAY_MS)).toBe(true);
    expect(ok(0, 7 * DAY_MS + 1)).toBe(false);
    expect(ok(-DAY_MS, HOUR_MS)).toBe(true);
    expect(ok(-2 * DAY_MS, HOUR_MS)).toBe(false);
    expect(ok(-2 * DAY_MS, HOUR_MS, { from: now - 2 * DAY_MS, to: now })).toBe(true); // a festival's end moves, its start stays
    expect(ok(-3 * DAY_MS, -2 * DAY_MS, { from: now - 3 * DAY_MS, to: now - 1.5 * DAY_MS })).toBe(false);
    expect(ok(400 * DAY_MS, 401 * DAY_MS)).toBe(false);
    expect(validEvent({ from: now + 0.5, to: now + HOUR_MS * 2 }, now, null)).toBe(false);
  });

  const d = (userId: string, minutes: number, description = "Lonkero"): GroupYearDrink => ({ userId, alcoholMg: 12_000, description, createdAt: now + minutes * MINUTE_MS, productId: null });
  test("tells of no single member", () => {
    const times = { from: now, to: now + 4 * HOUR_MS };
    expect(eventRecap([d("a", 1), d("b", 2)], times, "fi")).toBeNull();
    // the third hour has the most drinks, but all one person's
    const r = eventRecap([d("a", 1), d("b", 2), d("c", 70, "Salainen"), d("a", 121), d("a", 130), d("a", 140)], times, "fi")!;
    expect(r).toMatchObject({ people: 3, drinks: 6, barHours: 1, bars: [2, 1, 3, 0], busiestHour: { start: now, drinks: 2 }, top: [{ name: "Lonkero", people: 2 }], distinct: 2 });
    expect(r.standardDrinks).toBeCloseTo(6);
    expect(JSON.stringify(r)).not.toContain("Salainen");
  });
  test("a long one has wider bars, and one off the hour starts at the full hour", () => {
    const three = [d("a", 0), d("b", 0), d("c", 7 * 24 * 60 - 1)];
    const week = eventRecap(three, { from: now, to: now + 7 * DAY_MS }, "fi")!;
    expect([week.barHours, week.bars.length, week.bars.at(-1)]).toEqual([7, 24, 1]);
    const off = eventRecap([d("a", 30), d("b", 30), d("c", 89)], { from: now + 30 * MINUTE_MS, to: now + 90 * MINUTE_MS }, "fi")!;
    expect([off.start, off.bars]).toEqual([now, [2, 1]]);
  });

  test("set by the owner, a recap once over, on screens for two hours without who stays off them", async () => {
    const w = world("2026-11-06T18:00:00+02:00");
    const path = `/api/groups/${w.id}/event`;
    const event = { from: at("2026-11-06T18:00:00+02:00"), to: at("2026-11-07T02:00:00+02:00"), onInvites: false };
    expect((await w.call("PUT", path, w.bob, event)).status).toBe(403);
    expect((await w.call("PUT", path, w.alice, { ...event, to: event.from })).body.error).toBe("invalid_event");
    expect((await w.call("PUT", path, w.alice, event)).body.event).toEqual(event);
    const screen = w.services.screens.create({ groupId: w.id }, w.alice.id, 24 * HOUR_MS);
    if (screen === "limit") throw new Error("limit");
    const closing = async () => (await w.call("GET", "/api/screen", { screen: screen.token })).body.closing;

    w.clock.now = event.to - 1;
    for (const p of [w.alice, w.bob, w.carol, w.dave]) w.drink(p, "2026-11-06T21:00:00+02:00");
    w.drink(w.alice, "2026-11-06T17:00:00+02:00"); // before it
    expect((await w.call("GET", path, w.bob)).body).toMatchObject({ name: "Bileet", event, recap: null });
    expect(await closing()).toBeNull();

    w.clock.now = event.to;
    expect((await w.call("GET", path, w.bob)).body.recap).toMatchObject({ people: 4, drinks: 4 });
    expect((await w.call("GET", path, w.eve)).status).toBe(404);
    expect(await closing()).toMatchObject({ people: 3, drinks: 3 }); // not dave's
    w.clock.now = event.to + 2 * HOUR_MS;
    expect(await closing()).toBeNull();

    expect((await w.call("DELETE", path, w.bob)).status).toBe(403);
    expect((await w.call("DELETE", path, w.alice)).body.event).toBeNull();
  });

  test("counts down on screens for a day, and is on invites only when chosen", async () => {
    const w = world("2026-11-05T17:59:00+02:00");
    const path = `/api/groups/${w.id}/event`;
    const event = { from: at("2026-11-06T18:00:00+02:00"), to: at("2026-11-07T02:00:00+02:00") };
    expect((await w.call("PUT", path, w.alice, event)).body.event).toEqual({ ...event, onInvites: false });
    const screen = w.services.screens.create({ groupId: w.id }, w.alice.id, 48 * HOUR_MS);
    if (screen === "limit") throw new Error("limit");
    const startsAt = async () => (await w.call("GET", "/api/screen", { screen: screen.token })).body.startsAt;
    expect(await startsAt()).toBeNull();
    w.clock.now += MINUTE_MS;
    expect(await startsAt()).toBe(event.from);

    const { code } = (await w.call("POST", `/api/groups/${w.id}/jams`, w.alice, { hours: null })).body.jams[0];
    const invited = async () => (await w.call("POST", "/api/jam/preview", w.eve, { code })).body.event;
    expect(await invited()).toBeNull();
    await w.call("PUT", path, w.alice, { ...event, onInvites: true });
    expect(await invited()).toEqual(event);
    w.clock.now = event.from;
    expect(await startsAt()).toBeNull();
    expect(await invited()).toEqual(event);
    w.clock.now = event.to;
    expect(await invited()).toBeNull();
  });

  test("a calendar file for members, also through Telegram's downloader", async () => {
    const w = world("2026-11-05T18:00:00+02:00");
    const path = `/api/groups/${w.id}/event/calendar`;
    expect((await w.call("GET", path, w.bob)).status).toBe(404); // no event
    w.services.groups.setEvent(w.id, { from: at("2026-11-06T18:00:00+02:00"), to: at("2026-11-07T02:00:00+02:00"), onInvites: false });
    expect((await w.call("GET", path, w.eve)).status).toBe(404);
    const cookie = `__Host-kili=${w.services.webSessions.createSession(w.bob.id, null).sessionToken}`;
    const res = await w.app(new Request(`${ORIGIN}${path}`, { headers: { cookie } }));
    expect(res.headers.get("content-type")).toStartWith("text/calendar");
    const text = await res.text();
    expect(text).toContain("DTSTART:20261106T160000Z\r\nDTEND:20261107T000000Z\r\nSUMMARY:Bileet\r\n");
    const link = (await w.call("POST", path, w.bob)).body;
    expect(link.fileName).toBe("tapahtuma.ics");
    expect(await (await w.app(new Request(link.url))).text()).toBe(text);
  });
  test("a calendar file's lines are escaped and at most 75 bytes", () => {
    const file = calendarFile({ uid: "u", from: now, to: now + HOUR_MS, title: `Mökki; sauna, \\o/ ${"🍻ä".repeat(30)}`, url: "https://kili.test/groups/x" }, now);
    expect(file.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(file.replaceAll("\r\n ", "")).toContain(`SUMMARY:Mökki\\; sauna\\, \\\\o/ ${"🍻ä".repeat(30)}\r\n`);
  });

  test("how long until it", () => {
    const local = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();
    expect(untilEvent(local(7, 18), local(5, 20))).toEqual({ unit: "days", n: 2 });
    expect(untilEvent(local(6, 18), local(5, 10))).toEqual({ unit: "hours", n: 32 });
    expect(untilEvent(local(6, 18), local(6, 16, 31))).toEqual({ unit: "minutes", n: 89 });
    expect(untilEvent(now, now)).toBeNull();
    expect(screenCountdown(now, now - 200 * MINUTE_MS)).toEqual({ h: 3, m: 20 });
    expect(screenCountdown(now, now - 10 * MINUTE_MS)).toEqual({ seconds: 600 });
    expect(screenCountdown(now, now)).toBeNull();
    expect(nextCount(now, now - 10 * MINUTE_MS - 5)).toBe(5);
    expect(nextCount(now, now - 9300)).toBe(300);
  });

  test("only web groups have a note and an event", async () => {
    const w = world("2026-11-06T18:00:00+02:00");
    w.services.groups.join(w.alice.id, -100, "Chat");
    const chat = w.crypto.groupKey(-100);
    expect((await w.call("PUT", `/api/groups/${chat}/note`, w.alice, { text: "x", onScreen: false })).status).toBe(403);
    expect((await w.call("GET", `/api/groups/${chat}`, w.alice)).body).toMatchObject({ note: null, event: null });
  });
});

describe("New Year on the screens", () => {
  // The display's own time zone, whichever the tests run in.
  const midnight = new Date(2027, 0, 1).getTime();
  test("a countdown, the last ten seconds and a minute of greeting", () => {
    expect(newYearAt(midnight - 600_001)).toBeNull();
    expect(newYearAt(midnight - 600_000)).toEqual({ phase: "soon", left: 600 });
    expect(newYearAt(midnight - 10_001)).toEqual({ phase: "soon", left: 11 });
    expect(newYearAt(midnight - 10_000)).toEqual({ phase: "final", left: 10 });
    expect(newYearAt(midnight - 1)).toEqual({ phase: "final", left: 1 });
    expect(newYearAt(midnight)).toEqual({ phase: "new", year: 2027 });
    expect(newYearAt(midnight + 60_000)).toBeNull();
    expect(minutesLeft(605)).toBe("10:05");
  });
  test("looks again in time", () => {
    expect(nextLook(midnight - DAY_MS)).toBe(60_000);
    expect(nextLook(midnight - 600_000 - 5000)).toBe(5000);
    expect(nextLook(midnight - 9_300)).toBe(300);
  });
});
