// The history of the usage counts (metrics.ts, `Stats.usage`) from before Prometheus collected them,
// worked out from when accounts, groups and drinks were made. Prints it in the OpenMetrics format,
// which promtool turns into Prometheus's own; deploy/grafana/backfill.sh does all of it (RUNBOOK §14).
//
// Totals only, never who. The database is opened read-only. What has been deleted since isn't in
// them, and an imported drink counts on the day it was drunk. An account counts from when the terms
// were accepted: an import may have set its created_at to the original bot's.
//
// It imports nothing of ours, so that it can also be piped to a container whose image is older:
//   docker compose exec -T kili bun run - --days 365 < src/ops/metricsbackfill.ts

import { Database } from "bun:sqlite";

const DAY_MS = 86_400_000;
/** Prometheus forgets a value after five minutes, so the points can't be further apart. */
export const STEP_MS = 5 * 60_000;
/** Its newest hours are still in its memory, where blocks made elsewhere mustn't reach. */
export const RECENT_MS = 4 * 3_600_000;

export interface BackfillOptions {
  now: number;
  days: number;
  /** As in prometheus.yml: with another value they would be lines of their own beside the live ones. */
  instance: string;
  job: string;
}

/** The lines, metric by metric and each in the order of time, as the format wants. */
export function* backfill(db: Database, { now, days, instance, job }: BackfillOptions): Generator<string> {
  const times = (sql: string) => (db.query(sql).all() as { at: number }[]).map((r) => r.at);
  const accounts = times("SELECT coalesce(accepted_terms_at, created_at) AS at FROM users ORDER BY at");
  const groups = db.query("SELECT kind, created_at AS at FROM groups ORDER BY created_at").all() as { kind: string; at: number }[];
  const drinks = db.query("SELECT user_id AS user, created_at AS at FROM drinks ORDER BY created_at").all() as { user: string; at: number }[];
  const until = Math.floor((now - RECENT_MS) / STEP_MS) * STEP_MS;
  const from = Math.ceil(Math.max(until - days * DAY_MS, accounts[0] ?? Infinity) / STEP_MS) * STEP_MS;

  const line = (name: string, labels: Record<string, string | number>, value: number, at: number) =>
    `${name}{${Object.entries({ instance, job, ...labels }).map(([k, v]) => `${k}="${v}"`).join(",")}} ${value} ${at / 1000}`;
  /** How many of `at` had come by each moment. */
  function* total(name: string, labels: Record<string, string>, at: number[]) {
    let n = 0;
    for (let t = from; t <= until; t += STEP_MS) {
      while (n < at.length && at[n]! <= t) n += 1;
      yield line(name, labels, n, t);
    }
  }
  /** The drinks of the `within` days before each moment, or how many accounts had them. */
  function* recent(name: string, within: number, what: "drinks" | "accounts") {
    const drunk = new Map<string, number>();
    let first = 0;
    let end = 0;
    for (let t = from; t <= until; t += STEP_MS) {
      for (; end < drinks.length && drinks[end]!.at <= t; end += 1) drunk.set(drinks[end]!.user, (drunk.get(drinks[end]!.user) ?? 0) + 1);
      for (; first < end && drinks[first]!.at <= t - within * DAY_MS; first += 1) {
        const left = drunk.get(drinks[first]!.user)! - 1;
        if (left) drunk.set(drinks[first]!.user, left);
        else drunk.delete(drinks[first]!.user);
      }
      yield line(name, { days: within }, what === "drinks" ? end - first : drunk.size, t);
    }
  }
  const type = (name: string) => `# TYPE ${name} gauge`;

  yield type("kili_accounts");
  yield* total("kili_accounts", {}, accounts);
  yield type("kili_groups");
  for (const kind of ["telegram", "discord", "web"]) yield* total("kili_groups", { kind }, groups.filter((g) => g.kind === kind).map((g) => g.at));
  yield type("kili_drinks");
  yield* total("kili_drinks", {}, drinks.map((d) => d.at));
  yield type("kili_recent_drinks");
  for (const within of [1, 7, 30]) yield* recent("kili_recent_drinks", within, "drinks");
  yield type("kili_active_accounts");
  for (const within of [1, 7, 14, 30]) yield* recent("kili_active_accounts", within, "accounts");
  yield "# EOF";
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string, otherwise: string) => (args.includes(`--${name}`) ? (args[args.indexOf(`--${name}`) + 1] ?? "") : otherwise);
  const days = Number(option("days", "365"));
  const [instance, job] = [option("instance", "100.64.143.114:9464"), option("job", "blakkiskili")];
  if (!(days > 0) || !/^[\w.:-]+$/.test(instance) || !/^[\w.:-]+$/.test(job)) {
    console.error("Usage: metricsbackfill.ts [--days 365] [--instance host:port] [--job name]");
    process.exit(2);
  }
  const db = new Database(process.env.DB_PATH ?? "./data/kili.sqlite", { readonly: true });
  // Written a piece at a time, and waited for: a year of it is over 100 MB, more than the container has room for.
  let piece: string[] = [];
  const write = () => Bun.write(Bun.stdout, `${piece.splice(0).join("\n")}\n`);
  for (const l of backfill(db, { now: Date.now(), days, instance, job })) if (piece.push(l) >= 10_000) await write();
  if (piece.length) await write();
  db.close();
}
