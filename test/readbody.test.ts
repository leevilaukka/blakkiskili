// Bodies are read only up to their limit, also when nothing says how long they are.

import { afterEach, describe, expect, test } from "bun:test";
import { readBytes, readText } from "../src/lib/readbody.ts";
import { readJsonBody } from "../src/server/http.ts";
import { startWebServer } from "../src/server/server.ts";
import { setup, testConfig } from "./helpers.ts";

const KIB = 1024;

/** A request whose body has no length and never ends; `read` counts the KiB taken from it. */
function endless() {
  const state = { read: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      state.read++;
      c.enqueue(new Uint8Array(KIB).fill(32));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, req: new Request("https://kili.test/", { method: "POST", body }) };
}

describe("readBytes", () => {
  test("stops soon after the limit and cancels the rest", async () => {
    const { state, req } = endless();
    expect(req.headers.get("content-length")).toBeNull();
    expect(await readBytes(req, 4 * KIB)).toBeNull();
    expect(state.read).toBeLessThan(10);
    expect(state.cancelled).toBe(true);
  });

  test("a JSON body without a length is held to its limit too", async () => {
    const { state, req } = endless();
    expect(await readJsonBody(req)).toBeNull();
    expect(state.read).toBeLessThan(10);
  });

  test("a body within the limit comes whole; the limit is in bytes", async () => {
    const of = (body?: string) => new Request("https://kili.test/", { method: "POST", body });
    expect(await readText(of("päivää €"), 100)).toBe("päivää €");
    expect(await readText(of("ä".repeat(50)), 100)).toHaveLength(50);
    expect(await readText(of("ä".repeat(51)), 100)).toBeNull();
    expect(await readBytes(of(), 100)).toEqual(new Uint8Array());
    // characters split between chunks
    const [a, b] = [new Uint8Array([0xc3]), new Uint8Array([0xa4])];
    const split = new ReadableStream({ start: (c) => (c.enqueue(a), c.enqueue(b), c.close()) });
    expect(await readText(new Request("https://kili.test/", { method: "POST", body: split }), 100)).toBe("ä");
  });
});

describe("the real server", () => {
  let stop: (() => Promise<void>) | undefined;
  afterEach(() => stop?.());

  test("answers a chunked body over the limit without reading it all, and goes on serving", async () => {
    const config = { ...testConfig(), web: { enabled: true, origin: "http://localhost", port: 0, distDir: "/nonexistent" } };
    const server = startWebServer({ config, services: setup().services, botUsername: "b" });
    stop = () => server.shutdown();
    const url = `http://localhost:${server.port}/api/client-errors`;
    const headers = { origin: "http://localhost", "x-kili": "1" };
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        if (++sent > 5 * KIB) return c.close(); // 5 MiB, which Bun.serve itself lets through
        c.enqueue(new Uint8Array(KIB).fill(32));
        if (sent % 64 === 0) await Bun.sleep(0);
      },
    });
    const res = await fetch(url, { method: "POST", headers, body });
    expect(res.status).toBe(400);
    const next = await fetch(url, { method: "POST", headers, body: JSON.stringify({ message: "x" }) });
    expect(next.status).toBe(204);
  });
});
