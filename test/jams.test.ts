// Jams: a web group's join links, made and shown by its owner, admins and inviters,
// with a preview. Joining always needs an account.

import { afterEach, describe, expect, test } from "bun:test";
import { DAY_MS, HOUR_MS } from "../src/lib/units.ts";
import { JAM_MAX_MS, MAX_JAMS_PER_GROUP, MAX_WEB_GROUP_MEMBERS } from "../src/services/groups.ts";
import type { GroupView, JamPreview, ScreenView } from "../shared/api.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const apps: ReturnType<typeof serveTestApp>[] = [];
afterEach(() => {
  for (const a of apps.splice(0)) a.close();
});

function world() {
  const w = setup();
  const user = (id: number, name: string) => w.services.accounts.register(tg(id), { name, weight: 75, height: 178, gender: "mies" }).profile;
  const alice = user(1, "alice");
  const bob = user(2, "bob");
  const carol = user(3, "carol");
  const app = serveTestApp({ services: w.services, botToken: "1:x", botUsername: "b", origin: ORIGIN, live: { tickMs: 1_000_000, minGapMs: 10 } });
  apps.push(app);
  const group = w.services.groups.createWeb(alice.id, "Saunailta");
  if (group === "limit") throw new Error("limit");
  w.services.groups.redeemInvite(w.services.groups.createInvite(group.id, alice.id).code, bob.id);
  w.services.groups.setRole(group.id, bob.id, "inviter");
  const cookieOf = (p: { id: string }) => `__Host-kili=${w.services.webSessions.createSession(p.id, null).sessionToken}`;
  const call = async (method: string, path: string, opts: { cookie?: string; body?: unknown; ip?: string } = {}) => {
    const headers: Record<string, string> = {};
    if (opts.cookie) headers.cookie = opts.cookie;
    if (method !== "GET") Object.assign(headers, { origin: ORIGIN, "x-kili": "1" });
    return app(new Request(`${ORIGIN}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), opts.ip);
  };
  const start = async (p: { id: string }, hours: number | null = 8, name?: string) => {
    const view = (await (await call("POST", `/api/groups/${group.id}/jams`, { cookie: cookieOf(p), body: { hours, name } })).json()) as GroupView;
    return view.jams[0]!; // the newest first
  };
  const jamsFor = async (p: { id: string }) => ((await (await call("GET", `/api/groups/${group.id}`, { cookie: cookieOf(p) })).json()) as GroupView).jams;
  return { ...w, app, alice, bob, carol, group, call, cookieOf, start, jamsFor };
}

describe("jams", () => {
  test("an inviter starts one; those who may invite see the same link, others don't", async () => {
    const w = world();
    const byBob = await w.start(w.bob);
    expect(byBob).toMatchObject({ startedBy: "bob", name: null, canEnd: true, expiresAt: w.clock.now + 8 * HOUR_MS });
    expect(await w.jamsFor(w.alice)).toEqual([byBob]); // the owner may end it too
    // A plain member can't start one, and isn't shown the link to pass on.
    const dave = w.services.accounts.register(tg(4), { name: "dave", weight: 80, height: 180, gender: "mies" }).profile;
    w.services.groups.joinJam(byBob.code, dave.id);
    expect((await w.call("POST", `/api/groups/${w.group.id}/jams`, { cookie: w.cookieOf(dave), body: { hours: 1 } })).status).toBe(403);
    const forDave = (await (await w.call("GET", `/api/groups/${w.group.id}`, { cookie: w.cookieOf(dave) })).json()) as GroupView;
    expect(forDave).toMatchObject({ jams: [], canInvite: false });
    expect(JSON.stringify(forDave)).not.toContain(byBob.code);
    // Outsiders can't start or see it.
    expect((await w.call("POST", `/api/groups/${w.group.id}/jams`, { cookie: w.cookieOf(w.carol), body: { hours: 1 } })).status).toBe(404);
  });

  test("several at once, told apart by name; ending one leaves the others", async () => {
    const w = world();
    const door = await w.start(w.bob, 8, "  Saunan\n ovi ");
    const map = await w.start(w.alice, null, "Kartta");
    expect(door.name).toBe("Saunan ovi");
    expect((await w.jamsFor(w.bob)).map((j) => [j.name, j.canEnd])).toEqual([["Kartta", false], ["Saunan ovi", true]]); // the newest first
    // The codes and names are stored encrypted, not as they are.
    const rows = JSON.stringify(w.db.query("SELECT * FROM group_jams").all());
    for (const secret of [door.code, map.code, "Kartta", "Saunan"]) expect(rows).not.toContain(secret);
    // The name is only for those who may invite.
    const preview = await (await w.call("POST", "/api/jam/preview", { body: { code: map.code } })).text();
    expect(preview).not.toContain("Kartta");
    // Bob is no admin: only his own.
    expect((await w.call("DELETE", `/api/groups/${w.group.id}/jams/${map.ref}`, { cookie: w.cookieOf(w.bob) })).status).toBe(403);
    expect((await w.call("DELETE", `/api/groups/${w.group.id}/jams/${door.ref}`, { cookie: w.cookieOf(w.bob) })).status).toBe(200);
    expect((await w.call("DELETE", `/api/groups/${w.group.id}/jams/${door.ref}`, { cookie: w.cookieOf(w.bob) })).status).toBe(404);
    expect(w.services.groups.joinJam(door.code, w.carol.id)).toEqual({ ok: false, reason: "invalid" });
    expect(w.services.groups.joinJam(map.code, w.carol.id).ok).toBe(true);
    // Another group's owner can't end it through their own group.
    const other = w.services.groups.createWeb(w.carol.id, "Toinen");
    if (other === "limit") throw new Error("limit");
    expect((await w.call("DELETE", `/api/groups/${other.id}/jams/${map.ref}`, { cookie: w.cookieOf(w.carol) })).status).toBe(404);
    expect((await w.jamsFor(w.alice)).length).toBe(1);
  });

  test("a group has a limit of them", async () => {
    const w = world();
    for (let i = 0; i < MAX_JAMS_PER_GROUP; i++) await w.start(w.alice, 1);
    const post = () => w.call("POST", `/api/groups/${w.group.id}/jams`, { cookie: w.cookieOf(w.alice), body: { hours: 1 } });
    const res = await post();
    expect([res.status, await res.json()]).toEqual([409, { error: "too_many_jams" }]);
    w.clock.now += 2 * HOUR_MS; // ended ones don't count
    expect((await post()).status).toBe(200);
  });

  test("one without an end works until it is ended, or its starter's account is gone", async () => {
    const w = world();
    const jam = await w.start(w.bob, null);
    expect(jam.expiresAt).toBeNull();
    w.clock.now += 3 * 366 * DAY_MS;
    w.services.groups.prune();
    expect(w.services.groups.jamByCode(jam.code)?.expiresAt).toBeNull();
    expect(w.services.groups.joinJam(jam.code, w.carol.id).ok).toBe(true);
    w.services.accounts.delete(w.bob.id);
    expect(w.services.groups.jams(w.group.id)).toEqual([]);
    expect(w.services.groups.jamByCode(jam.code)).toBeNull();
  });

  test("duration is held to half an hour … a year", async () => {
    const w = world();
    expect((await w.start(w.alice, 100_000)).expiresAt).toBe(w.clock.now + JAM_MAX_MS);
    expect((await w.call("POST", `/api/groups/${w.group.id}/jams`, { cookie: w.cookieOf(w.alice), body: { hours: -1 } })).status).toBe(400);
    // Without an end only when asked for: leaving it out isn't.
    expect((await w.call("POST", `/api/groups/${w.group.id}/jams`, { cookie: w.cookieOf(w.alice), body: {} })).status).toBe(400);
  });

  test("preview, then a signed-in person joins", async () => {
    const w = world();
    const code = (await w.start(w.bob)).code;
    const preview = (await (await w.call("POST", "/api/jam/preview", { body: { code } })).json()) as JamPreview;
    expect(preview).toEqual({ groupName: "Saunailta", startedBy: "bob", memberCount: 2, expiresAt: w.clock.now + 8 * HOUR_MS, event: null, full: false, member: false, groupId: null });
    expect(((await (await w.call("POST", "/api/jam/preview", { body: { code }, cookie: w.cookieOf(w.bob) })).json()) as JamPreview).member).toBe(true);
    expect((await w.call("POST", "/api/jam/preview", { body: { code: "x".repeat(22) } })).status).toBe(404);

    // Bob appears anonymously on screens, or not at all: outsiders aren't told his name.
    w.services.groups.setScreen(w.bob.id, w.group.id, "anonymous");
    expect(((await (await w.call("POST", "/api/jam/preview", { body: { code } })).json()) as JamPreview).startedBy).toBe("Ryhmän jäsen");
    w.services.groups.setScreen(w.bob.id, w.group.id, "absent");
    expect(((await (await w.call("POST", "/api/jam/preview", { body: { code } })).json()) as JamPreview).startedBy).toBe("Ryhmän jäsen");

    expect((await w.call("POST", "/api/jam/join", { body: { code } })).status).toBe(401);
    const res = await w.call("POST", "/api/jam/join", { body: { code }, cookie: w.cookieOf(w.carol) });
    expect(await res.json()).toEqual({ id: w.group.id });
    expect(w.services.groups.isMemberOf(w.carol.id, w.group.id)).toBe(true);
    expect((await w.call("POST", "/api/jam/join", { body: { code }, cookie: w.cookieOf(w.carol) })).status).toBe(409);
  });

  test("ended, expired or full: no joining; members who joined stay; no guest joining at all", async () => {
    const w = world();
    const { code, ref } = await w.start(w.bob);
    await w.call("POST", "/api/jam/join", { body: { code }, cookie: w.cookieOf(w.carol) });
    // Only the starter, the owner or an admin ends it.
    expect((await w.call("DELETE", `/api/groups/${w.group.id}/jams/${ref}`, { cookie: w.cookieOf(w.carol) })).status).toBe(403);
    expect((await w.call("DELETE", `/api/groups/${w.group.id}/jams/${ref}`, { cookie: w.cookieOf(w.alice) })).status).toBe(200);
    expect(w.services.groups.isMemberOf(w.carol.id, w.group.id)).toBe(true);
    const dave = w.services.accounts.register(tg(4), { name: "dave", weight: 80, height: 180, gender: "mies" }).profile;
    expect((await w.call("POST", "/api/jam/join", { body: { code }, cookie: w.cookieOf(dave) })).status).toBe(404);

    const code2 = (await w.start(w.alice, 1)).code;
    w.clock.now += 2 * HOUR_MS;
    expect((await w.call("POST", "/api/jam/preview", { body: { code: code2 } })).status).toBe(404);
    expect((await w.call("POST", "/api/jam/join", { body: { code: code2 }, cookie: w.cookieOf(dave) })).status).toBe(404);

    const code3 = (await w.start(w.alice, 1)).code;
    for (let i = (w.db.query("SELECT count(*) AS n FROM group_members WHERE group_id = ?").get(w.group.id) as { n: number }).n; i < MAX_WEB_GROUP_MEMBERS; i++) {
      w.services.groups.joinJam(code3, w.services.accounts.register(tg(100 + i), { name: `m${i}`, weight: 70, height: 170, gender: "mies" }).profile.id);
    }
    expect((await w.call("POST", "/api/jam/join", { body: { code: code3 }, cookie: w.cookieOf(dave) })).status).toBe(409);
    // Said before signing up for nothing.
    expect(((await (await w.call("POST", "/api/jam/preview", { body: { code: code3 } })).json()) as JamPreview).full).toBe(true);

    // Joining without an account doesn't exist: groups always need one.
    expect((await w.call("POST", "/api/jam/guest", { body: { code: code3, name: "x", weight: 70, height: 170, gender: "mies", acceptTerms: true } })).status).toBe(404);
  });

  test("the starter leaving, or losing the right to invite, ends their jams; prune clears expired ones", async () => {
    const w = world();
    await w.start(w.bob);
    w.services.groups.setRole(w.group.id, w.bob.id, "admin"); // still may invite
    expect(w.services.groups.jams(w.group.id)).toHaveLength(1);
    w.services.groups.setRole(w.group.id, w.bob.id, "member");
    expect(w.services.groups.jams(w.group.id)).toEqual([]);
    w.services.groups.setRole(w.group.id, w.bob.id, "inviter");
    await w.start(w.bob);
    w.services.groups.leaveGroup(w.bob.id, w.group.id);
    expect(w.services.groups.jams(w.group.id)).toEqual([]);
    await w.start(w.alice, 1);
    w.clock.now += DAY_MS;
    w.services.groups.prune();
    expect((w.db.query("SELECT count(*) AS n FROM group_jams").get() as { n: number }).n).toBe(0);
  });

  test("its end and name change, its code never does", async () => {
    const w = world();
    const jam = await w.start(w.bob, 1, "Kartta");
    const patch = async (p: { id: string }, body: unknown) => w.call("PATCH", `/api/groups/${w.group.id}/jams/${jam.ref}`, { cookie: w.cookieOf(p), body });
    const [longer] = ((await (await patch(w.bob, { hours: 48 })).json()) as GroupView).jams;
    expect(longer).toEqual({ ...jam, expiresAt: w.clock.now + 48 * HOUR_MS });
    w.clock.now += 2 * HOUR_MS; // past its first end
    expect(w.services.groups.joinJam(jam.code, w.carol.id).ok).toBe(true);
    // Only the name: the end stays. An empty one takes it away.
    expect(((await (await patch(w.alice, { name: " Ovi " })).json()) as GroupView).jams[0]).toMatchObject({ name: "Ovi", expiresAt: longer!.expiresAt });
    expect(((await (await patch(w.alice, { name: "", hours: null })).json()) as GroupView).jams[0]).toMatchObject({ name: null, expiresAt: null, code: jam.code });
    expect(((await (await patch(w.alice, { hours: 100_000 })).json()) as GroupView).jams[0]!.expiresAt).toBe(w.clock.now + JAM_MAX_MS);

    expect((await patch(w.alice, { hours: -1 })).status).toBe(400);
    expect((await patch(w.carol, { hours: 1 })).status).toBe(403); // a plain member
    const byAlice = await w.start(w.alice);
    expect((await w.call("PATCH", `/api/groups/${w.group.id}/jams/${byAlice.ref}`, { cookie: w.cookieOf(w.bob), body: { hours: 1 } })).status).toBe(403); // an inviter, not their own
    // One that has ended doesn't come back.
    await patch(w.alice, { hours: 1 });
    w.clock.now += 2 * HOUR_MS;
    expect((await patch(w.alice, { hours: 1 })).status).toBe(404);
  });

  test("the owner takes one over, and it outlives the one who started it", async () => {
    const w = world();
    const kept = await w.start(w.bob, null);
    const lost = await w.start(w.bob, null);
    const bobRef = kept.startedByRef;
    const take = (p: { id: string }, ref: string) => w.call("PATCH", `/api/groups/${w.group.id}/jams/${ref}`, { cookie: w.cookieOf(p), body: { takeOver: true } });
    expect((await take(w.bob, kept.ref)).status).toBe(403); // an inviter can't
    const view = (await (await take(w.alice, kept.ref)).json()) as GroupView;
    expect(view.jams.find((j) => j.ref === kept.ref)).toMatchObject({ startedBy: "alice", startedByRef: view.members.find((m) => m.isMe)!.ref });
    expect(view.jams.find((j) => j.ref === lost.ref)!.startedByRef).toBe(bobRef);
    w.services.groups.leaveGroup(w.bob.id, w.group.id);
    expect(w.services.groups.jamByCode(kept.code)).not.toBeNull();
    expect(w.services.groups.jamByCode(lost.code)).toBeNull();
  });

  test("counts who joined with each, not who they were", async () => {
    const w = world();
    const map = await w.start(w.alice, 8, "Kartta");
    await w.start(w.alice, 8, "Ovi");
    w.services.groups.joinJam(map.code, w.carol.id);
    w.services.groups.joinJam(map.code, w.carol.id); // in it already
    expect((await w.jamsFor(w.alice)).map((j) => [j.name, j.joins])).toEqual([["Ovi", 0], ["Kartta", 1]]);
    expect(JSON.stringify(w.db.query("SELECT * FROM group_jams").all())).not.toContain(w.carol.id);
  });

  test("a screen shows the invite chosen for it, until it ends", async () => {
    const w = world();
    const jam = await w.start(w.alice, 8);
    const make = (body: object, p = w.alice, group = w.group.id) => w.call("POST", `/api/groups/${group}/screens`, { cookie: w.cookieOf(p), body: { hours: 24, ...body } });
    const shows = async (token: string) => ((await (await w.app(new Request(`${ORIGIN}/api/screen`, { headers: { authorization: `Bearer ${token}` } }))).json()) as { invite: string | null }).invite;
    const { token } = (await (await make({ invite: jam.ref })).json()) as { token: string };
    const plain = (await (await make({})).json()) as { token: string };
    expect(await shows(token)).toBe(jam.code);
    expect(await shows(plain.token)).toBeNull(); // only when asked for: whoever sees it may join
    w.clock.now += 9 * HOUR_MS; // expired, not cleared away yet
    expect(await shows(token)).toBeNull();
    w.services.groups.prune();
    expect(await shows(token)).toBeNull(); // the screen itself goes on

    expect((await make({ invite: jam.ref })).status).toBe(404); // ended
    const next = await w.start(w.alice);
    const second = (await (await make({ invite: next.ref })).json()) as { token: string };
    await w.call("DELETE", `/api/groups/${w.group.id}/jams/${next.ref}`, { cookie: w.cookieOf(w.alice) });
    expect(await shows(second.token)).toBeNull();
    // Not another group's.
    const other = w.services.groups.createWeb(w.carol.id, "Toinen");
    if (other === "limit") throw new Error("limit");
    const mine = await w.start(w.alice);
    expect((await make({ invite: mine.ref }, w.carol, other.id)).status).toBe(404);
  });

  test("a screen's QR code changes while it is on, by those who may invite", async () => {
    const w = world();
    const jam = await w.start(w.alice);
    const { token } = (await (await w.call("POST", `/api/groups/${w.group.id}/screens`, { cookie: w.cookieOf(w.alice), body: { hours: 24 } })).json()) as { token: string };
    const headers = { authorization: `Bearer ${token}` };
    const shown = async () => (await (await w.app(new Request(`${ORIGIN}/api/screen`, { headers }))).json()) as ScreenView;
    const { ref } = await shown();
    const change = (p: { id: string }, invite: unknown, link = ref) => w.call("PATCH", `/api/groups/${w.group.id}/screens/${link}`, { cookie: w.cookieOf(p), body: { invite } });
    const listed = async (p: { id: string }) => ((await (await w.call("GET", `/api/groups/${w.group.id}`, { cookie: w.cookieOf(p) })).json()) as GroupView).screens[0]!;

    // An open screen is sent the change.
    const reader = (await w.app(new Request(`${ORIGIN}/api/screen/events`, { headers }))).body!.pipeThrough(new TextDecoderStream()).getReader();
    const next = async (code: string) => {
      for (let seen = ""; !seen.includes(code); ) {
        const { value, done } = await reader.read();
        if (done) throw new Error("ended");
        seen += value;
      }
    };
    await next('"invite":null');
    const res = await change(w.alice, jam.ref);
    expect(((await res.json()) as GroupView).screens[0]!.invite).toBe(jam.ref);
    await next(jam.code);
    await reader.cancel();
    expect((await shown()).invite).toBe(jam.code);

    expect((await change(w.bob, null)).status).toBe(403); // an inviter, another's screen
    w.services.groups.setRole(w.group.id, w.bob.id, "member");
    expect((await change(w.bob, null)).status).toBe(403);
    expect((await listed(w.bob)).invite).toBeNull(); // nor is a member told of the invite
    expect((await change(w.carol, null)).status).toBe(404); // not in the group
    expect((await change(w.alice, "0".repeat(16))).status).toBe(404); // no such invite
    expect((await change(w.alice, 5)).status).toBe(400);
    expect((await change(w.alice, jam.ref, "0".repeat(16))).status).toBe(404); // no such screen
    expect((await shown()).invite).toBe(jam.code);

    w.services.groups.setRole(w.group.id, w.bob.id, "admin");
    expect((await change(w.bob, null)).status).toBe(200); // an admin, any screen
    expect((await shown()).invite).toBeNull();
  });

  test("a bigger group lets as many more sign up behind one address", async () => {
    const w = world();
    const { code } = await w.start(w.alice);
    w.services.groups.setMemberLimit(w.group.id, 500);
    const signUp = async () => (await w.call("POST", "/api/auth/signup", { ip: "9.9.9.9", body: { name: "Kalle", weight: 80, height: 180, gender: "mies", acceptTerms: true, invite: code } })).status;
    for (let i = 0; i < 60 + 500; i++) expect(await signUp()).toBe(401);
    expect(await signUp()).toBe(429);
  });

  test("an event behind one address: more sign-ups for those with an invite that goes", async () => {
    const w = world();
    const { code } = await w.start(w.alice);
    // Without a waiting login a sign-up past the limit's check answers 401.
    const signUp = async (invite?: string, ip = "9.9.9.9") => (await w.call("POST", "/api/auth/signup", { ip, body: { name: "Kalle", weight: 80, height: 180, gender: "mies", acceptTerms: true, invite } })).status;
    for (let i = 0; i < 60; i++) expect(await signUp()).toBe(401);
    expect(await signUp()).toBe(429);
    expect(await signUp("x".repeat(22))).toBe(429);
    for (let i = 0; i < MAX_WEB_GROUP_MEMBERS; i++) expect(await signUp(code)).toBe(401);
    expect(await signUp(code)).toBe(429); // that has a limit too
    expect(await signUp(undefined, "8.8.8.8")).toBe(401);
    for (let i = 0; i < 60; i++) await signUp(undefined, "7.7.7.7");
    w.clock.now += 9 * HOUR_MS; // the hour is over, and so is the invite
    for (let i = 0; i < 60; i++) await signUp(undefined, "7.7.7.7");
    expect(await signUp(code, "7.7.7.7")).toBe(429);
  });
});
