import { groupMemberName, GROUP_LOGINS, GROUP_NAMES, type GroupNameRow } from "./groups.ts";
import { DAY_MS, HOUR_MS } from "../lib/units.ts";
import { distribution } from "../lib/distribution.ts";
import { TIME_ZONE } from "../lib/format.ts";
import { bucketOf, trendBuckets, trendStep, type Buckets } from "../lib/trends.ts";
import { drinkName } from "../lib/recap.ts";
import type { AdminApiUsage, AdminAppUsage, AdminGroupKind, AdminLocaleCounts, AdminLocalAccounts, AdminLoginMethod, AdminFeatureUsage, AdminSignupSource, AdminTopDrink, AdminTrends, AdminView, AppInstallEvent, AppInstallMethod, AppInstallSource, SignupMethod, SignupSource, YearReviewEvent } from "../../shared/api.ts";
import { SPEED_DEVICES, SPEED_METRICS, SPEED_OVER, SPEED_PAGES, SPEED_STEPS, speedStep, type AdminPageSpeed, type PageSpeedRequest } from "../../shared/pagespeed.ts";
import { JOINED_AT } from "./growth.ts";
import type { Deps } from "./index.ts";

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const hourFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

/** The calendar date in `TIME_ZONE` (Helsinki) for a timestamp, as "YYYY-MM-DD". */
function dayKey(ms: number): string {
  const out: Record<string, string> = {};
  for (const part of dayFormat.formatToParts(new Date(ms))) out[part.type] = part.value;
  return `${out.year}-${out.month}-${out.day}`;
}

/** The hour in `TIME_ZONE` (Helsinki) for a timestamp, as "YYYY-MM-DDTHH". */
function hourKey(ms: number): string {
  const out: Record<string, string> = {};
  for (const part of hourFormat.formatToParts(new Date(ms))) out[part.type] = part.value;
  return `${out.year}-${out.month}-${out.day}T${out.hour}`;
}

/** When a row was made: for an account, when it joined here. */
const madeAt = (table: "drinks" | "users" | "groups") => (table === "users" ? JOINED_AT : "created_at");

export interface TopEntry {
  name: string;
  value: number; // drink count, or grams of alcohol
}

/**
 * A drink name is listed among the most logged only once this many accounts have logged it:
 * descriptions are free text, and a name one person typed could say who they are. The privacy
 * texts say "three" (src/strings.ts, strings.en.ts): change them with it.
 */
export const TOP_DRINK_MIN_ACCOUNTS = 3;
export const TOP_DRINKS_SHOWN = 20;

export type Feature = "search" | "barcode";
export type Surface = "telegram" | "discord" | "web" | "inline";
export type FeatureUsage = AdminFeatureUsage;

const yearReviewTable = (group: boolean) => (group ? "group_year_review_usage" : "year_review_usage");

export class Stats {
  constructor(private readonly deps: Deps) {}

  /** Accounts per bot language; "none" is an account that has not chosen one (the platform's language decides). */
  private usersByLocale(): AdminLocaleCounts {
    const out: AdminLocaleCounts = { fi: 0, en: 0, sv: 0, none: 0 };
    const rows = this.deps.db.query("SELECT locale, count(*) AS n FROM users GROUP BY locale").all() as { locale: string | null; n: number }[];
    for (const r of rows) out[r.locale === "fi" || r.locale === "en" || r.locale === "sv" ? r.locale : "none"] += r.n;
    return out;
  }

  /** Accounts per sign-in method, the most common first (an account has at most one login per platform). */
  private loginMethods(): AdminLoginMethod[] {
    return this.deps.db
      .query(
        `SELECT i.platform, count(*) AS count,
                SUM(NOT EXISTS (SELECT 1 FROM identities o WHERE o.account_id = i.account_id AND o.id <> i.id)) AS only,
                SUM(EXISTS (SELECT 1 FROM web_sessions w WHERE w.account_id = i.account_id AND w.identity_id = i.id AND w.last_seen_at > ?)) AS web30
         FROM identities i GROUP BY i.platform ORDER BY count DESC, i.platform`,
      )
      .all(this.deps.now() - 30 * DAY_MS) as AdminLoginMethod[];
  }

  /** Increment the anonymous lifetime total for one recognized bot command. */
  recordCommand(command: string): void {
    this.deps.db
      .query(
        `INSERT INTO command_usage (command, uses) VALUES (?, 1)
         ON CONFLICT(command) DO UPDATE SET uses = uses + 1`,
      )
      .run(command);
  }

  /**
   * Count one use of an Alkometriikka feature today (Helsinki date). Only the feature, where it
   * was used and what came of it are kept: never who, the query or the barcode.
   */
  recordFeature(feature: Feature, surface: Surface, outcome: string): void {
    this.deps.db
      .query(
        `INSERT INTO feature_usage (day, feature, surface, outcome, uses) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(day, feature, surface, outcome) DO UPDATE SET uses = uses + 1`,
      )
      .run(dayKey(this.deps.now()), feature, surface, outcome);
  }

  /** Feature use per feature, surface and outcome over the last 30 days and all time. */
  featureUsage(days = 30): FeatureUsage {
    const today = Date.parse(`${dayKey(this.deps.now())}T00:00:00Z`);
    const dayAt = (i: number) => new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    const first = dayAt(0);
    const first7 = dayAt(days - 7);
    const rows = this.deps.db
      .query(
        `SELECT feature, surface, outcome,
                SUM(uses) AS total,
                SUM(CASE WHEN day >= ? THEN uses ELSE 0 END) AS last30,
                SUM(CASE WHEN day >= ? THEN uses ELSE 0 END) AS last7
         FROM feature_usage GROUP BY feature, surface, outcome ORDER BY total DESC`,
      )
      .all(first, first7) as { feature: Feature; surface: Surface; outcome: string; total: number; last30: number; last7: number }[];
    return { rows: rows.map((r) => ({ ...r })) };
  }

  /** /api/v1's requests not yet in the database, by "day outcome route". */
  private apiRequests = new Map<string, number>();

  /**
   * Count one answered request of a personal token to /api/v1 today (Helsinki date): its route's
   * pattern ("GET /drinks") and whether it was done, never whose. Kept in memory until
   * `flushApiUsage`, as a script's reads mustn't each write to the database.
   */
  recordApiRequest(route: string, ok: boolean): void {
    const key = `${dayKey(this.deps.now())} ${ok ? "ok" : "refused"} ${route}`;
    this.apiRequests.set(key, (this.apiRequests.get(key) ?? 0) + 1);
  }

  /** Every ten minutes and before the database closes (src/index.ts). */
  flushApiUsage(): void {
    if (this.apiRequests.size === 0) return;
    const counted = this.apiRequests;
    const add = this.deps.db.query(
      `INSERT INTO api_usage (day, outcome, route, uses) VALUES (?, ?, ?, ?)
       ON CONFLICT(day, route, outcome) DO UPDATE SET uses = uses + excluded.uses`,
    );
    this.deps.db.transaction(() => {
      for (const [key, uses] of counted) {
        const [day, outcome, ...route] = key.split(" ");
        add.run(day!, outcome!, route.join(" "), uses);
      }
    })();
    this.apiRequests = new Map();
  }

  /** The API's use per route over the last 7 and 30 days and all time, and how many accounts have used a token. */
  apiUsage(days = 30): AdminApiUsage {
    this.flushApiUsage();
    const now = this.deps.now();
    const accounts = (since: number) =>
      (this.deps.db.query("SELECT count(DISTINCT account_id) AS n FROM api_tokens WHERE last_used_at > ?").get(since) as { n: number }).n;
    const today = Date.parse(`${dayKey(now)}T00:00:00Z`);
    const dayAt = (i: number) => new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    const rows = this.deps.db
      .query(
        `SELECT route,
                SUM(uses) AS total,
                SUM(CASE WHEN day >= ?1 THEN uses ELSE 0 END) AS last30,
                SUM(CASE WHEN day >= ?2 THEN uses ELSE 0 END) AS last7,
                SUM(CASE WHEN day >= ?1 AND outcome = 'refused' THEN uses ELSE 0 END) AS refused30
         FROM api_usage GROUP BY route ORDER BY last30 DESC, total DESC, route`,
      )
      .all(dayAt(0), dayAt(days - 7)) as AdminApiUsage["rows"];
    return {
      tokens: (this.deps.db.query("SELECT count(*) AS n FROM api_tokens WHERE expires_at > ?").get(now) as { n: number }).n,
      active1: accounts(now - DAY_MS),
      active7: accounts(now - 7 * DAY_MS),
      active30: accounts(now - 30 * DAY_MS),
      rows,
    };
  }

  /**
   * Count one event of the site's install prompt today (Helsinki date): only what happened, where
   * and how, never who.
   */
  recordAppInstall(event: AppInstallEvent, source: AppInstallSource, method: AppInstallMethod): void {
    this.deps.db
      .query(
        `INSERT INTO app_install_usage (day, event, source, method, uses) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(day, event, source, method) DO UPDATE SET uses = uses + 1`,
      )
      .run(dayKey(this.deps.now()), event, source, method);
  }

  /** Count one page load's measured numbers today (Helsinki date), each in its step: never the numbers themselves, or whose. */
  recordPageSpeed(load: PageSpeedRequest): void {
    const add = this.deps.db.query(
      `INSERT INTO page_speed_usage (day, page, device, metric, step, uses) VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT(day, page, device, metric, step) DO UPDATE SET uses = uses + 1`,
    );
    const day = dayKey(this.deps.now());
    this.deps.db.transaction(() => {
      for (const metric of SPEED_METRICS) {
        const value = load[metric];
        if (value !== undefined) add.run(day, load.page, load.device, metric, speedStep(metric, value));
      }
    })();
  }

  /** The loading times of the last `days` days, in the pages', windows' and metrics' own order. */
  pageSpeed(days = 30): AdminPageSpeed[] {
    const since = new Date(Date.parse(`${dayKey(this.deps.now())}T00:00:00Z`) - (days - 1) * DAY_MS).toISOString().slice(0, 10);
    const rows = this.deps.db
      .query("SELECT page, device, metric, step, SUM(uses) AS uses FROM page_speed_usage WHERE day >= ? GROUP BY page, device, metric, step ORDER BY step")
      .all(since) as { page: string; device: string; metric: string; step: number; uses: number }[];
    return SPEED_PAGES.flatMap((page) =>
      SPEED_DEVICES.flatMap((device) =>
        SPEED_METRICS.flatMap((metric): AdminPageSpeed[] => {
          const steps = rows.filter((r) => r.page === page && r.device === device && r.metric === metric);
          const uses = steps.reduce((sum, r) => sum + r.uses, 0);
          if (!uses) return [];
          let below = 0;
          const at = steps.find((r) => (below += r.uses) >= uses * 0.75)!.step;
          const good = steps.filter((r) => r.step <= SPEED_STEPS[metric].good).reduce((sum, r) => sum + r.uses, 0) / uses;
          return [{ page, device, metric, uses, p75: at === SPEED_OVER ? null : at, good }];
        }),
      ),
    );
  }

  /**
   * The installed app: distinct accounts whose sessions were opened as the app (now, and within
   * 1, 7 and 30 days; a session's mark goes with it), and the install prompt's counts.
   */
  appUsage(days = 30): AdminAppUsage {
    const now = this.deps.now();
    const accounts = (since: number) =>
      (
        this.deps.db
          .query("SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE app_seen_at > ? AND expires_at > ?")
          .get(since, now) as { n: number }
      ).n;
    const today = Date.parse(`${dayKey(now)}T00:00:00Z`);
    const dayAt = (i: number) => new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    const rows = this.deps.db
      .query(
        `SELECT event, source, method,
                SUM(uses) AS total,
                SUM(CASE WHEN day >= ? THEN uses ELSE 0 END) AS last30,
                SUM(CASE WHEN day >= ? THEN uses ELSE 0 END) AS last7
         FROM app_install_usage GROUP BY event, source, method ORDER BY total DESC`,
      )
      .all(dayAt(0), dayAt(days - 7)) as AdminAppUsage["rows"];
    return {
      accounts: accounts(0),
      active1: accounts(now - DAY_MS),
      active7: accounts(now - 7 * DAY_MS),
      active30: accounts(now - 30 * DAY_MS),
      rows: rows.map((r) => ({ ...r })),
    };
  }

  /** Count one visit through a known link, or one local account begun after it, today (Helsinki date): never who. */
  recordSignupSource(source: SignupSource, event: "visit" | "local"): void {
    this.countSignupSource(source, event, "");
  }

  /** Count one new account made after coming through a known link, and how it was made: never which account. */
  recordSourcedAccount(source: SignupSource, method: SignupMethod): void {
    this.countSignupSource(source, "account", method);
  }

  private countSignupSource(source: SignupSource, event: string, method: string): void {
    this.deps.db
      .query(
        `INSERT INTO signup_source_usage (day, source, event, method, uses) VALUES (?, ?, ?, ?, 1)
         ON CONFLICT(day, source, event, method) DO UPDATE SET uses = uses + 1`,
      )
      .run(dayKey(this.deps.now()), source, event, method);
  }

  /** Visits and new accounts per source, over the last 30 days and all time; the most visited first. */
  signupSources(days = 30): AdminSignupSource[] {
    const today = Date.parse(`${dayKey(this.deps.now())}T00:00:00Z`);
    const first = new Date(today - (days - 1) * DAY_MS).toISOString().slice(0, 10);
    const rows = this.deps.db
      .query(
        `SELECT source, event, method,
                SUM(uses) AS total,
                SUM(CASE WHEN day >= ? THEN uses ELSE 0 END) AS last30
         FROM signup_source_usage GROUP BY source, event, method ORDER BY total DESC, method`,
      )
      .all(first) as { source: string; event: string; method: string; total: number; last30: number }[];
    const sum = (source: string, event: string) =>
      rows.filter((r) => r.source === source && r.event === event).reduce((s, r) => ({ last30: s.last30 + r.last30, total: s.total + r.total }), { last30: 0, total: 0 });
    return [...new Set(rows.map((r) => r.source))]
      .map((source) => ({
        source,
        visits: sum(source, "visit"),
        accounts: sum(source, "account"),
        local: sum(source, "local"),
        methods: rows.filter((r) => r.source === source && r.event === "account").map(({ method, last30, total }) => ({ method, last30, total })),
      }))
      .sort((a, b) => b.visits.total - a.visits.total);
  }

  /** Count one local account begun, used today or moved to an account (Helsinki date): never who. */
  recordLocalAccount(event: "started" | "used" | "moved"): void {
    this.deps.db
      .query("INSERT INTO local_account_usage (day, event, uses) VALUES (?, ?, 1) ON CONFLICT(day, event) DO UPDATE SET uses = uses + 1")
      .run(dayKey(this.deps.now()), event);
  }

  /** Local accounts begun and moved, and each of the last `days` days. */
  localAccounts(days = 30): AdminLocalAccounts {
    const today = Date.parse(`${dayKey(this.deps.now())}T00:00:00Z`);
    const rows = this.deps.db.query("SELECT day, event, uses FROM local_account_usage").all() as { day: string; event: string; uses: number }[];
    const daily = Array.from({ length: days }, (_, i) => {
      const day = new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
      const uses = (event: string) => rows.find((r) => r.day === day && r.event === event)?.uses ?? 0;
      return { day, started: uses("started"), used: uses("used"), moved: uses("moved") };
    });
    const sum = (event: "started" | "moved") => ({
      last30: daily.reduce((n, d) => n + d[event], 0),
      total: rows.filter((r) => r.event === event).reduce((n, r) => n + r.uses, 0),
    });
    return { started: sum("started"), moved: sum("moved"), daily };
  }

  /** Count one year review event today (Helsinki date): the year, what happened and whether it was a group's review, never who or which group. */
  recordYearReview(year: number, event: YearReviewEvent, group = false): void {
    this.deps.db
      .query(
        `INSERT INTO ${yearReviewTable(group)} (year, day, event, uses) VALUES (?, ?, ?, 1)
         ON CONFLICT(year, day, event) DO UPDATE SET uses = uses + 1`,
      )
      .run(year, dayKey(this.deps.now()), event);
  }

  /** The year review's totals per year reviewed, newest first: people's own, or the groups'. */
  yearReviewUsage(group = false): AdminView["yearReview"] {
    return this.deps.db
      .query(
        `SELECT year,
                SUM(CASE WHEN event = 'opened' THEN uses ELSE 0 END) AS opened,
                SUM(CASE WHEN event = 'finished' THEN uses ELSE 0 END) AS finished,
                SUM(CASE WHEN event = 'shared' THEN uses ELSE 0 END) AS shared
         FROM ${yearReviewTable(group)} GROUP BY year ORDER BY year DESC`,
      )
      .all() as AdminView["yearReview"];
  }

  /** Lifetime command totals since command tracking was introduced. */
  commandUsage() {
    return this.deps.db
      .query("SELECT command AS name, uses AS count FROM command_usage ORDER BY uses DESC, command ASC")
      .all() as { name: string; count: number }[];
  }

  private top(rows: (GroupNameRow & { value: number })[]): TopEntry[] {
    return rows.map((r) => ({ name: groupMemberName(this.deps.crypto, r), value: r.value }));
  }

  /** Group totals and top 10 for `days` back (or the group's whole history). */
  group(chatId: number, metric: "count" | "grams", days?: number) {
    return this.groupById(this.deps.crypto.groupKey(chatId), metric, days);
  }

  /** As group(), by group id (a Discord server's group). */
  groupById(groupId: string, metric: "count" | "grams", days?: number) {
    const now = this.deps.now();
    const since = days ? now - days * DAY_MS : 0;
    const valueExpr = metric === "count" ? "count(*)" : "sum(d.alcohol_mg) / 1000.0";

    const top = this.top(
      this.deps.db
        .query(
          `SELECT ${GROUP_NAMES}, ${valueExpr} AS value
           FROM group_members m JOIN users u ON u.id = m.user_id
           ${GROUP_LOGINS}
           JOIN drinks d ON d.user_id = u.id AND d.created_at > ?
           WHERE m.group_id = ?
           GROUP BY u.id ORDER BY value DESC LIMIT 10`,
        )
        .all(since, groupId) as (GroupNameRow & { value: number })[],
    );
    const total = this.deps.db
      .query(
        `SELECT coalesce(sum(d.alcohol_mg), 0) AS mg, min(d.created_at) AS first
         FROM group_members m JOIN drinks d ON d.user_id = m.user_id AND d.created_at > ?
         WHERE m.group_id = ?`,
      )
      .get(since, groupId) as { mg: number; first: number | null };
    const global = this.deps.db
      .query("SELECT count(*) AS count, coalesce(sum(alcohol_mg), 0) AS mg FROM drinks")
      .get() as { count: number; mg: number };

    const dayCount = Math.max(1, days ?? Math.ceil((now - (total.first ?? now)) / DAY_MS));
    return { top, grams: total.mg / 1000, dayCount, globalCount: global.count, globalGrams: global.mg / 1000 };
  }

  /** The website's numbers for its admin page. */
  web() {
    const now = this.deps.now();
    const one = (sql: string, ...params: number[]) =>
      (this.deps.db.query(sql).get(...params) as { n: number }).n;
    return {
      sessions: one("SELECT count(*) AS n FROM web_sessions WHERE expires_at > ?", now),
      accounts: one("SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE expires_at > ?", now),
      activeAccounts1: one("SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE last_seen_at > ?", now - DAY_MS),
      activeAccounts7: one("SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE last_seen_at > ?", now - 7 * DAY_MS),
      activeAccounts30: one("SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE last_seen_at > ?", now - 30 * DAY_MS),
      sessions7: one("SELECT count(*) AS n FROM web_sessions WHERE created_at > ?", now - 7 * DAY_MS),
      sessions30: one("SELECT count(*) AS n FROM web_sessions WHERE created_at > ?", now - 30 * DAY_MS),
      webGroups: one("SELECT count(*) AS n FROM groups WHERE kind = 'web'"),
      webGroups30: one("SELECT count(*) AS n FROM groups WHERE kind = 'web' AND created_at > ?", now - 30 * DAY_MS),
      screenLinks: one("SELECT count(*) AS n FROM screen_tokens WHERE expires_at > ?", now),
      screenLinks30: one("SELECT count(*) AS n FROM screen_tokens WHERE created_at > ?", now - 30 * DAY_MS),
      activeJams: one("SELECT count(*) AS n FROM group_jams WHERE expires_at IS NULL OR expires_at > ?", now),
      drinks24h: one("SELECT count(*) AS n FROM drinks WHERE created_at > ?", now - DAY_MS),
    };
  }

  /**
   * The admin page's trend charts from `from` (undefined: the first account) to `to`, in steps that fit
   * the range. What was deleted is not in the counts, whenever it was made. Totals without who.
   */
  trends(from?: number, to = Infinity): AdminTrends {
    const now = this.deps.now();
    const until = Math.min(to, now + 1);
    const first = (this.deps.db.query(`SELECT min(${JOINED_AT}) AS at FROM users`).get() as { at: number | null }).at ?? now;
    const since = Math.min(from ?? first, until - 1);
    const step = trendStep(since, until);
    const hourly = trendBuckets(since, until, step);
    const daily = step === "hour" ? trendBuckets(since, until, "day") : hourly;

    // Added up in SQL by the quarter of an hour, which every step starts on in every time zone.
    const QUARTER = HOUR_MS / 4;
    const timed = (table: "drinks" | "users" | "groups", kind?: AdminGroupKind) => {
      const counts = hourly.at.map(() => 0);
      const rows = this.deps.db
        .query(`SELECT ${madeAt(table)} / ${QUARTER} AS quarter, count(*) AS n FROM ${table} WHERE ${madeAt(table)} >= ? AND ${madeAt(table)} < ?${kind ? " AND kind = ?" : ""} GROUP BY quarter`)
        .all(hourly.at[0]!, hourly.end, ...(kind ? [kind] : [])) as { quarter: number; n: number }[];
      for (const r of rows) counts[bucketOf(hourly, r.quarter * QUARTER)]! += r.n;
      return counts;
    };
    const firstDay = dayKey(daily.at[0]!);
    const endDay = dayKey(daily.end);
    const starts: Buckets = { ...daily, at: daily.at.map((at) => Date.parse(dayKey(at))), end: Date.parse(endDay) };
    const counted = (table: string, where = "1") => {
      const counts = daily.at.map(() => 0);
      const rows = this.deps.db
        .query(`SELECT day, SUM(uses) AS n FROM ${table} WHERE day >= ? AND day < ? AND ${where} GROUP BY day`)
        .all(firstDay, endDay) as { day: string; n: number }[];
      for (const r of rows) counts[bucketOf(starts, Date.parse(r.day))]! += r.n;
      return counts;
    };
    /** Days of each step that have begun, for an average. */
    const daysOf = (i: number) => (Math.min(Date.parse(dayKey(now)) + DAY_MS, starts.at[i + 1] ?? starts.end) - starts.at[i]!) / DAY_MS;

    this.flushApiUsage();
    return {
      now,
      first,
      from: hourly.at[0]!,
      to: hourly.end,
      timed: {
        ...hourly,
        counts: { drinks: timed("drinks"), users: timed("users"), telegram: timed("groups", "telegram"), discord: timed("groups", "discord"), web: timed("groups", "web") },
      },
      daily: {
        ...daily,
        counts: {
          search: counted("feature_usage", "feature = 'search'"),
          barcode: counted("feature_usage", "feature = 'barcode'"),
          installShown: counted("app_install_usage", "event = 'shown'"),
          installed: counted("app_install_usage", "event = 'installed'"),
          api: counted("api_usage"),
          localUsed: counted("local_account_usage", "event = 'used'").map((n, i) => Math.round((n / daysOf(i)) * 10) / 10),
          localStarted: counted("local_account_usage", "event = 'started'"),
        },
      },
    };
  }

  /** Daily drinks, account registrations and new groups by kind (those still there) for the last `days` Helsinki dates, including today. */
  dailyActivity(days = 30) {
    const now = this.deps.now();
    const start = now - (days + 2) * DAY_MS;
    const grouped = (table: "drinks" | "users" | "groups", kind?: AdminGroupKind) => {
      const rows = this.deps.db
        .query(`SELECT ${madeAt(table)} AS created_at FROM ${table} WHERE ${madeAt(table)} >= ? AND ${madeAt(table)} <= ?${kind ? " AND kind = ?" : ""}`)
        .all(start, now + DAY_MS, ...(kind ? [kind] : [])) as { created_at: number }[];
      const counts = new Map<string, number>();
      for (const row of rows) {
        const day = dayKey(row.created_at);
        counts.set(day, (counts.get(day) ?? 0) + 1);
      }
      return counts;
    };
    const drinks = grouped("drinks");
    const newUsers = grouped("users");
    const newGroups = { telegram: grouped("groups", "telegram"), discord: grouped("groups", "discord"), web: grouped("groups", "web") };
    const today = Date.parse(`${dayKey(now)}T00:00:00Z`);

    return Array.from({ length: days }, (_, i) => {
      const day = new Date(today - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10);
      return {
        day,
        drinks: drinks.get(day) ?? 0,
        newUsers: newUsers.get(day) ?? 0,
        newGroups: {
          telegram: newGroups.telegram.get(day) ?? 0,
          discord: newGroups.discord.get(day) ?? 0,
          web: newGroups.web.get(day) ?? 0,
        },
      };
    });
  }

  /** Hourly drinks and account registrations for the last `hours` Helsinki hours, including the current hour. */
  hourlyActivity(hours = 72) {
    const now = this.deps.now();
    const start = now - (hours + 2) * HOUR_MS;
    const grouped = (table: "drinks" | "users") => {
      const rows = this.deps.db
        .query(`SELECT ${madeAt(table)} AS created_at FROM ${table} WHERE ${madeAt(table)} >= ? AND ${madeAt(table)} <= ?`)
        .all(start, now + HOUR_MS) as { created_at: number }[];
      const counts = new Map<string, number>();
      for (const row of rows) {
        const hour = hourKey(row.created_at);
        counts.set(hour, (counts.get(hour) ?? 0) + 1);
      }
      return counts;
    };
    const drinks = grouped("drinks");
    const newUsers = grouped("users");

    return Array.from({ length: hours }, (_, i) => {
      const key = hourKey(now - (hours - 1 - i) * HOUR_MS);
      return { hour: key, drinks: drinks.get(key) ?? 0, newUsers: newUsers.get(key) ?? 0 };
    });
  }

  /** Aggregate distributions only; individual account and group counts are never returned. */
  distributions30() {
    const now = this.deps.now();
    const drinksPerActiveUser = this.deps.db
      .query("SELECT count(*) AS n FROM drinks WHERE created_at > ? GROUP BY user_id")
      .all(now - 30 * DAY_MS) as { n: number }[];
    const membersPerGroup = this.deps.db
      .query(
        `SELECT count(m.user_id) AS n FROM groups g
         LEFT JOIN group_members m ON m.group_id = g.id GROUP BY g.id`,
      )
      .all() as { n: number }[];
    return {
      drinksPerActiveUser30: distribution(drinksPerActiveUser.map((row) => row.n)),
      membersPerGroup: distribution(membersPerGroup.map((row) => row.n)),
    };
  }

  /**
   * The most logged drinks since `since` (0: all time), named as /yhteenveto names them (sizes
   * merged, `drinkName`), and only those TOP_DRINK_MIN_ACCOUNTS accounts or more have logged.
   * Counts only: which accounts never leaves here.
   */
  topDrinks(since = 0, limit = TOP_DRINKS_SHOWN): AdminTopDrink[] {
    const rows = this.deps.db
      .query("SELECT description, user_id, count(*) AS n FROM drinks WHERE created_at > ? GROUP BY description, user_id")
      .all(since) as { description: string; user_id: string; n: number }[];
    const names = new Map<string, { drinks: number; accounts: Set<string> }>();
    for (const r of rows) {
      const name = drinkName(r.description);
      let entry = names.get(name);
      if (!entry) names.set(name, (entry = { drinks: 0, accounts: new Set() }));
      entry.drinks += r.n;
      entry.accounts.add(r.user_id);
    }
    return [...names]
      .filter(([, e]) => e.accounts.size >= TOP_DRINK_MIN_ACCOUNTS)
      .map(([name, e]) => ({ name, drinks: e.drinks, accounts: e.accounts.size }))
      .sort((a, b) => b.drinks - a.drinks || b.accounts - a.accounts || a.name.localeCompare(b.name, "fi"))
      .slice(0, limit);
  }

  /**
   * How much the bots and the site are used, for Prometheus (src/ops/metrics.ts): the admin page's
   * counts that are worth following over time. Totals without who, and nothing from which one
   * account could be told: no largest drink counts, drink names or readings. Changes nothing.
   */
  usage() {
    const now = this.deps.now();
    const { db } = this.deps;
    const one = (sql: string, ...params: number[]) => (db.query(sql).get(...params) as { n: number }).n;
    /** The same count over each of these many days back. */
    const within = (days: number[], sql: string) => days.map((d) => ({ days: d, n: one(sql, now - d * DAY_MS) }));
    const kinds = db.query("SELECT kind, count(*) AS n FROM groups GROUP BY kind").all() as { kind: AdminGroupKind; n: number }[];
    return {
      accounts: one("SELECT count(*) AS n FROM users"),
      languages: this.usersByLocale(),
      logins: db.query("SELECT platform, count(*) AS n FROM identities GROUP BY platform ORDER BY platform").all() as { platform: string; n: number }[],
      activeAccounts: within([1, 7, 14, 30], "SELECT count(DISTINCT user_id) AS n FROM drinks WHERE created_at > ?"),
      groups: (["telegram", "discord", "web"] as const).map((kind) => ({ kind, n: kinds.find((k) => k.kind === kind)?.n ?? 0 })),
      activeGroups: within([1, 7, 14, 30], "SELECT count(DISTINCT group_id) AS n FROM group_members WHERE user_id IN (SELECT user_id FROM drinks WHERE created_at > ?)"),
      groupMembers: one("SELECT count(*) AS n FROM group_members"),
      drinks: one("SELECT count(*) AS n FROM drinks"),
      recentDrinks: within([1, 7, 30], "SELECT count(*) AS n FROM drinks WHERE created_at > ?"),
      favorites: one("SELECT count(*) AS n FROM favorites"),
      siteSessions: one("SELECT count(*) AS n FROM web_sessions WHERE expires_at > ?", now),
      activeSiteAccounts: within([1, 7, 30], "SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE last_seen_at > ?"),
      activeAppAccounts: within([1, 7, 30], "SELECT count(DISTINCT account_id) AS n FROM web_sessions WHERE app_seen_at > ?"),
      screenLinks: one("SELECT count(*) AS n FROM screen_tokens WHERE expires_at > ?", now),
      jams: one("SELECT count(*) AS n FROM group_jams WHERE expires_at IS NULL OR expires_at > ?", now),
      commands: this.commandUsage(),
      features: db.query("SELECT feature, surface, outcome, SUM(uses) AS n FROM feature_usage GROUP BY feature, surface, outcome").all() as { feature: Feature; surface: Surface; outcome: string; n: number }[],
      localAccounts: (["started", "used", "moved"] as const).map((event) => ({ event, n: one(`SELECT coalesce(SUM(uses), 0) AS n FROM local_account_usage WHERE event = '${event}'`) })),
    };
  }

  /** Bot-wide numbers for /admin_stats. */
  global() {
    const now = this.deps.now();
    const one = (sql: string, ...params: number[]) =>
      (this.deps.db.query(sql).get(...params) as { n: number }).n;
    const activeUsers = (days: number) =>
      one("SELECT count(DISTINCT user_id) AS n FROM drinks WHERE created_at > ?", now - days * DAY_MS);
    const activeGroups = (days: number) =>
      one(
        `SELECT count(DISTINCT m.group_id) AS n FROM group_members m
         JOIN drinks d ON d.user_id = m.user_id WHERE d.created_at > ?`,
        now - days * DAY_MS,
      );
    return {
      users: one("SELECT count(*) AS n FROM users"),
      usersByLocale: this.usersByLocale(),
      activeUsers7: activeUsers(7),
      activeUsers14: activeUsers(14),
      groups: one("SELECT count(*) AS n FROM groups"),
      activeGroups7: activeGroups(7),
      activeGroups14: activeGroups(14),
      activeGroups30: activeGroups(30),
      groupMembers: one("SELECT count(*) AS n FROM group_members"),
      telegramGroups: one("SELECT count(*) AS n FROM groups WHERE kind = 'telegram'"),
      discordGroups: one("SELECT count(*) AS n FROM groups WHERE kind = 'discord'"),
      newUsers7: one(`SELECT count(*) AS n FROM users WHERE ${JOINED_AT} > ?`, now - 7 * DAY_MS),
      newUsers30: one(`SELECT count(*) AS n FROM users WHERE ${JOINED_AT} > ?`, now - 30 * DAY_MS),
      activeUsers30: activeUsers(30),
      drinks: one("SELECT count(*) AS n FROM drinks"),
      drinks7: one("SELECT count(*) AS n FROM drinks WHERE created_at > ?", now - 7 * DAY_MS),
      drinks30: one("SELECT count(*) AS n FROM drinks WHERE created_at > ?", now - 30 * DAY_MS),
      favorites: one("SELECT count(*) AS n FROM favorites"),
      // Counts only: admins never see readings (Calibrate).
      calibrationReadings: one("SELECT count(*) AS n FROM calibration_observations"),
      calibrationAccounts: one("SELECT count(DISTINCT user_id) AS n FROM calibration_observations"),
      alcoholGrams: (this.deps.db.query("SELECT coalesce(sum(alcohol_mg), 0) AS n FROM drinks").get() as { n: number }).n / 1000,
      identityPlatforms: this.loginMethods(),
      // The ten largest drink counts, without names: admins don't see who drinks how much.
      top: (
        this.deps.db
          .query("SELECT count(*) AS value FROM drinks GROUP BY user_id ORDER BY value DESC LIMIT 10")
          .all() as { value: number }[]
      ).map((r) => r.value),
    };
  }
}
