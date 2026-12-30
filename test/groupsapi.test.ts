import { afterEach, describe, expect, test } from "bun:test";
import { assignColors } from "../src/lib/chart.ts";
import { readView } from "../shared/chartwire.ts";
import { findPreset } from "../src/lib/catalog.ts";
import { HOUR_MS, MINUTE_MS } from "../src/lib/units.ts";
import { ADMINS_FRESH_MS, GroupAdmins } from "../src/server/groupadmins.ts";
import { GroupJoin } from "../src/server/groupjoin.ts";
import type { GuildMember } from "../src/discord/api.ts";
import { GroupPhotos, GuildIcons } from "../src/server/photos.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world(extra: { groupPhotos?: GroupPhotos; guildIcons?: GuildIcons; adminsFetch?: typeof fetch; joinFetch?: typeof fetch; discordMember?: (guildId: string, userId: string) => Promise<GuildMember> } = {}) {
  const w = setup();
  const user = (id: number, name: string, full?: string) =>
    w.services.accounts.register(tg(id), { name, fullName: full, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = user(1, "alice", "Alice Aalto");
  const bob = user(2, "bob", "Bob Berg");
  const carol = user(3, "carol", "Carol Cederberg");
  const offline = (() => Promise.reject(new Error("no network in tests"))) as unknown as typeof fetch; // never the real Telegram
  const app = serveTestApp({
    services: w.services,
    botToken: "1:x",
    botUsername: "b",
    origin: ORIGIN,
    live: { tickMs: 1_000_000, minGapMs: 10 },
    groupPhotos: extra.groupPhotos,
    guildIcons: extra.guildIcons,
    groupAdmins: new GroupAdmins(w.services, { botToken: "1:x", fetch: extra.adminsFetch ?? offline }),
    groupJoin: new GroupJoin(w.services, { botToken: "1:x", fetch: extra.joinFetch ?? offline, discordMember: extra.discordMember }),
  });
  apps.push(app);
  const cookies = new Map<string, string>();
  const as = (p: { id: string }) => {
    if (!cookies.has(p.id)) cookies.set(p.id, `__Host-kili=${w.services.webSessions.createSession(p.id, null).sessionToken}`);
    return cookies.get(p.id)!;
  };
  const call = (method: string, path: string, opts: { as?: { id: string }; cookie?: string; body?: unknown } = {}) => {
    const headers: Record<string, string> = {};
    const cookie = opts.cookie ?? (opts.as ? as(opts.as) : undefined);
    if (cookie) headers.cookie = cookie;
    if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
    return app(new Request(`${ORIGIN}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), "1.1.1.1");
  };
  const json = async (res: Response) => (await res.json()) as any;
  // alice owns a web group that bob has joined through an invite
  async function party() {
    const g = await json(await call("POST", "/api/groups", { as: alice, body: { name: "Bileet" } }));
    const invite = await json(await call("POST", `/api/groups/${g.id}/invite`, { as: alice }));
    await call("POST", "/api/groups/join", { as: bob, body: { code: invite.code } });
    return { id: g.id as string, code: invite.code as string };
  }
  return { ...w, alice, bob, carol, app, call, json, party, as };
}

describe("chart pictures to share", () => {
  test("a group's chart is a PNG for its members only, and one's own needs a drink", async () => {
    const { call, alice, bob, carol, party } = world();
    const g = await party();
    expect((await call("GET", "/api/chart.png", { as: alice })).status).toBe(404); // nothing drunk yet
    await call("POST", "/api/drinks", { as: alice, body: { kind: "preset", id: "b33a" } });
    for (const res of [await call("GET", "/api/chart.png", { as: alice }), await call("GET", `/api/groups/${g.id}/chart.png`, { as: bob })]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect([...new Uint8Array(await res.arrayBuffer()).slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    }
    expect((await call("GET", `/api/groups/${g.id}/chart.png`, { as: carol })).status).toBe(404);
    expect((await call("GET", "/api/chart.png")).status).toBe(401);
  });
});

describe("groups API", () => {
  test("one's own order of the list: only one's own groups, only for oneself, exported", async () => {
    const { call, json, services, alice, bob } = world();
    const make = async (as: typeof alice, name: string) => (await json(await call("POST", "/api/groups", { as, body: { name } }))).id as string;
    const [a, b, c] = [await make(alice, "A"), await make(alice, "B"), await make(alice, "C")];
    const foreign = await make(bob, "Bobin");
    services.groups.join(bob.id, -5, "Yhteinen");
    services.groups.join(alice.id, -5, "Yhteinen");
    const places = async (as: typeof alice) => Object.fromEntries((await json(await call("GET", "/api/groups", { as }))).groups.map((g: { name: string; position: number | null }) => [g.name, g.position]));
    expect(await places(alice)).toEqual({ A: null, B: null, C: null, Yhteinen: null });

    const shared = services.groups.listFor(alice.id).find((g) => g.name === "Yhteinen")!.id;
    expect((await call("PUT", "/api/groups/order", { as: alice, body: { ids: [c, shared, foreign, a] } })).status).toBe(200);
    expect(await places(alice)).toEqual({ C: 0, Yhteinen: 1, A: 3, B: null });
    expect(await places(bob)).toEqual({ Bobin: null, Yhteinen: null });
    expect((services.accounts.exportGdpr(alice.id)!["groups.json"] as any).memberships.find((m: { groupId: string }) => m.groupId === c).ownOrder).toBe(0);

    expect((await call("PUT", "/api/groups/order", { as: alice, body: { ids: [b, a] } })).status).toBe(200);
    expect(await places(alice)).toEqual({ B: 0, A: 1, C: null, Yhteinen: null });
    for (const body of [{}, { ids: "a" }, { ids: [1] }]) expect((await call("PUT", "/api/groups/order", { as: alice, body })).status).toBe(400);
    expect((await call("PUT", "/api/groups/order", { body: { ids: [a] } })).status).toBe(401);
  });

  test("create, invite, join, list", async () => {
    const { call, json, alice, bob, carol } = world();
    const created = await call("POST", "/api/groups", { as: alice, body: { name: "  Mökki  2026 " } });
    expect(created.status).toBe(201);
    const g = await json(created);
    expect(g).toMatchObject({ name: "Mökki 2026", kind: "web", memberCount: 1, isOwner: true, screen: "name" });

    const invite = await json(await call("POST", `/api/groups/${g.id}/invite`, { as: alice }));
    expect(invite.code.length).toBeGreaterThan(16);

    expect(await json(await call("POST", "/api/groups/join", { as: bob, body: { code: invite.code } }))).toEqual({ id: g.id });
    expect((await call("POST", "/api/groups/join", { as: bob, body: { code: invite.code } })).status).toBe(409);
    expect((await call("POST", "/api/groups/join", { as: carol, body: { code: "nope" } })).status).toBe(404);

    const list = await json(await call("GET", "/api/groups", { as: bob }));
    expect(list.groups).toEqual([{ id: g.id, name: "Mökki 2026", kind: "web", memberCount: 2, isOwner: false, role: "member", screen: "name", photo: false, position: null }]);
    expect((await json(await call("GET", "/api/groups", { as: carol }))).groups).toEqual([]);
  });

  test("bad names and the group limit", async () => {
    const { call, alice } = world();
    for (const name of ["", "   ", "x".repeat(41), 5, null]) expect((await call("POST", "/api/groups", { as: alice, body: { name } })).status).toBe(422);
    for (let i = 0; i < 10; i += 1) await call("POST", "/api/groups", { as: alice, body: { name: `g${i}` } });
    expect((await call("POST", "/api/groups", { as: alice, body: { name: "eleventh" } })).status).toBe(409);
  });

  test("strangers can't tell a group exists", async () => {
    const { call, party, carol } = world();
    const { id } = await party();
    const probes: [string, string][] = [["GET", ""], ["PATCH", ""], ["DELETE", ""], ["POST", "/leave"], ["POST", "/invite"], ["POST", "/screens"], ["GET", "/events"], ["PATCH", "/me"]];
    for (const [method, sub] of probes) {
      const res = await call(method, `/api/groups/${id}${sub}`, { as: carol, body: { name: "x", screen: "absent" } });
      expect(res.status).toBe(404);
    }
    expect((await call("GET", `/api/groups/${"0".repeat(32)}`, { as: carol })).status).toBe(404);
  });

  test("only the owner manages the group", async () => {
    const { call, json, party, services, bob, alice } = world();
    const { id } = await party();
    expect((await call("PATCH", `/api/groups/${id}`, { as: bob, body: { name: "Mine" } })).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}`, { as: bob })).status).toBe(403);
    expect((await call("POST", `/api/groups/${id}/invite`, { as: bob })).status).toBe(403);

    const view = await json(await call("GET", `/api/groups/${id}`, { as: bob }));
    expect(services.deps.db.query("SELECT count(*) AS n FROM group_use_nights WHERE group_id = ?").get(id)).toEqual({ n: 1 });
    expect(view.inviteExpiresAt).toBeNull(); // members don't see invite details
    const aliceRef = view.members.find((m: any) => m.name === "Alice Aalto").ref;
    expect((await call("DELETE", `/api/groups/${id}/members/${aliceRef}`, { as: bob })).status).toBe(403);

    expect((await call("PATCH", `/api/groups/${id}`, { as: alice, body: { name: "Uusi nimi" } })).status).toBe(200);
    const ownerView = await json(await call("GET", `/api/groups/${id}`, { as: alice }));
    expect(ownerView.group.name).toBe("Uusi nimi");
    expect(ownerView.inviteExpiresAt).toBeGreaterThan(0);
  });

  test("roles: the owner appoints admins, admins make inviters and remove members, not the owner or each other", async () => {
    const { call, json, party, services, alice, bob, carol } = world();
    const { id, code } = await party();
    await call("POST", "/api/groups/join", { as: carol, body: { code } });
    const dave = services.accounts.register(tg(4), { name: "dave", weight: 75, height: 178, gender: "mies" }).profile;
    await call("POST", "/api/groups/join", { as: dave, body: { code } });
    const refs = Object.fromEntries((await json(await call("GET", `/api/groups/${id}`, { as: alice }))).members.map((m: any) => [m.name, m.ref]));
    const [aliceRef, bobRef, carolRef, daveRef] = [refs["Alice Aalto"], refs["Bob Berg"], refs["Carol Cederberg"], refs["dave"]];
    const setRole = (as: { id: string }, ref: string, role: unknown) => call("PATCH", `/api/groups/${id}/members/${ref}`, { as, body: { role } });

    // A member can't give roles or remove anyone.
    expect((await setRole(bob, carolRef, "inviter")).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}/members/${carolRef}`, { as: bob })).status).toBe(403);
    // The owner makes bob an admin; everyone sees it.
    for (const bad of ["owner", "boss", null]) expect((await setRole(alice, bobRef, bad)).status).toBe(400);
    const v = await json(await setRole(alice, bobRef, "admin"));
    expect(v.members.find((m: any) => m.ref === bobRef).role).toBe("admin");
    const seen = await json(await call("GET", `/api/groups/${id}`, { as: carol }));
    expect(seen.members.map((m: any) => [m.name, m.role]).sort()).toEqual([["Alice Aalto", "owner"], ["Bob Berg", "admin"], ["Carol Cederberg", "member"], ["dave", "member"]]);
    expect(seen.group).toMatchObject({ role: "member", isOwner: false });
    expect(seen.canInvite).toBe(false);

    // The admin renames, makes carol an inviter, but can't appoint admins or touch the owner.
    expect((await call("PATCH", `/api/groups/${id}`, { as: bob, body: { name: "Bobin bileet" } })).status).toBe(200);
    expect((await setRole(bob, carolRef, "inviter")).status).toBe(200);
    expect(services.groups.roleOf(id, carol.id)).toBe("inviter");
    expect((await setRole(bob, daveRef, "admin")).status).toBe(403);
    expect((await setRole(bob, aliceRef, "member")).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}/members/${aliceRef}`, { as: bob })).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}`, { as: bob })).status).toBe(403);
    // …nor demote or remove another admin.
    await setRole(alice, daveRef, "admin");
    expect((await setRole(bob, daveRef, "member")).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}/members/${daveRef}`, { as: bob })).status).toBe(403);
    // The admin removes an inviter; the owner removes an admin.
    expect((await call("DELETE", `/api/groups/${id}/members/${carolRef}`, { as: bob })).status).toBe(200);
    expect(services.groups.isMemberOf(carol.id, id)).toBe(false);
    expect((await call("DELETE", `/api/groups/${id}/members/${daveRef}`, { as: alice })).status).toBe(200);
    // The owner's own role can't be changed, and a role goes with the membership.
    expect((await setRole(alice, aliceRef, "member")).status).toBe(400);
    await call("POST", "/api/groups/join", { as: carol, body: { code } });
    expect(services.groups.roleOf(id, carol.id)).toBe("member");
  });

  test("the owner leaving: the earliest admin takes over, and rejoining doesn't make them the owner again", async () => {
    const { call, json, party, services, clock, alice, bob, carol } = world();
    const { id, code } = await party();
    clock.now += 1000;
    await call("POST", "/api/groups/join", { as: carol, body: { code } });
    services.groups.setRole(id, carol.id, "admin");
    await call("POST", `/api/groups/${id}/leave`, { as: alice });
    expect(services.groups.ownerOf(id)).toBe(carol.id); // the admin, though bob joined earlier
    expect((await json(await call("GET", `/api/groups/${id}`, { as: carol }))).group.role).toBe("owner");
    const jam = services.groups.startJam(id, carol.id, HOUR_MS);
    expect(jam !== "limit" && services.groups.joinJam(jam.code, alice.id).ok).toBe(true);
    expect(services.groups.roleOf(id, alice.id)).toBe("member");
    expect(services.groups.roleOf(id, bob.id)).toBe("member");
  });

  test("roles are for web groups only", async () => {
    const { call, json, services, alice, bob } = world();
    services.groups.join(alice.id, -100123, "Chat");
    services.groups.join(bob.id, -100123, "Chat");
    const id = services.deps.crypto.groupKey(-100123);
    expect(services.groups.setRole(id, bob.id, "admin")).toBe(false);
    const v = await json(await call("GET", `/api/groups/${id}`, { as: alice }));
    expect(v.group.role).toBe("member");
    expect(v.canInvite).toBe(false);
    const bobRef = v.members.find((m: any) => !m.isMe).ref;
    expect((await call("PATCH", `/api/groups/${id}/members/${bobRef}`, { as: alice, body: { role: "inviter" } })).status).toBe(403);
    expect((await call("DELETE", `/api/groups/${id}/members/${bobRef}`, { as: alice })).status).toBe(403);
  });

  test("the owner can remove others, not themself; anyone can leave; the last one out deletes", async () => {
    const { call, json, party, alice, bob } = world();
    const { id } = await party();
    const view = await json(await call("GET", `/api/groups/${id}`, { as: alice }));
    const me = view.members.find((m: any) => m.isMe).ref;
    const other = view.members.find((m: any) => !m.isMe).ref;
    expect((await call("DELETE", `/api/groups/${id}/members/${me}`, { as: alice })).status).toBe(400);
    expect((await call("DELETE", `/api/groups/${id}/members/${"f".repeat(16)}`, { as: alice })).status).toBe(404);
    expect((await call("DELETE", `/api/groups/${id}/members/${other}`, { as: alice })).status).toBe(200);
    expect((await call("GET", `/api/groups/${id}`, { as: bob })).status).toBe(404); // bob is out
    expect((await call("POST", `/api/groups/${id}/leave`, { as: alice })).status).toBe(200);
    expect((await call("GET", `/api/groups/${id}`, { as: alice })).status).toBe(404);
  });

  test("the group view lists everyone with their estimate, and names only what the account page shows", async () => {
    const { call, json, services, clock, party, alice, bob } = world();
    const { id } = await party();
    services.drinks.add(alice.id, findPreset("b50")!.mg, "x", { at: clock.now - 20 * MINUTE_MS });
    const v = await json(await call("GET", `/api/groups/${id}`, { as: bob }));
    expect(v.members.map((m: any) => m.name)).toEqual(["Alice Aalto", "Bob Berg"]); // highest first, sober Bob last
    expect(v.members[0].permille).toBeGreaterThan(0);
    expect(v.members[0].standardDrinks12h).toBeCloseTo(1.5, 0);
    expect(v.members[1]).toMatchObject({ permille: 0, isMe: true });
    expect(v.chart.lines.map((l: any) => l.name)).toEqual(["Alice Aalto"]);
    // no raw account ids anywhere
    for (const p of [alice, bob]) expect(JSON.stringify(v)).not.toContain(p.id);
  });

  test("a Telegram group can be viewed and left but not administered", async () => {
    const { call, json, services, alice, bob } = world();
    services.groups.join(alice.id, -100, "Perjantai");
    services.groups.join(bob.id, -100);
    const id = services.groups.listFor(alice.id)[0]!.id;
    expect(id).toHaveLength(64);
    const v = await json(await call("GET", `/api/groups/${id}`, { as: alice }));
    expect(v.group).toMatchObject({ name: "Perjantai", kind: "telegram", isOwner: false });
    expect((await call("PATCH", `/api/groups/${id}`, { as: alice, body: { name: "x" } })).status).toBe(403);
    expect((await call("POST", `/api/groups/${id}/invite`, { as: alice })).status).toBe(409);
    expect((await call("DELETE", `/api/groups/${id}`, { as: alice })).status).toBe(403);
    expect((await call("POST", `/api/groups/${id}/leave`, { as: alice })).status).toBe(200);
    expect(services.groups.isMember(alice.id, -100)).toBe(false);
  });

  test("hiding on screens", async () => {
    const { call, json, party, alice, bob } = world();
    const { id } = await party();
    await call("PATCH", `/api/groups/${id}/me`, { as: bob, body: { screen: "absent" } });
    const v = await json(await call("PATCH", `/api/groups/${id}/me`, { as: alice, body: { screen: "anonymous" } }));
    expect(v.group.screen).toBe("anonymous");
    // Members still see each other by name, absent or not; how others appear on screens is not told.
    expect(v.members.map((m: any) => m.name).sort()).toEqual(["Alice Aalto", "Bob Berg"]);
    for (const m of v.members) expect(Object.keys(m).sort()).toEqual(["isMe", "name", "permille", "ref", "role", "standardDrinks12h"]);
    const seen = await json(await call("GET", `/api/groups/${id}`, { as: bob }));
    expect(seen.group.screen).toBe("absent");
    expect(seen.members.map((m: any) => m.name).sort()).toEqual(["Alice Aalto", "Bob Berg"]);
    expect(JSON.stringify(seen)).not.toContain("anonymous");
    for (const bad of ["yes", true, "hidden", null]) {
      expect((await call("PATCH", `/api/groups/${id}/me`, { as: alice, body: { screen: bad } })).status).toBe(400);
    }
    expect((await call("PATCH", `/api/groups/${id}/me`, { as: alice, body: { hideOnScreen: true } })).status).toBe(400);
    await call("PATCH", `/api/groups/${id}/me`, { as: alice, body: { screen: "name" } });
    expect((await json(await call("GET", `/api/groups/${id}`, { as: alice }))).group.screen).toBe("name");
  });
});

describe("event screens", () => {
  /** Creates a screen link for the party group and opens it as an anonymous viewer. */
  async function screen(w: ReturnType<typeof world>, hours?: number) {
    const { id } = await w.party();
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: { hours } }));
    const open = await w.call("POST", "/api/screen/open", { body: { token: link.token } });
    const cookie = open.headers.get("set-cookie")?.split(";")[0] ?? "";
    return { id, link, open, cookie };
  }

  test("a link opens a screen without signing in", async () => {
    const w = world();
    const { link, open, cookie } = await screen(w);
    expect(open.status).toBe(200);
    const flags = open.headers.get("set-cookie")!;
    for (const f of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(flags).toContain(f);
    expect(flags).toMatch(/^__Host-kili-screen=/);

    const view = await w.json(await w.call("GET", "/api/screen", { cookie }));
    expect(view).toMatchObject({ title: "Bileet", kind: "group" });
    expect(view.expiresAt).toBe(link.expiresAt);
    expect(Object.keys(view).sort()).toEqual(["chart", "closing", "expiresAt", "groupId", "invite", "kind", "members", "note", "now", "photo", "ref", "remote", "startsAt", "title"]);
    expect(view.photo).toBe(false); // a web group has no Telegram photo
    expect(view.groupId).toBe(w.services.groups.listFor(w.alice.id)[0]!.id); // for the QR code to the group page
    expect((await w.call("GET", "/api/screen/photo", { cookie })).status).toBe(404);
  });

  test("its maker and a web group's admins control how the open screen looks", async () => {
    const w = world();
    const { id, link, cookie } = await screen(w);
    const shown = async () => (await w.json(await w.call("GET", "/api/screen", { cookie }))).remote;
    expect(await shown()).toEqual({});
    const { ref } = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).screens[0];
    const look = (body: object, as: { id: string } | undefined = w.alice, to = ref) => w.call("PATCH", `/api/groups/${id}/screens/${to}/look`, { as, body });

    const told: unknown[] = [];
    w.services.bus.subscribe((change) => told.push(change));
    const answer = await w.json(await look({ board: true, accent: "jekku" }));
    expect(told).toHaveLength(1); // only this screen is woken, not everyone's group page
    const first = await shown();
    expect(first).toEqual({ board: { value: true, at: expect.any(Number) }, accent: { value: "jekku", at: first.board.at } });
    expect(answer.screens[0].remote).toEqual(first);

    // The same again counts as a new press, and what isn't sent stays, even with the clock standing still.
    expect((await look({ board: true })).status).toBe(200);
    const second = await shown();
    expect(second.board.at).toBeGreaterThan(first.board.at);
    expect(second.accent).toEqual(first.accent);

    for (const bad of [{}, { board: "yes" }, { theme: "pink" }, { accent: "x\"]" }, { locale: "de" }]) expect((await look(bad)).status).toBe(400);
    expect((await look({ board: false }, w.bob)).status).toBe(403); // a plain member
    expect((await look({ board: false }, w.alice, "0".repeat(16))).status).toBe(404);
    // Holding the link is not enough.
    expect((await w.call("PATCH", `/api/groups/${id}/screens/${ref}/look`, { cookie, body: { board: false } })).status).toBe(401);
    expect(await shown()).toEqual(second);

    // A cast is controlled over Google Cast, not here.
    await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: { cast: true } });
    const cast = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).screens.find((s: { cast: boolean }) => s.cast);
    expect((await look({ board: true }, w.alice, cast.ref)).status).toBe(404);
    expect(link.token).toBeString();
  });

  test("a Telegram group's photo comes from the Bot API through the server, cached", async () => {
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
    const requests: { url: string; init?: RequestInit }[] = [];
    let hasPhoto = true;
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, init });
      if (url.includes("/getChat?")) return Response.json({ ok: true, result: hasPhoto ? { photo: { small_file_id: "SMALL" } } : {} });
      if (url.includes("/getFile?")) return Response.json({ ok: true, result: { file_path: "photos/file_1.jpg" } });
      return new Response(JPEG); // Telegram doesn't say the type: it is read from the bytes
    }) as typeof fetch;
    const w = world({ groupPhotos: new GroupPhotos({ botToken: "1:x", fetch: fakeFetch }) });
    w.services.groups.join(w.alice.id, -1001234567890, "Kerava");
    w.services.groups.rememberChat(-1001234567890); // the bot does this after a group command
    const id = w.services.groups.listFor(w.alice.id)[0]!.id;
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;

    expect(await w.json(await w.call("GET", "/api/screen", { cookie }))).toMatchObject({ photo: true });
    const res = await w.call("GET", "/api/screen/photo", { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect(requests.map((r) => r.url)).toEqual([
      "https://api.telegram.org/bot1:x/getChat?chat_id=-1001234567890",
      "https://api.telegram.org/bot1:x/getFile?file_id=SMALL",
      "https://api.telegram.org/file/bot1:x/photos/file_1.jpg",
    ]);
    for (const r of requests) {
      const sent = JSON.stringify(r.init);
      for (const leak of [cookie.split("=")[1]!, "1.1.1.1", ORIGIN]) expect(sent).not.toContain(leak);
    }
    expect((await w.call("GET", "/api/screen/photo", { cookie })).status).toBe(200);
    expect(requests).toHaveLength(3); // from memory
    expect((await w.call("GET", "/api/screen/photo")).status).toBe(401);

    // A group without a photo: 404, and the screen falls back to the bot's picture
    hasPhoto = false;
    w.services.groups.join(w.bob.id, -42, "Ei kuvaa");
    w.services.groups.rememberChat(-42);
    const other = w.services.groups.listFor(w.bob.id)[0]!.id;
    const link2 = await w.json(await w.call("POST", `/api/groups/${other}/screens`, { as: w.bob, body: {} }));
    const cookie2 = (await w.call("POST", "/api/screen/open", { body: { token: link2.token } })).headers.get("set-cookie")!.split(";")[0]!;
    expect((await w.call("GET", "/api/screen/photo", { cookie: cookie2 })).status).toBe(404);
  });

  test("a Discord server's icon comes through the server, on the group page and the screen", async () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const GUILD = "600000000000000006";
    const HASH = "a_0123456789abcdef0123456789abcdef";
    const requests: string[] = [];
    let asked = 0;
    const guildIcons = new GuildIcons({
      icon: async (id) => {
        asked += 1;
        return id === GUILD ? HASH : null;
      },
      fetch: (async (input: string | URL | Request) => {
        requests.push(String(input));
        return new Response(PNG);
      }) as typeof fetch,
    });
    const w = world({ guildIcons });
    w.services.groups.joinDiscord(w.alice.id, GUILD, "Bileet");
    const id = w.services.groups.listFor(w.alice.id)[0]!.id;
    expect((await w.json(await w.call("GET", "/api/groups", { as: w.alice }))).groups[0].photo).toBe(true);

    const res = await w.call("GET", `/api/groups/${id}/photo`, { as: w.alice });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    expect(requests).toEqual([`https://cdn.discordapp.com/icons/${GUILD}/${HASH}.png?size=128`]);
    expect((await w.call("GET", `/api/groups/${id}/photo`, { as: w.bob })).status).toBe(404); // not a member
    expect((await w.call("GET", `/api/groups/${id}/photo`)).status).toBe(401);

    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;
    expect(await w.json(await w.call("GET", "/api/screen", { cookie }))).toMatchObject({ photo: true });
    expect((await w.call("GET", "/api/screen/photo", { cookie })).status).toBe(200);
    expect(asked).toBe(1); // from memory

    // A server without an icon
    w.services.groups.joinDiscord(w.bob.id, "700000000000000007", "Ei kuvaa");
    const other = w.services.groups.listFor(w.bob.id)[0]!.id;
    expect((await w.call("GET", `/api/groups/${other}/photo`, { as: w.bob })).status).toBe(404);
  });

  test("the screen shows nothing without the link, with a wrong one, or after it expires or is revoked", async () => {
    const w = world();
    const { id, link, cookie } = await screen(w);
    expect((await w.call("GET", "/api/screen")).status).toBe(401);
    expect((await w.call("GET", "/api/screen", { cookie: "__Host-kili-screen=wrong" })).status).toBe(401);
    expect((await w.call("POST", "/api/screen/open", { body: { token: "wrong" } })).status).toBe(404);
    expect((await w.call("POST", "/api/screen/open", { body: {} })).status).toBe(400);

    const shown = (await w.call("GET", "/api/groups", { cookie })).status; // a screen cookie is not a session
    expect(shown).toBe(401);
    expect((await w.call("GET", "/api/screen", { as: w.alice })).status).toBe(401); // and a session is not a screen

    const refs = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).screens;
    expect(refs).toHaveLength(1);
    expect((await w.call("DELETE", `/api/groups/${id}/screens/${refs[0].ref}`, { as: w.alice })).status).toBe(200);
    expect((await w.call("GET", "/api/screen", { cookie })).status).toBe(401);
    expect((await w.call("POST", "/api/screen/open", { body: { token: link.token } })).status).toBe(404);

    const second = await screen(w);
    w.clock.now += 25 * HOUR_MS;
    expect((await w.call("GET", "/api/screen", { cookie: second.cookie })).status).toBe(401);
  });

  test("the TV ends the link its cast was made with, and no other", async () => {
    const w = world();
    const { id } = await w.party();
    const make = async (body: object) => (await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body }))).token as string;
    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
    const [cast, shared, odd] = [await make({ cast: true }), await make({}), await make({ cast: "yes" })];
    const end = (token: string, headers: Record<string, string> = { origin: ORIGIN, "x-kili": "1" }) =>
      w.app(new Request(`${ORIGIN}/api/screen`, { method: "DELETE", headers: { ...bearer(token), ...headers } }));
    const works = async (token: string) => (await w.app(new Request(`${ORIGIN}/api/screen`, { headers: bearer(token) }))).status;

    expect((await end(cast, { "x-kili": "1" })).status).toBe(403); // from another site
    expect(await works(cast)).toBe(200);
    expect((await end(cast)).status).toBe(200);
    expect(await works(cast)).toBe(401);
    for (const token of [shared, odd]) {
      expect((await end(token)).status).toBe(404);
      expect(await works(token)).toBe(200);
    }
    const listed = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).screens;
    expect(listed.map((l: { cast: boolean }) => l.cast)).toEqual([false, false]);
  });

  test("a cast's link is told apart in the group's list", async () => {
    const w = world();
    const { id } = await w.party();
    for (const body of [{ cast: true }, {}]) await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body });
    const { screens } = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }));
    expect(screens.map((l: { cast: boolean }) => l.cast)).toEqual([true, false]);
  });

  test("a member's links stop working when they leave or are removed; others' links stay", async () => {
    const w = world();
    const { id } = await w.party();
    w.services.groups.setRole(id, w.bob.id, "inviter");
    const open = async (as: { id: string }) => {
      const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as, body: {} }));
      return (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;
    };
    const status = async (cookie: string) => (await w.call("GET", "/api/screen", { cookie })).status;
    const alices = await open(w.alice);
    const bobs = await open(w.bob);
    const bobRef = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).members.find((m: any) => !m.isMe).ref;
    expect((await w.call("DELETE", `/api/groups/${id}/members/${bobRef}`, { as: w.alice })).status).toBe(200);
    expect(await status(bobs)).toBe(401);
    expect(await status(alices)).toBe(200);

    // Telegram groups: leaving the chat (or /poistu) does the same
    const chat = -100321;
    w.services.groups.join(w.bob.id, chat);
    w.services.groups.join(w.carol.id, chat);
    const tgId = w.services.groups.listFor(w.bob.id).find((g) => g.kind === "telegram")!.id;
    const tgLink = (as: { id: string }) => w.services.screens.create({ groupId: tgId }, as.id) as { token: string };
    const bobsTg = tgLink(w.bob).token;
    const carolsTg = tgLink(w.carol).token;
    w.services.groups.leave(w.bob.id, chat);
    expect(w.services.screens.authenticate(bobsTg)).toBeNull();
    expect(w.services.screens.authenticate(carolsTg)).not.toBeNull();
  });

  test("opening a screen is a same-origin POST like every other write", async () => {
    const w = world();
    const { link } = await screen(w);
    const bad = await w.app(new Request(`${ORIGIN}/api/screen/open`, { method: "POST", headers: { origin: "https://evil.test", "x-kili": "1" }, body: JSON.stringify({ token: link.token }) }), "1.1.1.1");
    expect(bad.status).toBe(403);
  });

  test("members who hide appear as Nimetön, with nothing that identifies them", async () => {
    const w = world();
    const { id, cookie } = await screen(w);
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    w.services.drinks.add(w.bob.id, findPreset("b33a")!.mg, "y", { at: w.clock.now - 20 * MINUTE_MS });
    await w.call("PATCH", `/api/groups/${id}/me`, { as: w.alice, body: { screen: "anonymous" } });

    const view = await w.json(await w.call("GET", "/api/screen", { cookie }));
    const text = JSON.stringify(view);
    expect(text).not.toContain("Alice");
    expect(text).not.toContain("alice");
    expect(text).toContain("Nimetön 1");
    expect(text).toContain("Bob Berg"); // not hidden
    expect(view.members.map((m: any) => m.name).sort()).toEqual(["Bob Berg", "Nimetön 1"]);
    expect(view.chart.lines.map((l: any) => l.name).sort()).toEqual(["Bob Berg", "Nimetön 1"]);
    for (const p of [w.alice, w.bob]) expect(text).not.toContain(p.id);
    // the leaderboard has no member handles that could be used to manage anyone
    expect(view.members[0]).not.toHaveProperty("ref");

    // Bob also sees the group page, with every member's handle next to their name. Nothing on the
    // screen may match one: not the lines' ids, and not the key Nimetön's colour comes from (a
    // public hash), or he could tell that Nimetön 1 is Alice.
    const page = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }));
    const handles: string[] = page.members.map((m: any) => m.ref);
    expect(handles).toHaveLength(2);
    for (const h of handles) expect(text).not.toContain(h);
    expect(new Set(page.chart.lines.map((l: any) => l.id))).toEqual(new Set(handles)); // the group page itself is unchanged
    // Nimetön's colour is keyed by its screen line's id (checked above to be no group handle), a
    // named member's by their account
    const nimeton = view.chart.lines.find((l: any) => l.name === "Nimetön 1");
    const bobLine = view.chart.lines.find((l: any) => l.name === "Bob Berg");
    const slots = assignColors([nimeton.id, w.bob.id]);
    expect(nimeton.slot).toBe(slots.get(nimeton.id));
    expect(bobLine.slot).toBe(slots.get(w.bob.id));
  });

  test("members who stay off screens aren't on them at all, while the group page still shows them", async () => {
    const w = world();
    const { id, cookie } = await screen(w);
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    w.services.drinks.add(w.bob.id, findPreset("b33a")!.mg, "y", { at: w.clock.now - 20 * MINUTE_MS });
    await w.call("PATCH", `/api/groups/${id}/me`, { as: w.alice, body: { screen: "absent" } });

    const view = await w.json(await w.call("GET", "/api/screen", { cookie }));
    const text = JSON.stringify(view);
    expect(text).not.toContain("Alice");
    expect(text).not.toContain("Nimetön");
    expect(view.members.map((m: any) => m.name)).toEqual(["Bob Berg"]);
    expect(view.chart.lines.map((l: any) => l.name)).toEqual(["Bob Berg"]);
    // with someone else anonymous, the numbering doesn't count the absent member
    await w.call("PATCH", `/api/groups/${id}/me`, { as: w.bob, body: { screen: "anonymous" } });
    expect((await w.json(await w.call("GET", "/api/screen", { cookie }))).members.map((m: any) => m.name)).toEqual(["Nimetön 1"]);

    const page = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }));
    expect(page.members.map((m: any) => m.name).sort()).toEqual(["Alice Aalto", "Bob Berg"]);
  });

  test("lifetime and number of links are limited; only the creator, owner or an admin revokes", async () => {
    const w = world();
    const { id } = await w.party();
    w.services.groups.setRole(id, w.bob.id, "inviter");
    const long = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.bob, body: { hours: 100000 } }));
    expect(long.expiresAt - w.clock.now).toBe(7 * 24 * HOUR_MS);
    const short = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.bob, body: { hours: 0 } }));
    expect(short.expiresAt - w.clock.now).toBe(HOUR_MS);
    await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} });
    for (let i = 0; i < 2; i += 1) await w.call("POST", `/api/groups/${id}/screens`, { as: w.bob, body: {} });
    expect((await w.call("POST", `/api/groups/${id}/screens`, { as: w.bob, body: {} })).status).toBe(409);

    const view = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }));
    const aliceLink = view.screens.find((s: any) => !s.mine);
    expect(aliceLink.createdBy).toBe(view.members.find((m: any) => !m.isMe).name);
    expect(view.screens.find((s: any) => s.mine).createdBy).toBe(view.members.find((m: any) => m.isMe).name);
    expect((await w.call("DELETE", `/api/groups/${id}/screens/${aliceLink.ref}`, { as: w.bob })).status).toBe(403);
    expect((await w.call("DELETE", `/api/groups/${id}/screens/${view.screens.find((s: any) => s.mine).ref}`, { as: w.bob })).status).toBe(200);
    expect((await w.call("DELETE", `/api/groups/${id}/screens/${aliceLink.ref}`, { as: w.alice })).status).toBe(200); // the owner can
  });

  test("in a web group the owner, admins and inviters make links; losing the role revokes them; in a Telegram group anyone", async () => {
    const w = world();
    const { id, code } = await w.party();
    await w.call("POST", "/api/groups/join", { as: w.carol, body: { code } });
    const make = (as: { id: string }, group = id) => w.call("POST", `/api/groups/${group}/screens`, { as, body: {} });
    // A plain member can't, and the page knows it.
    expect((await make(w.bob)).status).toBe(403);
    expect((await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }))).canMakeScreens).toBe(false);
    expect((await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).canMakeScreens).toBe(true);
    // An inviter can; an admin can too and stops others' links.
    w.services.groups.setRole(id, w.bob.id, "inviter");
    w.services.groups.setRole(id, w.carol.id, "admin");
    const bobs = await w.json(await make(w.bob));
    expect((await make(w.carol)).status).toBe(201);
    expect(w.services.screens.authenticate(bobs.token)).not.toBeNull();
    // Back to a plain member: their links stop working, others' stay.
    w.services.groups.setRole(id, w.bob.id, "member");
    expect(w.services.screens.authenticate(bobs.token)).toBeNull();
    const view = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.carol }));
    expect(view.screens).toHaveLength(1);
    w.services.groups.setRole(id, w.bob.id, "inviter");
    await make(w.bob);
    const bobsRef = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }))).screens.find((s: any) => s.mine).ref;
    expect((await w.call("DELETE", `/api/groups/${id}/screens/${bobsRef}`, { as: w.carol })).status).toBe(200);

    // Telegram groups have no roles: any member makes them.
    w.services.groups.join(w.bob.id, -100555);
    const tgId = w.services.groups.listFor(w.bob.id).find((g) => g.kind === "telegram")!.id;
    expect((await w.json(await w.call("GET", `/api/groups/${tgId}`, { as: w.bob }))).canMakeScreens).toBe(true);
    expect((await make(w.bob, tgId)).status).toBe(201);
  });

  test("a Telegram group's admins may stop any of its links", async () => {
    const CHAT = -1001234567890;
    const requests: { url: string; init?: RequestInit }[] = [];
    let answer: () => Response = () => Response.json({ ok: true, result: [{ status: "creator", user: { id: 3 } }, { status: "administrator", user: { id: 99 } }] });
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), init });
      return answer();
    }) as typeof fetch;
    const w = world({ adminsFetch: fakeFetch });
    for (const p of [w.alice, w.bob, w.carol]) w.services.groups.join(p.id, CHAT, "Kerava");
    const id = w.services.groups.listFor(w.alice.id)[0]!.id;
    const link = async () => {
      await w.call("POST", `/api/groups/${id}/screens`, { as: w.bob, body: {} });
      const view = await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.bob }));
      return view.screens.at(-1).ref as string;
    };
    const revoke = (ref: string, as: { id: string }) => w.call("DELETE", `/api/groups/${id}/screens/${ref}`, { as });

    // until the bot has seen a command in the group, its chat id is unknown: nobody is an admin
    const first = await link();
    expect((await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.carol }))).isTelegramAdmin).toBe(false);
    expect((await revoke(first, w.carol)).status).toBe(403);
    expect(requests).toEqual([]);

    w.services.groups.rememberChat(CHAT);
    expect((await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.carol }))).isTelegramAdmin).toBe(true);
    expect((await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).isTelegramAdmin).toBe(false);
    expect((await revoke(first, w.alice)).status).toBe(403); // a member, not an admin
    expect((await revoke(first, w.carol)).status).toBe(200);
    // one question per group, kept for a while; only the chat id is sent
    expect(requests.map((r) => r.url)).toEqual([`https://api.telegram.org/bot1:x/getChatAdministrators?chat_id=${CHAT}`]);
    for (const r of requests) for (const leak of [w.alice.id, w.carol.id, "1.1.1.1", ORIGIN]) expect(JSON.stringify(r.init)).not.toContain(leak);

    // no longer an admin: noticed once the answer is old
    answer = () => Response.json({ ok: true, result: [{ status: "creator", user: { id: 1 } }] });
    const second = await link();
    expect((await revoke(second, w.carol)).status).toBe(200);
    w.clock.now += ADMINS_FRESH_MS;
    const third = await link();
    expect((await revoke(third, w.carol)).status).toBe(403);
    expect((await revoke(third, w.alice)).status).toBe(200);
    expect(requests).toHaveLength(2);

    // Telegram down: nobody is an admin, and it isn't asked again right away
    answer = () => new Response("", { status: 502 });
    w.clock.now += ADMINS_FRESH_MS;
    const fourth = await link();
    expect((await revoke(fourth, w.alice)).status).toBe(403);
    expect((await revoke(fourth, w.alice)).status).toBe(403);
    expect(requests).toHaveLength(3);
    // the bot was removed from the group: Telegram refuses
    answer = () => Response.json({ ok: false, error_code: 403, description: "Forbidden: bot was kicked" }, { status: 403 });
    w.clock.now += ADMINS_FRESH_MS;
    expect((await revoke(fourth, w.alice)).status).toBe(403);
    expect((await revoke(fourth, w.bob)).status).toBe(200); // the maker still can
  });

  test("a personal screen shows one person", async () => {
    const w = world();
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    const link = await w.json(await w.call("POST", "/api/screens", { as: w.alice, body: {} }));
    const open = await w.call("POST", "/api/screen/open", { body: { token: link.token } });
    const view = await w.json(await w.call("GET", "/api/screen", { cookie: open.headers.get("set-cookie")!.split(";")[0] }));
    expect(view).toMatchObject({ kind: "person", title: "Alice Aalto", members: [] });
    expect(view.chart.lines).toHaveLength(1);

    const mine = await w.json(await w.call("GET", "/api/screens", { as: w.alice }));
    expect(mine.screens).toHaveLength(1);
    expect((await w.call("DELETE", `/api/screens/${mine.screens[0].ref}`, { as: w.bob })).status).toBe(404); // not bob's
    expect((await w.call("DELETE", `/api/screens/${mine.screens[0].ref}`, { as: w.alice })).status).toBe(200);
    expect((await w.call("GET", "/api/screen", { cookie: open.headers.get("set-cookie")!.split(";")[0] })).status).toBe(401);
  });
});

describe("group and screen live updates", () => {
  function reader(res: Response) {
    const r = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    return {
      async next(timeoutMs = 500): Promise<{ event: string; data: any } | null> {
        for (;;) {
          const end = buf.indexOf("\n\n");
          if (end >= 0) {
            const raw = buf.slice(0, end);
            buf = buf.slice(end + 2);
            return { event: /event: (\w+)/.exec(raw)![1]!, data: JSON.parse(/data: (.*)/.exec(raw)![1]!) };
          }
          const chunk = await Promise.race([r.read(), sleep(timeoutMs).then(() => null)]);
          if (!chunk || chunk.done) return null;
          buf += dec.decode(chunk.value);
        }
      },
      cancel: () => r.cancel(),
    };
  }

  test("a drink by any member reaches the group page and the screen", async () => {
    const w = world();
    const { id } = await w.party();
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;

    const page = reader(await w.call("GET", `/api/groups/${id}/events`, { as: w.bob }));
    const tv = reader(await w.call("GET", "/api/screen/events", { cookie }));
    expect((await page.next())!.data.group.name).toBe("Bileet");
    expect((await tv.next())!.data.title).toBe("Bileet");

    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    expect((await page.next())!.data.members[0].name).toBe("Alice Aalto");
    expect((await tv.next())!.data.members[0].name).toBe("Alice Aalto");

    // someone who isn't in the group changes nothing for it
    w.services.drinks.add(w.carol.id, 20_000, "z", { at: w.clock.now - 20 * MINUTE_MS });
    expect(await tv.next(150)).toBeNull();
    await page.cancel();
    await tv.cancel();
  });

  test("?chart=packed sends the same view with a small chart; without it the chart is as before", async () => {
    const w = world();
    const { id } = await w.party();
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: (await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }))).token } })).headers.get("set-cookie")!.split(";")[0]!;
    for (const [path, events, as] of [[`/api/groups/${id}`, `/api/groups/${id}/events`, { as: w.bob }], ["/api/screen", "/api/screen/events", { cookie }], ["/api/dashboard", "/api/events", { as: w.alice }]] as const) {
      const full = await w.json(await w.call("GET", path, as));
      expect(full.chart.lines).toHaveLength(1);
      const plain = reader(await w.call("GET", events, as));
      const small = reader(await w.call("GET", `${events}?chart=packed`, as));
      expect((await plain.next())!.data).toEqual(full);
      const { data } = (await small.next())!;
      expect(data.chart.lines).toBeUndefined();
      expect(readView<any>(JSON.stringify(data))).toEqual(full);
      await plain.cancel();
      await small.cancel();
    }
  });

  test("hiding on screens changes the screen right away; revoking ends it", async () => {
    const w = world();
    const { id } = await w.party();
    w.services.drinks.add(w.alice.id, findPreset("b50")!.mg, "x", { at: w.clock.now - 20 * MINUTE_MS });
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;
    const tv = reader(await w.call("GET", "/api/screen/events", { cookie }));
    expect((await tv.next())!.data.members[0].name).toBe("Alice Aalto");

    await w.call("PATCH", `/api/groups/${id}/me`, { as: w.alice, body: { screen: "anonymous" } });
    expect((await tv.next())!.data.members[0].name).toBe("Nimetön 1");
    await w.call("PATCH", `/api/groups/${id}/me`, { as: w.alice, body: { screen: "absent" } });
    expect((await tv.next())!.data.members.map((m: any) => m.name)).toEqual(["Bob Berg"]);

    const ref = (await w.json(await w.call("GET", `/api/groups/${id}`, { as: w.alice }))).screens[0].ref;
    await w.call("DELETE", `/api/groups/${id}/screens/${ref}`, { as: w.alice });
    expect((await tv.next())?.event).toBe("end");
    await tv.cancel();
  });

  test("deleting the group ends the pages watching it; the screen ends too", async () => {
    const w = world();
    const { id } = await w.party();
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;
    const page = reader(await w.call("GET", `/api/groups/${id}/events`, { as: w.bob }));
    await page.next();
    await w.call("DELETE", `/api/groups/${id}`, { as: w.alice });
    expect((await page.next())?.event).toBe("end");
    expect((await w.call("GET", "/api/screen", { cookie })).status).toBe(401);
    await page.cancel();
  });

  test("screen streams are limited per link", async () => {
    const w = world();
    const { id } = await w.party();
    const link = await w.json(await w.call("POST", `/api/groups/${id}/screens`, { as: w.alice, body: {} }));
    const cookie = (await w.call("POST", "/api/screen/open", { body: { token: link.token } })).headers.get("set-cookie")!.split(";")[0]!;
    const open = [] as ReturnType<typeof reader>[];
    for (let i = 0; i < 5; i += 1) open.push(reader(await w.call("GET", "/api/screen/events", { cookie })));
    expect((await w.call("GET", "/api/screen/events", { cookie })).status).toBe(429);
    for (const o of open) await o.cancel();
  });
});

describe("joining a Telegram or Discord group from the website", () => {
  const CHAT = -1001234567890;
  const GUILD = "700000000000000001";
  /** Telegram's getChatMember: the status per user id; 400 for ids not listed. */
  const telegram = (statuses: Record<number, string | 500>, asked: string[] = []) =>
    (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      asked.push(url.pathname.split("/").pop()! + url.search);
      const status = statuses[Number(url.searchParams.get("user_id"))];
      if (status === undefined) return Response.json({ ok: false, error_code: 400, description: "Bad Request: user not found" }, { status: 400 });
      if (status === 500) return new Response("", { status: 500 });
      return Response.json({ ok: true, result: { status, is_member: status === "restricted" ? true : undefined } });
    }) as typeof fetch;
  /** Alice is in the chat's group (so it exists, with its chat id); bob and carol are not yet. */
  const chat = (w: ReturnType<typeof world>) => {
    w.services.groups.join(w.alice.id, CHAT, "Kaverit");
    w.services.groups.rememberChat(CHAT);
    return w.services.groups.listFor(w.alice.id)[0]!.id;
  };

  test("someone Telegram says is in the chat joins, as /moro would", async () => {
    const asked: string[] = [];
    const w = world({ joinFetch: telegram({ 2: "member" }, asked) });
    const id = chat(w);
    expect((await w.call("GET", `/api/groups/${id}`, { as: w.bob })).status).toBe(404);
    // Telegram is asked first, and the name shows only after "in"; asking adds nobody
    expect(await w.json(await w.call("GET", `/api/groups/${id}/join`, { as: w.bob }))).toEqual({ id, kind: "telegram", name: "Kaverit", photo: true });
    expect(w.services.groups.isMemberOf(w.bob.id, id)).toBe(false);
    asked.length = 0;

    expect(await w.json(await w.call("POST", `/api/groups/${id}/join`, { as: w.bob }))).toEqual({ id });
    expect(asked).toEqual([`getChatMember?chat_id=${CHAT}&user_id=2`]);
    expect((await w.call("GET", `/api/groups/${id}`, { as: w.bob })).status).toBe(200);
    expect(w.services.groups.isMemberOf(w.bob.id, id)).toBe(true);
    // Already in: the same answer, nothing asked again
    expect(await w.json(await w.call("POST", `/api/groups/${id}/join`, { as: w.bob }))).toEqual({ id });
    expect(asked).toHaveLength(1);
  });

  test("restricted members count, people who left or never were don't", async () => {
    const w = world({ joinFetch: telegram({ 2: "restricted", 3: "left" }) });
    const id = chat(w);
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: w.bob })).status).toBe(200);
    const carol = await w.call("POST", `/api/groups/${id}/join`, { as: w.carol });
    expect(carol.status).toBe(404); // the same as for a group that doesn't exist
    expect((await w.json(carol)).error).toBe("not_found");
    expect(w.services.groups.isMemberOf(w.carol.id, id)).toBe(false);
    const stranger = w.services.accounts.register(tg(9), { name: "dave", weight: 75, height: 178, gender: "mies" }).profile; // 400 from Telegram
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: stranger })).status).toBe(404);
    for (const who of [w.carol, stranger]) {
      const res = await w.call("GET", `/api/groups/${id}/join`, { as: who }); // no name, nothing
      expect(res.status).toBe(404);
      expect(JSON.stringify(await w.json(res))).not.toContain("Kaverit");
    }
  });

  test("when Telegram can't say, nobody is added and it looks like not being in the chat", async () => {
    const w = world({ joinFetch: telegram({ 2: 500 }) });
    const id = chat(w);
    const res = await w.call("POST", `/api/groups/${id}/join`, { as: w.bob });
    expect(res.status).toBe(404); // the same as "not in it": nothing tells the two apart
    expect((await w.json(res)).error).toBe("not_found");
    expect(w.services.groups.isMemberOf(w.bob.id, id)).toBe(false);
    expect((await w.call("GET", `/api/groups/${id}/join`, { as: w.bob })).status).toBe(404);
    const offline = world(); // the fetch rejects
    const id2 = chat(offline);
    expect((await offline.call("POST", `/api/groups/${id2}/join`, { as: offline.bob })).status).toBe(404);
  });

  test("an account with no login on the group's platform has nothing to check", async () => {
    const w = world({ joinFetch: telegram({ 2: "member" }) });
    const id = chat(w);
    const web = w.services.accounts.register({ platform: "google", platformUserId: "sub-1" } as any, { name: "eve", weight: 60, height: 165, gender: "nainen" }).profile;
    const res = await w.call("POST", `/api/groups/${id}/join`, { as: web });
    expect(res.status).toBe(404);
    expect((await w.json(res)).error).toBe("not_found");
  });

  test("web groups and chats the bot hasn't seen can't be joined this way, and look like nothing", async () => {
    const w = world({ joinFetch: telegram({ 2: "member" }) });
    const { id: web } = await w.party();
    w.services.groups.join(w.alice.id, -42, "Ei tunnettu"); // no rememberChat
    const unknown = w.services.groups.listFor(w.alice.id).find((g) => g.kind === "telegram")!.id;
    for (const id of [web, unknown, "0".repeat(32)]) {
      expect((await w.call("GET", `/api/groups/${id}/join`, { as: w.carol })).status).toBe(404);
      expect((await w.call("POST", `/api/groups/${id}/join`, { as: w.carol })).status).toBe(404);
    }
  });

  test("a Discord server: checked with Discord by the person's Discord login", async () => {
    const asked: string[] = [];
    const w = world({
      discordMember: async (guild, user) => {
        asked.push(`${guild}:${user}`);
        return user === "5001" ? { where: "in", names: { name: "frank_dc", fullName: "Frank D" } } : { where: user === "5002" ? "unknown" : "out" };
      },
    });
    const discord = (id: string, name: string) =>
      w.services.accounts.register({ platform: "discord", platformUserId: id } as any, { name, weight: 70, height: 170, gender: "mies" }).profile;
    const frank = discord("5001", "frank");
    const gina = discord("5002", "gina");
    const hank = discord("5003", "hank");
    w.services.groups.joinDiscord(w.alice.id, GUILD, "Palvelin");
    const id = w.services.groups.discordGroupId(GUILD);

    expect(await w.json(await w.call("GET", `/api/groups/${id}/join`, { as: frank }))).toEqual({ id, kind: "discord", name: "Palvelin", photo: false });
    expect((await w.call("GET", `/api/groups/${id}/join`, { as: hank })).status).toBe(404);
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: hank })).status).toBe(404);
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: gina })).status).toBe(404);
    expect(w.services.groups.isMemberOf(gina.id, id)).toBe(false);
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: w.bob })).status).toBe(404); // only a Telegram login
    expect((await w.call("POST", `/api/groups/${id}/join`, { as: frank })).status).toBe(200);
    expect(w.services.groups.isMemberOf(frank.id, id)).toBe(true);
    const shown = () => w.services.groups.members(id).map((m) => [m.name, m.fullName]);
    expect(shown()).toContainEqual(["frank_dc", "Frank D"]); // the names Discord gave, not the account's
    // Alice has no Discord names: a neutral label, never the account's (Telegram) name.
    expect(shown()).toContainEqual(["Discord-käyttäjä", null]);
    w.services.drinks.add(w.alice.id, 12000, "beer");
    expect(w.services.stats.groupById(id, "count").top.map((t) => t.name)).toEqual(["Discord-käyttäjä"]);
    expect(asked).toEqual([`${GUILD}:5001`, `${GUILD}:5003`, `${GUILD}:5003`, `${GUILD}:5002`, `${GUILD}:5001`]);
  });

  describe("a member who has left the Discord server", () => {
    const server = () => {
      const state = { where: "in" as GuildMember["where"], asked: 0 };
      const w = world({
        discordMember: async () => {
          state.asked += 1;
          return { where: state.where };
        },
      });
      const frank = w.services.accounts.register({ platform: "discord", platformUserId: "5001" } as any, { name: "frank", weight: 70, height: 170, gender: "mies" }).profile;
      for (const p of [w.alice, frank]) w.services.groups.joinDiscord(p.id, GUILD, "Palvelin");
      const id = w.services.groups.discordGroupId(GUILD);
      const open = async (path = "", as: { id: string } = frank) => (await w.call("GET", `/api/groups/${id}${path}`, { as })).status;
      return { w, state, frank, id, open };
    };

    test("is taken out when they open the group, by any of its addresses", async () => {
      for (const path of ["", "/night", "/events", "/chart.png"]) {
        const { w, state, frank, id, open } = server();
        state.where = "out";
        expect(await open(path)).toBe(404);
        expect(w.services.groups.isMemberOf(frank.id, id)).toBe(false);
        expect(w.services.groups.isMemberOf(w.alice.id, id)).toBe(true);
      }
    });

    test("Discord is asked at most every five minutes, and once for requests at the same time", async () => {
      const { w, state, open } = server();
      expect(await Promise.all([open(), open(), open("/night")])).toEqual([200, 200, 200]);
      expect(state.asked).toBe(1);
      state.where = "out";
      expect(await open()).toBe(200);
      w.clock.now += 5 * 60_000;
      expect(await open()).toBe(404);
      expect(state.asked).toBe(2);
    });

    test("stays when Discord can't say, and is asked about again soon", async () => {
      const { w, state, open } = server();
      state.where = "unknown";
      expect([await open(), await open()]).toEqual([200, 200]);
      expect(state.asked).toBe(1);
      w.clock.now += 30_000;
      state.where = "out";
      expect(await open()).toBe(404);
    });

    test("without a Discord login there is nothing to ask about: they stay", async () => {
      const { w, state, open } = server();
      state.where = "out";
      expect(await open("", w.alice)).toBe(200);
      expect(state.asked).toBe(0);
    });
  });

  test("without the Discord bot a server's group can't be joined from here", async () => {
    const w = world();
    w.services.groups.joinDiscord(w.alice.id, GUILD, "Palvelin");
    expect((await w.call("POST", `/api/groups/${w.services.groups.discordGroupId(GUILD)}/join`, { as: w.bob })).status).toBe(404);
  });

  test("the picture is shown on the join card only to someone the platform has just confirmed is in the chat", async () => {
    const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
    const fakePhotos = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/getChat?")) return Response.json({ ok: true, result: { photo: { small_file_id: "SMALL" } } });
      if (url.includes("/getFile?")) return Response.json({ ok: true, result: { file_path: "photos/file_1.jpg" } });
      return new Response(JPEG);
    }) as typeof fetch;
    const w = world({ joinFetch: telegram({ 2: "member", 3: "left" }), groupPhotos: new GroupPhotos({ botToken: "1:x", fetch: fakePhotos }) });
    const id = chat(w);
    // Nobody who hasn't been checked sees it
    for (const who of [w.bob, w.carol]) expect((await w.call("GET", `/api/groups/${id}/photo`, { as: who })).status).toBe(404);
    // Not in the chat: still nothing
    expect((await w.call("GET", `/api/groups/${id}/join`, { as: w.carol })).status).toBe(404);
    expect((await w.call("GET", `/api/groups/${id}/photo`, { as: w.carol })).status).toBe(404);
    // In the chat: the card's picture works, for them only
    expect((await w.json(await w.call("GET", `/api/groups/${id}/join`, { as: w.bob }))).photo).toBe(true);
    const res = await w.call("GET", `/api/groups/${id}/photo`, { as: w.bob });
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG);
    expect((await w.call("GET", `/api/groups/${id}/photo`, { as: w.carol })).status).toBe(404);
  });
});
