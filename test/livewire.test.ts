// A group's live stream as only what changed (?chart=moves, and ?chart=changes of older pages): whatever happens in the group, what the
// page puts together is exactly what the JSON route answers.

import { afterEach, describe, expect, test } from "bun:test";
import type { GroupView, ScreenView } from "../shared/api.ts";
import { applyPatch, LiveReader, wireUnits, type WireChanges, type WireWhole } from "../shared/livewire.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { createViews, wholeView } from "../src/server/api/views.ts";
import { changesJson, type BoardView, type Sent } from "../src/server/livewire.ts";
import type { ScreenAccess } from "../src/services/screens.ts";
import { countQueries, serveTestApp, setup, tg } from "./helpers.ts";

const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world(people: number) {
  const w = setup(Date.UTC(2026, 11, 26, 18, 7, 31));
  const names = ["Åke", "Aino", "Öljy", "bob", "Bob", "Zed", "🍺", "Ärjä"];
  const join = (n: number) => {
    const p = w.services.accounts.register(tg(n), { name: names[n % names.length]!, weight: 55 + ((n * 7) % 50), height: 160 + (n % 35), gender: n % 2 ? "mies" : "nainen" }).profile;
    if (n > 1) w.services.groups.redeemInvite(invite, p.id);
    return p;
  };
  let invite = "";
  const owner = join(1);
  const group = w.services.groups.createWeb(owner.id, "Appro");
  if (group === "limit") throw new Error("limit");
  invite = w.services.groups.createInvite(group.id, owner.id).code;
  const members = [owner, ...Array.from({ length: people - 1 }, (_, i) => join(i + 2))];
  const views = createViews(w.services, () => w.clock.now, () => false);
  return { ...w, group, members, join, views, invite };
}

/**
 * The page's view is the route's: all of it the same, but the ‰ now shortened where that doesn't show
 * (and two people closer to each other than that by name).
 */
function expectSame(read: GroupView | ScreenView | null, route: GroupView | ScreenView) {
  const units = (x: number) => wireUnits(x) / 100_000;
  const { chart, members, ...rest } = JSON.parse(JSON.stringify(route)) as GroupView;
  const name = new Intl.Collator("fi").compare;
  const lines = chart.lines.map((l) => ({ ...l, current: units(l.current), peak: l.peak === l.current ? units(l.peak) : l.peak }));
  expect(read as unknown).toEqual({
    ...rest,
    chart: { ...chart, lines: lines.sort((a, b) => b.peak - a.peak || (a.id < b.id ? -1 : 1)) },
    members: members.map((m) => ({ ...m, permille: units(m.permille) })).sort((a, b) => b.permille - a.permille || name(a.name, b.name)),
  });
  const shown = (v: GroupView | ScreenView) => v.members.map((m) => m.permille.toFixed(2));
  expect(shown(read!)).toEqual(shown(route));
}

/** One viewer's connection: what the server keeps of it, and the page's reader. `moves`: it asked with ?chart=moves. */
function viewer<T extends GroupView | ScreenView>(render: () => BoardView | null, moves = false) {
  const reader = new LiveReader<T>();
  let sent: Sent | undefined;
  return {
    /** The next message as it went, after checking what the page made of it. */
    next() {
      const view = render()!;
      const message = changesJson(view, sent, moves);
      sent = message.sent;
      const read = reader.read(message.text);
      expectSame(read, wholeView(view));
      return { text: message.text, m: JSON.parse(message.text) as WireWhole | WireChanges, view: read! };
    },
    /** Reading nothing of this one: the connection was behind. */
    skip: () => void render(),
  };
}

describe("a group's stream as changes", () => {
  test("a drink sends its line, the clock only the numbers, and nothing new only the time", () => {
    const w = world(40);
    for (const [i, p] of w.members.entries()) if (i % 4) w.services.drinks.add(p.id, 12_000 + i * 100, "Olut", { at: w.clock.now - (i % 7) * 25 * MINUTE_MS });
    const page = viewer<GroupView>(() => w.views.groupBoardView(w.members[0]!.id, w.group.id));
    const first = page.next();
    expect(first.m.live).toBe("whole");
    expect(first.view.members.filter((r) => r.isMe)).toHaveLength(1);
    expect(first.view.members.find((r) => r.isMe)!.role).toBe("owner");

    w.clock.now += 15_000;
    const clock = page.next();
    expect(Object.keys(clock.m).sort()).toEqual(["live", "now", "p", "t"]);
    expect(clock.text.length * 10).toBeLessThan(first.text.length);

    w.clock.now += 5000;
    w.services.drinks.add(w.members[5]!.id, 30_000, "Lonkero");
    const drink = page.next().m as WireChanges;
    expect(drink.lines!.put).toHaveLength(1);
    expect(drink.rows!.put).toHaveLength(1);
    expect(drink.rest).toBeUndefined();

    w.clock.now += 2000;
    w.services.drinks.add(w.members[0]!.id, 12_000, "Olut"); // the first of someone who had drunk nothing: colours may move
    expect((page.next().m as WireChanges).lines!.put).toHaveLength(1);

    w.clock.now += 1000; // still the same board
    expect(page.next().m.live).toBe("changes");
    w.clock.now += HOUR_MS; // the chart's window moves: every line is new
    expect(page.next().m.live).toBe("whole");
  });

  test("when the hour changes, a page gets the ends of the lines and not the lines again", () => {
    const w = world(40);
    for (const [i, p] of w.members.entries()) {
      for (let k = 0; k < 6; k += 1) w.services.drinks.add(p.id, 12_000 + i * 50, "Olut", { at: w.clock.now - (120 + k * 40 + i) * MINUTE_MS }); // past their peaks
      // Some have drunk so much that they are above zero past the chart's end.
      if (i % 10 === 0) for (let k = 0; k < 8; k += 1) w.services.drinks.add(p.id, 30_000, "Lonkero", { at: w.clock.now - (180 + k) * MINUTE_MS });
    }
    const page = viewer<GroupView>(() => w.views.groupBoardView(w.members[1]!.id, w.group.id), true);
    const older = viewer<GroupView>(() => w.views.groupBoardView(w.members[1]!.id, w.group.id));
    const first = page.next();
    older.next();
    // To the full hour itself, then just past it (the window's end moves after its start), over three hours.
    for (let step = 0; step < 6; step += 1) {
      if (step % 2 === 0) {
        w.clock.now += HOUR_MS - (w.clock.now % HOUR_MS) - 3000;
        page.next();
        older.next();
      }
      w.clock.now += 3000;
      const { m, text } = page.next();
      const { window, lines } = m as WireChanges;
      expect(window).toBeDefined();
      expect(lines).toBeUndefined();
      expect(window!.ends.length).toBeLessThan(10);
      expect(text.length * 8).toBeLessThan(first.text.length);
      expect(older.next().m.live).toBe("whole");
    }
    w.clock.now += 3 * DAY_MS; // the windows have nothing in common
    expect(page.next().text).not.toContain('"window"');
  });

  test("a group where nobody drinks sends next to nothing", () => {
    const w = world(30);
    const page = viewer<GroupView>(() => w.views.groupBoardView(w.members[0]!.id, w.group.id));
    page.next();
    w.clock.now += 15_000;
    expect(page.next().text.length).toBeLessThan(100);
  });

  test("whatever happens in the group, the page and the screen have what the JSON has", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const w = world(14);
    const { groups, drinks, accounts, screens } = w.services;
    const link = screens.create({ groupId: w.group.id }, w.members[0]!.id);
    if (link === "limit") throw new Error("limit");
    const access: ScreenAccess = screens.authenticate(link.token)!;
    const pages = [0, 1, 2].map((i) => viewer<GroupView>(() => w.views.groupBoardView(w.members[i]!.id, w.group.id), i > 0));
    const tv = viewer<ScreenView>(() => w.views.screenBoardView(access) as BoardView, true);
    // The first three watch, so they stay.
    const someone = () => w.members[3 + random(w.members.length - 3)]!;
    let id = 100;
    const events: (() => void)[] = [
      () => drinks.add(w.members[random(w.members.length)]!.id, 5000 + random(20_000), "Olut"),
      () => drinks.add(someone().id, 12_000, "Viini", { at: w.clock.now - random(30) * HOUR_MS }),
      () => drinks.undoLast(someone().id),
      () => accounts.updateWeight(someone().id, 50 + random(60)),
      () => accounts.updateChartName(someone().id, random(2) ? "username" : "full"),
      () => groups.setScreen(someone().id, w.group.id, (["name", "anonymous", "absent"] as const)[random(3)]!),
      () => groups.setRole(w.group.id, someone().id, (["admin", "inviter", "member"] as const)[random(3)]!),
      () => void w.members.push(w.join(++id)),
      () => groups.leaveGroup(w.members.splice(3 + random(w.members.length - 3), 1)[0]!.id, w.group.id),
      () => groups.rename(w.group.id, `Appro ${random(99)}`),
      () => groups.setNote(w.group.id, { text: `Lähtö ${random(24)}`, onScreen: random(2) === 0 }),
      () => {}, // only the clock
    ];
    const kinds = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      w.clock.now += [500, 2500, 15_000, 7 * MINUTE_MS, 50 * MINUTE_MS][random(5)]!;
      if (i % 90 === 0) w.clock.now += 15 * MINUTE_MS - (w.clock.now % (15 * MINUTE_MS)); // "now" on a quarter hour
      for (let k = random(3); k >= 0; k -= 1) events[random(events.length)]!();
      if (w.members.length < 8) w.members.push(w.join(++id));
      for (const p of [...pages, tv]) {
        if (random(4) === 0) p.skip();
        else {
          const { m } = p.next();
          const moved = m.live === "changes" && m.window !== undefined;
          if (p === pages[0]) expect(moved).toBe(false); // an older page couldn't read it
          kinds.add(moved ? "moved" : m.live);
        }
      }
    }
    expect([...kinds].sort()).toEqual(["changes", "moved", "whole"]);
  });

  test("what the viewers share is what each would be told alone, after every change, and one who left is told nothing", () => {
    let seed = 11;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const w = world(12);
    const { groups, screens, accounts, bus } = w.services;
    const gone: string[] = [];
    const any = () => w.members[random(w.members.length)]!;
    const jam = () => groups.jams(w.group.id)[0];
    // Jams are announced by their routes.
    const announced = (change: () => unknown) => () => (change(), bus.emit({ groupId: w.group.id }));
    let id = 100;
    const events: (() => unknown)[] = [
      () => groups.setRole(w.group.id, any().id, (["admin", "inviter", "member"] as const)[random(3)]!),
      () => groups.setScreen(any().id, w.group.id, (["name", "anonymous", "absent"] as const)[random(3)]!),
      () => groups.setNote(w.group.id, { text: `Lähtö ${random(24)}`, onScreen: true }),
      () => groups.setMemberLimit(w.group.id, random(2) ? 500 : null),
      () => accounts.updateChartName(any().id, random(2) ? "username" : "full"),
      announced(() => groups.startJam(w.group.id, any().id, HOUR_MS, "Jatkot")),
      announced(() => jam() && groups.endJam(w.group.id, jam()!.ref)),
      announced(() => screens.create({ groupId: w.group.id }, any().id)),
      () => w.members.push(w.join(++id)),
      () => {
        const [left] = w.members.splice(random(w.members.length), 1); // the owner too: someone else becomes it
        gone.push(left!.id);
        if (random(2)) groups.leaveGroup(left!.id, w.group.id);
        else accounts.delete(left!.id);
      },
    ];
    for (let i = 0; i < 200; i += 1) {
      w.clock.now += random(1500); // mostly within the time they are kept
      events[random(events.length)]!();
      if (w.members.length < 6) w.members.push(w.join(++id));
      for (const p of w.members) {
        const live = w.views.groupBoardView(p.id, w.group.id);
        expect(live && (wholeView(live) as GroupView)).toEqual(w.views.groupView(p, w.group.id));
      }
      for (const left of gone) expect(w.views.groupBoardView(left, w.group.id)).toBeNull();
    }
  });

  test("a kept board is dropped by all that changes it, and not by what happens elsewhere", () => {
    let seed = 5;
    const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const w = world(8);
    const { groups, drinks, accounts } = w.services;
    const second = groups.createWeb(w.members[0]!.id, "Jatkot");
    if (second === "limit") throw new Error("limit");
    const code = groups.createInvite(second.id, w.members[0]!.id).code;
    for (const p of w.members.slice(1, 5)) groups.redeemInvite(code, p.id);
    const ids = [w.group.id, second.id];
    // What a board says apart from the clock.
    const seen = (views: ReturnType<typeof createViews>, groupId: string) => {
      const boards = [views.groupBoardView(groups.members(groupId)[0]!.userId, groupId)!, views.screenBoardView({ groupId, expiresAt: 0 } as ScreenAccess) as BoardView];
      return boards.map(({ board: { chart, byName, roles } }) => ({
        rows: byName.map(({ permille: _, ...row }) => row),
        roles: [...roles].sort(),
        lines: chart.lines.map((l) => ({ id: l.id, name: l.name, slot: l.slot, points: l.points.filter(([t]) => t !== chart.now) })).sort((a, b) => (a.id < b.id ? -1 : 1)),
      }));
    };
    let id = 100;
    const inGroup = (g: string) => groups.members(g);
    const any = (g: string) => inGroup(g)[random(inGroup(g).length)]!.userId;
    for (let i = 0; i < 250; i += 1) {
      w.clock.now += random(700); // within the time a board is kept
      const g = ids[random(2)]!;
      const events: (() => unknown)[] = [
        () => drinks.add(any(g), 5000 + random(20_000), "Olut", { at: w.clock.now - random(300) * MINUTE_MS }),
        () => drinks.undoLast(any(g)),
        () => accounts.updateWeight(any(g), 50 + random(60)),
        () => accounts.updateChartName(any(g), random(2) ? "username" : "full"),
        () => groups.setRole(g, any(g), (["admin", "inviter", "member"] as const)[random(3)]!),
        () => groups.setScreen(any(g), g, (["name", "anonymous", "absent"] as const)[random(3)]!),
        () => inGroup(g).length > 3 && groups.leaveGroup(any(g), g),
        () => ids.every((x) => inGroup(x).length > 3) && accounts.delete(any(g)),
        () => {
          const p = w.join(++id); // joins the first group
          if (random(2)) groups.redeemInvite(code, p.id);
        },
      ];
      events[random(events.length)]!();
      const fresh = createViews(w.services, () => w.clock.now, () => false);
      for (const x of ids) expect(seen(w.views, x)).toEqual(seen(fresh, x));
    }

    // Someone in neither group.
    const other = accounts.register(tg(999), { name: "Muu", weight: 70, height: 170, gender: "mies" }).profile;
    const board = () => w.views.groupBoardView(groups.members(w.group.id)[0]!.userId, w.group.id)!.board;
    const kept = board();
    drinks.add(other.id, 12_000, "Olut");
    expect(board()).toBe(kept);
    drinks.add(any(w.group.id), 12_000, "Olut");
    expect(board()).not.toBe(kept);
  });

  test("a push reads the group once, however many watch it", () => {
    const queries = [5, 50].map((people) => {
      const w = world(people);
      const { during } = countQueries(w.db);
      const push = () => w.members.forEach((p) => w.views.groupBoardView(p.id, w.group.id));
      push();
      w.services.drinks.add(w.members[1]!.id, 12_000, "Olut");
      const n = during(push);
      expect(during(push)).toBe(0);
      return n;
    });
    expect(queries[1]).toBe(queries[0]!);
  });

  test("a screen's messages never tie its rows to the group page's", () => {
    const w = world(12);
    for (const p of w.members) w.services.drinks.add(p.id, 12_000, "Olut", { at: w.clock.now - HOUR_MS });
    w.services.groups.setScreen(w.members[4]!.id, w.group.id, "anonymous");
    const link = w.services.screens.create({ groupId: w.group.id }, w.members[0]!.id);
    if (link === "limit") throw new Error("limit");
    const access = w.services.screens.authenticate(link.token)!;
    const page = viewer<GroupView>(() => w.views.groupBoardView(w.members[0]!.id, w.group.id));
    const tv = viewer<ScreenView>(() => w.views.screenBoardView(access) as BoardView);
    const refs = page.next().view.members.map((m) => m.ref);
    const texts = [tv.next().text];
    w.clock.now += 5000;
    w.services.drinks.add(w.members[4]!.id, 12_000, "Olut");
    texts.push(tv.next().text);
    expect(texts[1]).toContain('"changes"');
    for (const text of texts) for (const ref of refs) expect(text).not.toContain(ref);
  });

  test("the server's stream: whole first on every connection, then changes, the same view as the route's", async () => {
    const w = world(20);
    for (const p of w.members) w.services.drinks.add(p.id, 12_000, "Olut", { at: w.clock.now - HOUR_MS });
    const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: "https://kili.test", live: { tickMs: 1_000_000, minGapMs: 10 } });
    apps.push(app);
    const cookie = `__Host-kili=${w.services.webSessions.createSession(w.members[1]!.id, null).sessionToken}`;
    const get = (path: string) => app(new Request(`https://kili.test/api/groups/${w.group.id}${path}`, { headers: { cookie } }));
    for (let connection = 0; connection < 3; connection += 1) {
      const body = (await get(`/events?chart=${connection ? "changes" : "moves"}`)).body!.pipeThrough(new TextDecoderStream() as never).getReader();
      let buffer = "";
      const next = async () => {
        for (;;) {
          const cut = buffer.indexOf("\n\n");
          if (cut < 0) buffer += (await body.read()).value;
          else {
            const block = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            if (block.startsWith("event: update")) return block.slice(block.indexOf("data: ") + 6);
          }
        }
      };
      const reader = new LiveReader<GroupView>();
      const whole = await next();
      expect(JSON.parse(whole).live).toBe("whole");
      expectSame(reader.read(whole), (await (await get("")).json()) as GroupView);
      w.clock.now += 3000;
      w.services.drinks.add(w.members[3]!.id, 14_000, "Olut");
      const changes = await next();
      expect(JSON.parse(changes).live).toBe("changes");
      expectSame(reader.read(changes), (await (await get("")).json()) as GroupView);
      w.clock.now += HOUR_MS;
      w.services.drinks.add(w.members[4]!.id, 14_000, "Olut");
      const later = await next();
      expect(JSON.parse(later).live).toBe(connection ? "whole" : "changes");
      expectSame(reader.read(later), (await (await get("")).json()) as GroupView);
      await body.cancel();
    }
  });
});

describe("the reader", () => {
  test("a ‰ is shortened only when it shows the same digits", () => {
    expect(wireUnits(0)).toBe(0);
    expect(wireUnits(0.7612345678)).toBe(76123);
    for (const x of [0.7649999, 0.7650001, 1.2349996, 0.0049999]) {
      const back = wireUnits(x) / 100_000;
      expect(back.toFixed(2)).toBe(x.toFixed(2));
      expect(Math.round(back * 1000)).toBe(Math.round(x * 1000));
    }
    expect(Number.isInteger(wireUnits(0.7649999))).toBe(false);
  });

  test("puts lists together from their changes", () => {
    const list = ["a", "b", "c", "d", "e"];
    expect(applyPatch(list, {})).toEqual(list);
    expect(applyPatch(list, { gone: [1, 3], put: [[0, "x"], [2, "y"], [5, "z"]] })).toEqual(["x", "a", "y", "c", "e", "z"]);
    expect(applyPatch([], { put: [[0, "a"], [1, "b"]] })).toEqual(["a", "b"]);
    expect(applyPatch(list, { gone: [0, 1, 2, 3, 4] })).toEqual([]);
  });

  test("knows when a message doesn't follow", () => {
    const w = world(5);
    for (const p of w.members) w.services.drinks.add(p.id, 12_000, "Olut", { at: w.clock.now - HOUR_MS });
    const render = () => w.views.groupBoardView(w.members[0]!.id, w.group.id)!;
    const first = changesJson(render());
    w.clock.now += DAY_MS / 24 / 60;
    w.services.groups.leaveGroup(w.members[4]!.id, w.group.id);
    const second = changesJson(render(), first.sent);
    expect(JSON.parse(second.text).live).toBe("changes");
    expect(new LiveReader<GroupView>().read(second.text)).toBeNull();
    const reader = new LiveReader<GroupView>();
    expect(reader.read(first.text)).not.toBeNull();
    expect(reader.read(JSON.stringify({ live: "changes", now: 1, t: 1, p: [1, 2] }))).toBeNull(); // two numbers for five rows
    expect(reader.read(second.text)).toBeNull(); // and not until a whole one
    expect(reader.read(first.text)).not.toBeNull();
  });
});
