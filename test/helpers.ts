import type { Database } from "bun:sqlite";
import { loadConfig, type Config } from "../src/config.ts";
import { openDatabase } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";
import { createServices } from "../src/services/index.ts";
import type { Announcement } from "../src/announcements.ts";
import type { Products } from "../src/services/products.ts";
import type { Barcodes } from "../src/services/barcodes.ts";
import { createWebApp, type WebAppOptions } from "../src/server/app.ts";
import { serveWebApp } from "../src/server/server.ts";

export const TEST_SECRET = "test-secret-test-secret-test-secret-123";

/** Services on a fresh in-memory database with a controllable clock. */
export function setup(start = Date.parse("2026-11-06T20:00:00Z"), announcements: Announcement[] = [], products?: Products, barcodes?: Barcodes, groupEvents = false) {
  const clock = { now: start };
  const crypto = createCrypto(TEST_SECRET);
  const db = openDatabase(":memory:", crypto);
  const services = createServices({ db, crypto, now: () => clock.now }, { announcements, products, barcodes, groupEvents });
  return { db, crypto, services, clock };
}

/**
 * Counts the statements run on `db` from here on, through `db.query` as the services use it.
 * `during(work)` gives how many `work` ran. Their number is what must not grow with the data.
 * `rowsDuring(work)`: the rows they gave to JavaScript: `read` in all, and `held`, those that came
 * as whole lists (`iterate` reads its rows too, but holds one at a time).
 */
export function countQueries(db: Database) {
  let n = 0;
  let read = 0;
  let held = 0;
  let counting = false; // only in rowsDuring: counting one row at a time would slow what is being timed
  function* counted(rows: Iterable<unknown>) {
    for (const row of rows) {
      read += 1;
      yield row;
    }
  }
  const query = db.query.bind(db);
  db.query = ((sql: string) => {
    const statement = query(sql);
    return new Proxy(statement, {
      get(target, name) {
        const value = Reflect.get(target, name, target) as unknown;
        if (typeof value !== "function") return value;
        const runs = name === "get" || name === "all" || name === "run" || name === "values" || name === "iterate";
        return (...args: unknown[]) => {
          if (runs) n += 1;
          const result = (value as (...a: unknown[]) => unknown).apply(target, args);
          if (!counting || !runs || name === "run") return result;
          if (name === "iterate") {
            held += 1;
            return counted(result as Iterable<unknown>);
          }
          const rows = Array.isArray(result) ? result.length : result ? 1 : 0;
          read += rows;
          held += rows;
          return result;
        };
      },
    });
  }) as typeof db.query;
  return {
    during(work: () => unknown): number {
      const before = n;
      work();
      return n - before;
    },
    rowsDuring(work: () => unknown): { read: number; held: number } {
      [read, held, counting] = [0, 0, true];
      try {
        work();
      } finally {
        counting = false;
      }
      return { read, held };
    },
  };
}

/** A Telegram login, as passed to accounts.register and identities. */
export const tg = (id: number) => ({ platform: "telegram", platformUserId: id }) as const;

/**
 * The web API on a real server (Bun.serve's router needs one), called like a function:
 * `app(new Request("https://kili.test/api/me"), ip)`. Only the path is used from the URL; `ip`
 * arrives as CF-Connecting-IP, as from the Cloudflare Tunnel. close() stops the server.
 */
export function serveTestApp(opts: WebAppOptions) {
  const app = createWebApp(opts);
  const server = serveWebApp(app, { port: 0 });
  const call = async (req: Request, ip = "1.2.3.4") => {
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    headers.set("cf-connecting-ip", ip);
    // As bytes: a text round trip would mangle a binary body (an imported zip).
    const body = req.body && req.method !== "GET" && req.method !== "HEAD" ? await req.bytes() : undefined;
    return fetch(`http://127.0.0.1:${server.port}${url.pathname}${url.search}`, { method: req.method, headers, body, redirect: "manual" });
  };
  return Object.assign(call, {
    viewers: app.viewers,
    port: server.port,
    close() {
      app.close();
      void server.stop(true);
    },
  });
}

/**
 * The variables that turn the Discord bot on. Bun loads a developer's .env into tests too: a dev
 * bot's settings there must not switch it on (and its checks) in tests that load the config.
 */
export const DISCORD_BOT_ENV = ["DISCORD_BOT_TOKEN", "DISCORD_PUBLIC_KEY", "DISCORD_ACTIVITY"] as const;

/** A full Config without needing a .env (CI has none): the required variables are set only while it loads. */
export function testConfig(): Config {
  const saved = { ...process.env };
  process.env.BOT_TOKEN ??= "1:x";
  process.env.APP_SECRET ??= "x".repeat(32);
  for (const k of DISCORD_BOT_ENV) delete process.env[k];
  try {
    return loadConfig();
  } finally {
    process.env = saved;
  }
}
