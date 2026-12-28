// What the website's API has been doing, as counts: one line in the log every ten minutes, and a
// message to the admins when it looks like a client gone wrong (on 2026-12-17 one page sent a
// waiting drink about a thousand times in seven seconds). RUNBOOK §6 says how to read it.
//
// Only a route's pattern ("POST /api/drinks"), the answer's status and how long it took are ever
// counted: no account, address, id or anything of a request's or an answer's content.

export interface TrafficOptions {
  /** Answers slower than this are counted as slow. */
  slowMs?: number;
  /** This many refusals of one route's requests (429) in one period are worth a message. */
  floodAt?: number;
}

interface Route {
  statuses: Map<number, number>;
  slow: number;
  maxMs: number;
}

export interface TrafficSummary {
  requests: number;
  /** Per route, its answers by status: WATCHED routes, and any with a refusal, an error or a slow answer. */
  routes: Record<string, Record<string, number>>;
  slow: Record<string, { count: number; maxMs: number }>;
}

/**
 * Shown even when all went well, as what is normal tells what isn't: a drink's 200 is one sent again
 * under the same key (201 a new one, 410 one taken back meanwhile), and a new stream is a page
 * opening or reconnecting.
 */
const WATCHED = /^(?:POST \/api\/drinks|DELETE \/api\/drinks\/key\/:key|GET \/api\/(?:.*\/)?events)$/;

export class Traffic {
  private routes = new Map<string, Route>();
  /** Answers by route and status since the start: `take()` leaves these. */
  private readonly all = new Map<string, Map<number, number>>();
  private readonly slowMs: number;
  private readonly floodAt: number;

  constructor(opts: TrafficOptions = {}) {
    this.slowMs = opts.slowMs ?? 500;
    this.floodAt = opts.floodAt ?? 300;
  }

  /** One answered request. `route` is its pattern, never its address. */
  answered(route: string, status: number, ms: number): void {
    let r = this.routes.get(route);
    if (!r) this.routes.set(route, (r = { statuses: new Map(), slow: 0, maxMs: 0 }));
    r.statuses.set(status, (r.statuses.get(status) ?? 0) + 1);
    if (ms >= this.slowMs) r.slow += 1;
    r.maxMs = Math.max(r.maxMs, ms);
    let total = this.all.get(route);
    if (!total) this.all.set(route, (total = new Map()));
    total.set(status, (total.get(status) ?? 0) + 1);
  }

  /** Every route's answers by status since the start, for metrics.ts. */
  totals(): { route: string; status: number; n: number }[] {
    return [...this.all].flatMap(([route, statuses]) => [...statuses].map(([status, n]) => ({ route, status, n })));
  }

  /** The counts since the last time, which start again from zero; null when nothing was asked. `floods` are the routes over `floodAt`. */
  take(): { summary: TrafficSummary; floods: { route: string; refused: number }[] } | null {
    const taken = this.peek();
    this.routes = new Map();
    return taken;
  }

  /** The same without starting again. */
  peek(): ReturnType<Traffic["take"]> {
    const { routes } = this;
    if (routes.size === 0) return null;
    const summary: TrafficSummary = { requests: 0, routes: {}, slow: {} };
    const floods: { route: string; refused: number }[] = [];
    for (const [name, r] of [...routes].sort(([a], [b]) => (a < b ? -1 : 1))) {
      for (const n of r.statuses.values()) summary.requests += n;
      if (r.slow > 0) summary.slow[name] = { count: r.slow, maxMs: Math.round(r.maxMs) };
      if (r.slow > 0 || WATCHED.test(name) || [...r.statuses.keys()].some((s) => s >= 400)) summary.routes[name] = Object.fromEntries(r.statuses);
      const refused = r.statuses.get(429) ?? 0;
      if (refused >= this.floodAt) floods.push({ route: name, refused });
    }
    return { summary, floods };
  }
}
