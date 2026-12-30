// Problems and ideas sent from the website's settings (src/services/feedback.ts, src/server/api/feedback.ts).

import { afterEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../src/lib/units.ts";
import { cleanFeedback, FEEDBACK_KEEP_DAYS, FEEDBACK_MAX, FEEDBACK_PER_ACCOUNT } from "../src/services/feedback.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

test("a message keeps its line breaks and emoji, and has a limit", () => {
  expect(cleanFeedback("  Yksi\r\nkaksi\n\n\n\nkolme\u0000 👨‍👩‍👧 ")).toBe("Yksi\nkaksi\n\nkolme  👨‍👩‍👧");
  expect(cleanFeedback(" \n ")).toBeNull();
  expect(cleanFeedback("🍺".repeat(FEEDBACK_MAX))).not.toBeNull();
  expect(cleanFeedback("x".repeat(FEEDBACK_MAX + 1))).toBeNull();
});

const ORIGIN = "https://kili.test";
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

function world() {
  const w = setup();
  const body = { weight: 80, height: 180, gender: "mies" } as const;
  const [ada, bob] = [1, 2].map((n) => w.services.accounts.register(tg(n), { name: n === 1 ? "ada" : "bob", ...body }).profile.id) as [string, string];
  const notices: string[] = [];
  const contact = { email: "kili@example.com", telegram: "kilipitaja" };
  const app = serveTestApp({ services: w.services, botToken: "123:T", botUsername: "kili_bot", origin: ORIGIN, adminIds: [1], contact, notifyAdmins: async (html) => void notices.push(html) });
  cleanups.push(app.close);
  const cookies = [ada, bob].map((id, i) => `__Host-kili=${w.services.webSessions.createSession(id, w.services.identities.key(tg(i + 1))).sessionToken}`) as [string, string];
  const call = async (method: string, path: string, cookie = "", data?: unknown) => {
    const res = await app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie, origin: ORIGIN, "x-kili": "1" }, body: data === undefined ? undefined : JSON.stringify(data) }));
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...w, ada, bob, admin: cookies[0], user: cookies[1], notices, contact, call };
}

describe("feedback", () => {
  test("goes to the admin page without who sent it, until handled", async () => {
    const w = world();
    const actions: unknown[] = [];
    w.services.adminActions.on = (_, a) => void actions.push(a);
    expect((await w.call("POST", "/api/feedback", w.user, { kind: "problem", message: "Kuvaaja <ei>\nnäy", details: "Versio: abc" })).status).toBe(200);
    // The admins' chat gets only that there is one.
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0]).toContain(`${ORIGIN}/admin`);
    expect(w.notices[0]).not.toContain("Kuvaaja");

    const { feedback } = (await w.call("GET", "/api/admin", w.admin)).body;
    expect(feedback).toEqual([{ id: 1, kind: "problem", message: "Kuvaaja <ei>\nnäy", details: "Versio: abc", createdAt: w.clock.now }]);
    expect((await w.call("DELETE", "/api/admin/feedback/1", w.user)).status).toBe(404);
    expect((await w.call("DELETE", "/api/admin/feedback/1", w.admin)).status).toBe(200);
    expect((await w.call("DELETE", "/api/admin/feedback/1", w.admin)).status).toBe(200); // another admin was first
    expect(actions).toEqual([{ kind: "feedback_cleared" }]);
    expect(w.services.feedback.list()).toEqual([]);
  });

  test("what isn't taken", async () => {
    const w = world();
    const send = (data: unknown) => w.call("POST", "/api/feedback", w.user, data).then((r) => [r.status, r.body.error]);
    const idea = { kind: "idea", message: "Tumma tila", details: null };
    expect(await send({ ...idea, kind: "other" })).toEqual([400, "bad_request"]);
    expect(await send({ ...idea, message: " " })).toEqual([422, "invalid_feedback"]);
    expect(await send({ ...idea, message: "x".repeat(FEEDBACK_MAX + 1) })).toEqual([422, "invalid_feedback"]);
    expect(await send({ ...idea, message: "🍺".repeat(FEEDBACK_MAX) })).toEqual([200, undefined]);
    for (let i = 1; i < FEEDBACK_PER_ACCOUNT; i += 1) expect((await send(idea))[0]).toBe(200);
    expect(await send(idea)).toEqual([429, "too_many_reports"]);
    w.services.restrictions.set(w.bob, "reports", null);
    expect(await send(idea)).toEqual([403, "reports_restricted"]);
    expect(w.notices).toHaveLength(FEEDBACK_PER_ACCOUNT);
  });

  test("is in the sender's data, and goes with the account or after a while", () => {
    const w = world();
    for (const id of [w.ada, w.bob]) w.services.feedback.send(id, "idea", `Idea ${id}`, null);
    expect((w.services.accounts.exportGdpr(w.bob) as any)["feedback.json"].openFeedback).toEqual([{ kind: "idea", message: `Idea ${w.bob}`, details: null, createdAt: expect.any(String) }]);
    w.services.accounts.delete(w.bob);
    expect(w.services.feedback.list().map((f) => f.message)).toEqual([`Idea ${w.ada}`]);
    w.clock.now += FEEDBACK_KEEP_DAYS * DAY_MS - 1;
    expect(w.services.feedback.prune()).toBe(0);
    w.clock.now += 1;
    expect(w.services.feedback.prune()).toBe(1);
  });

  test("the maintainer's contacts are asked for separately, never in the config every page has", async () => {
    const w = world();
    expect(await w.call("GET", "/api/contact")).toEqual({ status: 200, body: w.contact });
    expect(JSON.stringify((await w.call("GET", "/api/config")).body)).not.toContain(w.contact.email);
  });
});
