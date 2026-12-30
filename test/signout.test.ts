// Signing out when the server can't be reached (web/src/lib/auth/signout-core.ts): the session's cookie is
// HttpOnly, so a sign-out that didn't get through left the next page load signed in again until 2026-12-30.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createSignOut } from "../web/src/lib/auth/signout-core.ts";
import { hasSvelte, LIB, useSvelteModules } from "./support/sveltemodules.ts";

const NAMES = ["localStorage", "sessionStorage", "fetch", "document", "window", "location", "indexedDB"] as const;
const saved = NAMES.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const storage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
beforeEach(() => set("localStorage", storage()));
afterAll(() => NAMES.forEach((n, i) => (saved[i] ? Object.defineProperty(globalThis, n, saved[i]) : delete (globalThis as Record<string, unknown>)[n])));

describe("a sign-out waits for the server", () => {
  const offline = new Error("offline");
  const world = () => {
    const w = { sent: 0, answer: (async () => {}) as () => Promise<void> };
    const make = () => createSignOut(() => ((w.sent += 1), w.answer()), (e) => e === offline);
    return Object.assign(w, { make });
  };

  test("one that got through leaves nothing behind", async () => {
    const w = world();
    const s = w.make();
    expect(await s.start()).toBe(true);
    expect(s.pending()).toBe(false);
    expect(await s.finish()).toBe(true);
    expect(w.sent).toBe(1); // nothing waits: nothing more is sent
  });

  test("one that didn't is still there after a reload, and goes when there is a connection", async () => {
    const w = world();
    w.answer = () => Promise.reject(offline);
    expect(await w.make().start()).toBe(false);
    const next = w.make(); // another page load
    expect(next.pending()).toBe(true);
    expect(await next.finish()).toBe(false);
    expect(next.pending()).toBe(true);
    w.answer = async () => {};
    expect(await next.finish()).toBe(true);
    expect(next.pending()).toBe(false);
  });

  test("a session that has ended already needs no more", async () => {
    const w = world();
    w.answer = () => Promise.reject(new Error("401"));
    const s = w.make();
    expect(await s.start()).toBe(true);
    expect(s.pending()).toBe(false);
  });

  test("it is noted before the server is asked, as the page may close, and asked once at a time", async () => {
    const w = world();
    let done = () => {};
    w.answer = () => new Promise<void>((r) => (done = r));
    const s = w.make();
    const first = s.start();
    expect(w.make().pending()).toBe(true);
    const second = s.finish();
    expect(w.sent).toBe(1);
    done();
    expect(await Promise.all([first, second])).toEqual([true, true]);
  });

  test("with the storage off it is remembered until the page closes", async () => {
    const no = () => {
      throw new Error("denied");
    };
    set("localStorage", { getItem: no, setItem: no, removeItem: no });
    const w = world();
    w.answer = () => Promise.reject(offline);
    const s = w.make();
    expect(await s.start()).toBe(false);
    expect(s.pending()).toBe(true);
  });
});

describe.skipIf(!hasSvelte)("signing in while a sign-out waits", () => {
  type Api = { api: Record<string, (...args: unknown[]) => Promise<unknown>>; signOut: ReturnType<typeof createSignOut> };
  let page: Api;
  let requests: string[] = [];
  let online = true;
  beforeAll(async () => {
    set("localStorage", storage());
    set("sessionStorage", storage());
    set("document", { getElementById: () => null, documentElement: {} });
    set("location", { pathname: "/login", search: "", hash: "", origin: "https://kili.test" });
    await useSvelteModules();
    page = (await import(join(LIB, "api.ts"))) as Api;
  });
  beforeEach(() => {
    requests = [];
    set("fetch", async (path: string, init: { method: string }) => {
      requests.push(`${init.method} ${path}`);
      if (!online) throw new TypeError("Failed to fetch");
      return Response.json({});
    });
  });

  const WAYS: [string, unknown[], string][] = [
    ["telegramStart", ["login"], "/api/auth/telegram/start"],
    ["signInWithTelegram", [{}], "/api/auth/telegram"],
    ["signInWithMiniApp", ["x"], "/api/auth/telegram/miniapp"],
    ["signInWithLink", ["x"], "/api/auth/link"],
    ["oauthStart", ["google", "login"], "/api/auth/google/start"],
    ["passkeyLogin", [{}], "/api/auth/passkey/login"],
    ["signup", [{}], "/api/auth/signup"],
  ];
  for (const [name, args, path] of WAYS) {
    test(`${name}: the old session ends first, and without a connection nothing signs in`, async () => {
      online = false;
      expect(await page.signOut.start()).toBe(false);
      requests = [];
      expect(page.api[name]!(...args)).rejects.toThrow();
      await Bun.sleep(1);
      expect(requests).toEqual(["POST /api/auth/logout"]);

      online = true;
      requests = [];
      await page.api[name]!(...args);
      expect(requests).toEqual(["POST /api/auth/logout", `POST ${path}`]);
      requests = [];
      await page.api[name]!(...args); // and never again after that: it would end the new session
      expect(requests).toEqual([`POST ${path}`]);
    });
  }
});
