// Leaving for a provider's page and coming back with the browser's back button: the browser may show the page
// as it was left (its back/forward cache), so what waited for it to go has to be let go
// (web/src/lib/auth/logins.ts). /login stayed on "Kirjaudutaan…" until 2026-12-28.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { hasSvelte, LIB, useSvelteModules } from "./support/sveltemodules.ts";

const NAMES = ["window", "location", "fetch"] as const;
const before = NAMES.map((n) => Object.getOwnPropertyDescriptor(globalThis, n));
const shown = (persisted: boolean) => Object.assign(new Event("pageshow"), { persisted });

describe.skipIf(!hasSvelte)("leaving for a provider's page", () => {
  const page = { origin: "https://kili.test", href: "https://kili.test/login" };
  const win = new EventTarget();
  beforeAll(async () => {
    const set = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set("window", win);
    set("location", page);
    set("fetch", async () => Response.json({ url: "https://discord.test/authorize" }));
    await useSvelteModules();
  });
  afterAll(() => NAMES.forEach((n, i) => (before[i] ? Object.defineProperty(globalThis, n, before[i]) : delete (globalThis as Record<string, unknown>)[n])));

  test("ends only when the page is shown again as it was left", async () => {
    const { goToProvider } = (await import(join(LIB, "auth/logins.ts"))) as { goToProvider(p: "discord", purpose: "login"): Promise<void> };
    let over = false;
    const leaving = goToProvider("discord", "login").then(() => (over = true));
    await Bun.sleep(5);
    expect(page.href).toBe("https://discord.test/authorize");
    win.dispatchEvent(shown(false)); // a page's own first pageshow
    await Bun.sleep(5);
    expect(over).toBe(false);
    win.dispatchEvent(shown(true));
    await leaving;
    expect(over).toBe(true);
  });
});
