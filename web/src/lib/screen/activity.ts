// The Discord Activity's calls (routes/discord). The page runs in Discord's iframe at
// https://<application id>.discordsays.com, which Discord proxies to this site, so the session
// cookie and the screen cookie aren't there: the screen token goes in an Authorization header.
// EventSource can't send headers, so the live updates are read from a fetch body; if Discord's
// proxy holds the stream back, the page polls instead.

import type { ActivityDrinkRequest, ActivityDrinks, ActivityLogged, ActivitySession, ScreenView } from "#shared/api.ts";
import { LiveReader } from "#shared/livewire.ts";
import { ApiError, responseError } from "../api.ts";

/** Exchanges the Embedded App SDK's authorize code for a screen token (src/server/api/discord.ts). */
export async function activitySession(code: string, instanceId: string): Promise<ActivitySession> {
  const res = await fetch("/api/discord/activity", {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json", "x-kili": "1" },
    body: JSON.stringify({ code, instanceId }),
  });
  if (!res.ok) throw await responseError(res);
  return (await res.json()) as ActivitySession;
}

export async function screenWith(token: string): Promise<ScreenView> {
  const res = await fetch("/api/screen", { credentials: "omit", headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw await responseError(res);
  return (await res.json()) as ScreenView;
}

/** The "Lisää juoma" popup's calls (src/server/api/activitydrinks.ts), on the token holder's own account. */
async function drinksCall<T>(token: string, method: "GET" | "POST" | "DELETE", path = "", body?: ActivityDrinkRequest): Promise<T> {
  const res = await fetch(`/api/discord/activity/drinks${path}`, {
    method,
    credentials: "omit",
    headers: {
      authorization: `Bearer ${token}`,
      ...(method === "GET" ? {} : { "x-kili": "1" }),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw await responseError(res);
  return (await res.json()) as T;
}

export const activityDrinks = (token: string) => drinksCall<ActivityDrinks>(token, "GET");
export const activityLog = (token: string, drink: ActivityDrinkRequest) => drinksCall<ActivityLogged>(token, "POST", "", drink);
export const activityUndo = (token: string, drinkId: number) => drinksCall<ActivityDrinks>(token, "DELETE", `/${drinkId}`);

export type WatchStatus = "live" | "reconnecting" | "polling";

export interface WatchHandlers {
  update(view: ScreenView): void;
  /** The token is no longer valid (expired or replaced). */
  end(): void;
  status(status: WatchStatus): void;
}

/** The server sends a comment every 5 s: nothing for this long means the stream is held back. */
const SILENCE_MS = 15_000;
const POLL_MS = 10_000;
const MAX_BACKOFF_MS = 30_000;
/** Streams that fail this many times in a row without an event: poll instead. */
const STREAM_TRIES = 3;

const gone = (e: unknown) => e instanceof ApiError && (e.status === 401 || e.status === 404);
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/**
 * Follows the screen of `token` until stopped (the returned function) or the token stops working.
 * Server-sent events through fetch, reconnecting with backoff; after STREAM_TRIES streams in a row
 * that gave nothing, polling every POLL_MS.
 */
export function watchScreen(token: string, on: WatchHandlers): () => void {
  const stop = new AbortController();
  const { signal } = stop;
  const headers = { authorization: `Bearer ${token}`, accept: "text/event-stream" };

  /** One stream: "end" when the token is gone, otherwise whether it delivered anything. */
  async function stream(): Promise<"end" | "delivered" | "nothing"> {
    const attempt = new AbortController();
    signal.addEventListener("abort", () => attempt.abort(), { once: true });
    let delivered = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silence = () => {
      clearTimeout(timer);
      timer = setTimeout(() => attempt.abort(), SILENCE_MS);
    };
    try {
      silence();
      const res = await fetch("/api/screen/events?chart=changes", { credentials: "omit", headers, signal: attempt.signal, cache: "no-store" });
      if (!res.ok) {
        const e = await responseError(res);
        return gone(e) ? "end" : "nothing";
      }
      if (!res.body) return "nothing";
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      const views = new LiveReader<ScreenView>();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return delivered ? "delivered" : "nothing";
        silence();
        buffer += value.replace(/\r\n?/g, "\n");
        for (let cut = buffer.indexOf("\n\n"); cut >= 0; cut = buffer.indexOf("\n\n")) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          let event = "message";
          const data: string[] = [];
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
          }
          if (event === "end") return "end";
          if (event === "update" && data.length) {
            const view = views.read(data.join("\n"));
            if (!view) return "nothing"; // it doesn't follow from the one before: begin again
            on.update(view);
            on.status("live");
            delivered = true;
          }
        }
      }
    } catch {
      return delivered ? "delivered" : "nothing";
    } finally {
      clearTimeout(timer);
      attempt.abort();
    }
  }

  async function poll() {
    on.status("polling");
    while (!signal.aborted) {
      try {
        on.update(await screenWith(token));
        on.status("polling");
      } catch (e) {
        if (signal.aborted) return;
        if (gone(e)) return on.end();
        on.status("reconnecting");
      }
      await sleep(POLL_MS, signal);
    }
  }

  (async () => {
    // Streams in a row that gave nothing.
    for (let failures = 0; !signal.aborted; ) {
      const result = await stream();
      if (signal.aborted) return;
      if (result === "end") {
        // An "end" can also be a stream cut short: ask once whether the token still works.
        try {
          await screenWith(token);
        } catch (e) {
          if (gone(e) && !signal.aborted) return on.end();
        }
      }
      failures = result === "delivered" ? 0 : failures + 1;
      if (failures >= STREAM_TRIES) return poll();
      on.status("reconnecting");
      await sleep(Math.min(1000 * 2 ** failures, MAX_BACKOFF_MS), signal);
    }
  })();

  return () => stop.abort();
}
