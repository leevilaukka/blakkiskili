// A browser changing its Web Push subscription by itself (web/src/lib/app/push-core.ts): what the
// service worker and the opening app tell the server.

import { describe, expect, test } from "bun:test";
import type { PushRenewRequest } from "../shared/api.ts";
import { RENEW_EVERY_MS, renewDue, renewRequest, subscriptionChanged, type ChangeDeps, type Subscription } from "../web/src/lib/app/push-core.ts";

const OLD_KEY = new Uint8Array([4, 1]).buffer;
const subscription = (name: string, keys: Record<string, string> = { p256dh: `p-${name}`, auth: `a-${name}` }): Subscription => ({
  endpoint: `https://push.test/${name}`,
  options: { applicationServerKey: OLD_KEY },
  toJSON: () => ({ endpoint: `https://push.test/${name}`, keys }),
});

function browser(over: Partial<ChangeDeps> = {}) {
  const sent: PushRenewRequest[] = [];
  const keys: (string | ArrayBuffer)[] = [];
  const deps: ChangeDeps = {
    current: async () => null,
    serverKey: async () => "SERVER",
    subscribe: async (key) => (keys.push(key), subscription("made")),
    renew: async (body) => void sent.push(body),
    ...over,
  };
  return { deps, sent, keys };
}

describe("pushsubscriptionchange", () => {
  test("the new subscription takes the old one's place", async () => {
    const { deps, sent, keys } = browser();
    await subscriptionChanged({ old: subscription("old"), now: subscription("new") }, deps);
    expect(sent).toEqual([{ endpoint: "https://push.test/new", keys: { p256dh: "p-new", auth: "a-new" }, replaces: "https://push.test/old" }]);
    expect(keys).toEqual([]);
  });

  test("a browser that gives no new one: what it has, or a new one with the server's key", async () => {
    const has = browser({ current: async () => subscription("has") });
    await subscriptionChanged({ old: null, now: null }, has.deps);
    expect(has.sent.map((s) => [s.endpoint, s.replaces])).toEqual([["https://push.test/has", undefined]]);
    expect(has.keys).toEqual([]);

    const none = browser();
    await subscriptionChanged({ old: subscription("old"), now: null }, none.deps);
    expect(none.keys).toEqual(["SERVER"]);
    expect(none.sent[0]).toMatchObject({ endpoint: "https://push.test/made", replaces: "https://push.test/old" });
  });

  test("without the server's key the old one's does; with neither nothing is made", async () => {
    for (const serverKey of [async () => null, () => Promise.reject(new Error("offline"))]) {
      const { deps, keys } = browser({ serverKey });
      await subscriptionChanged({ old: subscription("old"), now: null }, deps);
      expect(keys).toEqual([OLD_KEY]);
      const bare = browser({ serverKey });
      await subscriptionChanged({ old: null, now: null }, bare.deps);
      expect([bare.keys, bare.sent]).toEqual([[], []]);
    }
  });
});

test("an incomplete subscription isn't sent, nor one said to replace itself", () => {
  expect(renewRequest(subscription("x", { p256dh: "p" }))).toBeNull();
  expect(renewRequest(subscription("x"), "https://push.test/x")).not.toHaveProperty("replaces");
});

test("opening the app sends it daily, and at once when it changed", () => {
  const last = { endpoint: "a", at: 1000 };
  expect(renewDue(null, "a", 1000)).toBe(true);
  expect(renewDue(last, "a", 1000 + RENEW_EVERY_MS - 1)).toBe(false);
  expect(renewDue(last, "a", 1000 + RENEW_EVERY_MS)).toBe(true);
  expect(renewDue(last, "b", 1001)).toBe(true);
  expect(renewDue(last, "a", 0)).toBe(true); // the device's clock was set back
});
