// A page's live data (server-sent events, src/server/sse.ts), kept going whatever happens to the stream.
// The logic, without the browser (test/livepage.test.ts); pages use live.ts.
//
// EventSource reconnects by itself only after a broken connection. Any answer that isn't a stream (the
// server is full, or Cloudflare answers 502 while the bot restarts) closes it for good, so then this
// opens a new one, with growing pauses, and asks for the data the ordinary way at each try meanwhile.
//
// A page left in the background gives its stream back after a while (the server has room for a
// limited number), and has a new one as soon as it is seen again.

import { LiveReader } from "#shared/livewire.ts";
import type { ChartData } from "#shared/api.ts";

export interface LiveHandlers<T> {
  /** The data as JSON from the ordinary route, for when there is no stream. */
  ask: () => Promise<T>;
  update: (view: T) => void;
  /** The server ended the stream: signed out, deleted, removed, or the link was revoked. */
  end: () => void;
  /** An answer of 401 or 404 to `ask`: nothing more comes. */
  gone: (e: unknown) => void;
  /** No stream and no answer either, for now. */
  lost?: (e?: unknown) => void;
}

export interface LiveOptions {
  /** Keeps the stream in the background too (an event screen, which nobody touches). */
  always?: boolean;
  /** Tests make these short. */
  silenceMs?: number;
  hiddenMs?: number;
  staleMs?: number;
  firstRetryMs?: number;
  maxRetryMs?: number;
}

export interface Live {
  /** Opens the stream now if there isn't one (pull to refresh). */
  retry: () => void;
  stop: () => void;
}

export interface StreamEvents {
  update: (json: string) => void;
  end: () => void;
  /** `closed`: for good; otherwise the browser is reconnecting. */
  error: (closed: boolean) => void;
}

/** What the browser does (live.ts). */
export interface LiveEnv {
  connect: (url: string, on: StreamEvents) => { close: () => void };
  hidden: () => boolean;
  /** The floating chart (components/charts/FloatChart.svelte) shows this page's data while the page itself is in the background. */
  floating: () => boolean;
  /** Calls back when the page is hidden or shown, and when the network is back; returns how to stop. */
  watch: (visibility: () => void, online: () => void) => () => void;
}

const isGone = (e: unknown) => [401, 404].includes((e as { status?: number } | null)?.status ?? 0);

export function followWith<T extends { chart: ChartData }>(env: LiveEnv, url: string, on: LiveHandlers<T>, opts: LiveOptions = {}): Live {
  // The server sends the data every 15 s even when nothing changes: three missed is a dead stream.
  const { always = false, silenceMs = 45_000, hiddenMs = 60_000, staleMs = 20_000, firstRetryMs = 2_000, maxRetryMs = 30_000 } = opts;
  let source: { close: () => void } | null = null;
  let stopped = false;
  let failures = 0;
  let lastUpdate = 0;
  let opened = 0;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let hidden: ReturnType<typeof setTimeout> | undefined;

  function close() {
    clearTimeout(silence);
    clearTimeout(retry);
    retry = undefined;
    source?.close();
    source = null;
  }

  function stop() {
    stopped = true;
    close();
    clearTimeout(hidden);
    unwatch();
  }

  function listen() {
    clearTimeout(silence);
    silence = setTimeout(failed, silenceMs);
  }

  function open() {
    close();
    opened = Date.now();
    listen();
    const reader = new LiveReader<T>();
    const s = (source = env.connect(url, {
      update(json) {
        if (s !== source) return;
        const view = reader.read(json);
        if (!view) return failed(); // it doesn't follow from the one before: begin again
        failures = 0;
        lastUpdate = Date.now();
        listen();
        on.update(view);
      },
      end() {
        if (s !== source) return;
        stop();
        on.end();
      },
      error(closed) {
        if (s !== source) return;
        if (closed) failed();
        else on.lost?.();
      },
    }));
  }

  /** The stream was refused or went quiet: ask once now, and open a new one after a pause. */
  function failed() {
    close();
    // Not all at the same moment after a restart: somewhere between half the pause and all of it.
    const pause = Math.min(firstRetryMs * 2 ** failures, maxRetryMs) * (0.5 + Math.random() / 2);
    failures += 1;
    retry = setTimeout(open, pause);
    void ask();
  }

  async function ask() {
    const asked = Date.now();
    try {
      const view = await on.ask();
      // A stream that opened meanwhile has newer data.
      if (!stopped && lastUpdate <= asked) on.update(view);
    } catch (e) {
      if (stopped) return;
      if (!isGone(e)) return on.lost?.(e);
      stop();
      on.gone(e);
    }
  }

  function rest() {
    if (env.floating()) hidden = setTimeout(rest, hiddenMs);
    else close();
  }

  function seen() {
    clearTimeout(hidden);
    if (env.hidden()) {
      if (!always) hidden = setTimeout(rest, hiddenMs);
    } else if (!source || Date.now() - Math.max(lastUpdate, opened) > staleMs) {
      // Given back, being retried, or the phone slept through it.
      open();
    }
  }

  function online() {
    if (!source && (always || !env.hidden())) open();
  }

  const unwatch = env.watch(seen, online);
  open();
  if (env.hidden()) seen(); // opened in a background tab
  return {
    retry: () => {
      if (!stopped && !source) open();
    },
    stop,
  };
}
