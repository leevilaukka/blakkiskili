// The client's endpoint table (shared/endpoints.ts) against the server's real routes: a path or
// method that is in the table but not served fails here, instead of as a 404 in the browser.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createWebApp } from "../src/server/app.ts";
import { confirmRequest, logDrinkRequest, subscribeRequest } from "../src/server/schemas.ts";
import { setup } from "./helpers.ts";

const tableKeys = [...readFileSync(new URL("../shared/endpoints.ts", import.meta.url), "utf8").matchAll(/^ {2}"((?:GET|POST|PUT|PATCH|DELETE) \/api\/[^"]+)":/gm)].map((m) => m[1]!);
const shape = (path: string) => path.replace(/:\w+/g, ":");

/** Registered only for the sign-in methods that are configured (api/logins.ts), so not in a bare test app. */
const ONLY_WITH_PROVIDER = new Set(["POST /api/auth/:platform/:action"]);

describe("endpoint table", () => {
  const app = createWebApp({ services: setup().services, botToken: "1:x", botUsername: "kili_bot", origin: "https://kili.test", docs: {} as never, auth: { passkeys: true, local: false } });
  const served = new Map(Object.entries(app.routes).map(([path, methods]) => [shape(path), Object.keys(methods)]));

  test("it was read", () => expect(tableKeys.length).toBeGreaterThan(80));

  test("every endpoint in it is served, with that method", () => {
    const missing = tableKeys.filter((key) => {
      if (ONLY_WITH_PROVIDER.has(key)) return false;
      const [method, path] = key.split(" ") as [string, string];
      return !served.get(shape(path))?.includes(method);
    });
    expect(missing).toEqual([]);
  });
});

describe("body schemas", () => {
  test("a drink request", () => {
    const s = logDrinkRequest;
    expect(s.safeParse({ kind: "custom", cl: 4, percent: 40 }).success).toBe(true);
    expect(s.safeParse({ kind: "repeat", key: "abcdefghijklmnop" }).success).toBe(true);
    expect(s.safeParse({ kind: "custom", cl: "4", percent: 40 }).success).toBe(false);
    expect(s.safeParse({ kind: "nothing" }).success).toBe(false);
    expect(s.safeParse({ kind: "repeat", key: "short" }).success).toBe(false);
  });

  test("a push subscription needs a known push service", () => {
    const s = subscribeRequest;
    expect(s.safeParse({ endpoint: "https://evil.example/x", keys: { p256dh: "a", auth: "b" } }).success).toBe(false);
    expect(s.safeParse({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "a" } }).success).toBe(false);
    expect(s.safeParse({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "a", auth: "b" } }).success).toBe(true);
  });

  test("a confirmation must be exactly true", () => {
    const s = confirmRequest;
    expect(s.safeParse({ confirm: true }).success).toBe(true);
    expect(s.safeParse({ confirm: "true" }).success).toBe(false);
    expect(s.safeParse({}).success).toBe(false);
  });
});
