// A page's stream and what it does when that is refused, goes quiet or isn't watched (web/src/lib/live-core.ts).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { followWith, type Live, type LiveEnv, type LiveOptions, type StreamEvents } from "../web/src/lib/live-core.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Stream {
  open: boolean;
  on: StreamEvents;
}
let streams: Stream[];
/** The server refuses new streams (full, or 502 while it restarts). */
let refuse: boolean;
let hidden: boolean;
let floating: boolean;
let visibility: () => void;
let live: Live | undefined;

const push = (s: Stream) => s.on.update(JSON.stringify({ n: 1, chart: { lines: [] } }));
const env: LiveEnv = {
  connect(_url, on) {
    const s: Stream = { open: true, on };
    streams.push(s);
    const refused = refuse;
    queueMicrotask(() => {
      if (!s.open) return;
      if (refused) {
        s.open = false;
        on.error(true);
      } else push(s);
    });
    return { close: () => void (s.open = false) };
  },
  hidden: () => hidden,
  floating: () => floating,
  watch: (v) => ((visibility = v), () => (visibility = () => {})),
};
const open = () => streams.filter((s) => s.open).length;

beforeEach(() => {
  streams = [];
  refuse = hidden = floating = false;
});
afterEach(() => live?.stop());

function show(state: "visible" | "hidden") {
  hidden = state === "hidden";
  visibility();
}

function start(opts: LiveOptions = {}, answer: () => unknown = () => ({ n: 100, chart: { lines: [] } })) {
  const seen: number[] = [];
  const log: string[] = [];
  live = followWith<any>(
    env,
    "/api/events",
    {
      ask: async () => (log.push("ask"), answer()),
      update: (v) => seen.push(v.n),
      end: () => log.push("end"),
      gone: () => log.push("gone"),
      lost: () => log.push("lost"),
    },
    { firstRetryMs: 20, maxRetryMs: 40, hiddenMs: 40, silenceMs: 5_000, ...opts },
  );
  return { seen, log };
}

describe("a page's live stream", () => {
  test("refused: gets the data the ordinary way, keeps trying, and streams once there is room", async () => {
    refuse = true;
    const { seen } = start();
    await sleep(130);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every((n) => n === 100)).toBe(true);
    expect(open()).toBe(0);
    refuse = false;
    await sleep(60);
    expect(seen.at(-1)).toBe(1);
    const n = streams.length;
    await sleep(80);
    expect(streams).toHaveLength(n); // no more tries
    expect(open()).toBe(1);
  });

  test("leaves a broken connection to the browser", async () => {
    const { log } = start();
    await sleep(5);
    streams[0]!.on.error(false);
    await sleep(60);
    expect(streams).toHaveLength(1);
    expect(log).toEqual(["lost"]);
  });

  test("a stream gone quiet is replaced", async () => {
    const { log } = start({ silenceMs: 30 });
    await sleep(5);
    expect(log).toEqual([]);
    await sleep(70);
    expect(log[0]).toBe("ask");
    expect(streams.length).toBeGreaterThanOrEqual(2);
    expect(open()).toBeLessThanOrEqual(1);
  });

  test("changes that don't follow from what the page has: it connects again and gets the whole", async () => {
    const { seen, log } = start();
    await sleep(5);
    streams[0]!.on.update(JSON.stringify({ live: "changes", now: 1, t: 1, p: [1] }));
    expect(streams[0]!.open).toBe(false);
    await sleep(40);
    expect(open()).toBe(1);
    expect(log).toEqual(["ask"]);
    expect(seen).toEqual([1, 100, 1]);
  });

  test("stops when the account or link is gone, but not when the server has trouble", async () => {
    refuse = true;
    let status = 500;
    const { log } = start({}, () => {
      throw Object.assign(new Error(), { status });
    });
    await sleep(60);
    expect(log).toContain("lost");
    expect(log).not.toContain("gone");
    status = 401;
    await sleep(60);
    expect(log.at(-1)).toBe("gone");
    const n = streams.length;
    show("visible");
    await sleep(60);
    expect(streams).toHaveLength(n);
  });

  test("the server's goodbye ends it", async () => {
    const { log } = start();
    await sleep(5);
    streams[0]!.on.end();
    await sleep(60);
    expect(log).toEqual(["end"]);
    expect(open()).toBe(0);
  });

  test("gives the stream back in the background after a while, and opens one when seen again", async () => {
    const { log } = start();
    await sleep(5);
    show("hidden");
    await sleep(15);
    show("visible"); // a glance elsewhere: the same stream
    await sleep(60);
    expect(streams).toHaveLength(1);
    expect(open()).toBe(1);
    show("hidden");
    await sleep(100);
    expect(open()).toBe(0);
    expect(log).toEqual([]); // nothing asked meanwhile either
    show("visible");
    expect(open()).toBe(1);
  });

  test("keeps it in the background for an event screen, and for the floating chart until that closes", async () => {
    start({ always: true });
    show("hidden");
    await sleep(90);
    expect(open()).toBe(1);
    live!.stop();

    show("visible");
    floating = true;
    start();
    show("hidden");
    await sleep(100);
    expect(open()).toBe(1);
    floating = false;
    await sleep(60);
    expect(open()).toBe(0);
  });
});
