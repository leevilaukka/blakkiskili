// The admin page's Kasvu tab: reads what src/lib/growth.ts needs and puts the numbers together.
// Totals without who. The deleted are gone from everything but account_deletions.
//
// Reading goes through every drink (by an index, added up by the quarter of an hour), so what was
// read is kept for GROWTH_KEEP_MS; another range of time is worked out from the same.

import { GROWTH_DAYS, type AdminBringer, type AdminGroupKind, type AdminGrowth, type AdminGrowthPeriod, type AdminOrigin } from "../../shared/api.ts";
import { errorText } from "../lib/errortext.ts";
import { activeWithin, anyWithin, cameBack, cameBackLater, cohorts, dayAndNight, dayStart, firstDayOf, GROUP_NIGHT_MEMBERS, knownFrom, monthKey, monthOf, RETURN_DAYS, staying, type Member } from "../lib/growth.ts";
import { nightOf } from "../lib/hangover.ts";
import { trendBuckets, trendStep } from "../lib/trends.ts";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "../lib/units.ts";
import type { Deps } from "./index.ts";

/**
 * When an account joined, in SQL. Its created_at may be the original bot's, from an imported user.csv
 * (Accounts.upsert); the terms were accepted here.
 */
export const JOINED_AT = "coalesce(accepted_terms_at, created_at)";

export const GROWTH_KEEP_MS = 10 * MINUTE_MS;
/** A group is listed among those that brought people from this many on. */
const BROUGHT_MIN = 3;
const BRINGERS_SHOWN = 10;
/** Older weeks' newcomers are in the months. */
const WEEKS_SHOWN = 26;
/** Every step of time starts on a quarter of an hour, in every time zone. */
const QUARTER = HOUR_MS / 4;

interface Person extends Member {
  joinedAt: number;
  /** The nights with a drink, also those before joining a group. */
  nights: number[];
  login: string;
  imported: boolean;
  /** The group they joined within a day of joining Bläkkiskili. */
  group: string | null;
}

interface GroupFacts extends Member {
  kind: AdminGroupKind;
  /** The calendar month it was created in. */
  created: number;
  members: number;
}

interface Facts {
  asOf: number;
  first: number;
  today: number;
  people: Person[];
  groups: Map<string, GroupFacts>;
  /** Drinks, and people's nights with one, of each day from `first`. */
  drinks: number[];
  evenings: number[];
  drinksBefore: number;
  membersPerActive: number | null;
  uses: Map<string, number[]>;
  deletions: Map<string, number>;
}

export class Growth {
  private kept: Facts | undefined;
  /** The groups noted as used tonight, so that only a night's first use is written. */
  private readonly noted = new Set<string>();
  private night = { key: "", from: 0, to: 0 };

  constructor(private readonly deps: Deps) {}

  /**
   * The group is being used itself tonight: a command in its chat, or its page or screen opened. Only
   * for the statistics, so it never throws at whoever is using the group.
   */
  groupUsed(groupId: string): void {
    try {
      const now = this.deps.now();
      if (now < this.night.from || now >= this.night.to) {
        this.night = nightOf(now);
        this.noted.clear();
      }
      if (this.noted.has(groupId)) return;
      // A chat or server nobody has said /moro in has no group: asked again next time, as it may get one.
      if (!this.deps.db.query("SELECT 1 FROM groups WHERE id = ?").get(groupId)) return;
      this.deps.db.query("INSERT OR IGNORE INTO group_use_nights (group_id, night) VALUES (?, ?)").run(groupId, this.night.key);
      this.noted.add(groupId);
    } catch (e) {
      console.error("Could not note a group's use:", errorText(e));
    }
  }

  /** The numbers, with the charts from `from` (undefined: the first account) to `to`. */
  view(from?: number, to = Infinity): AdminGrowth {
    const now = this.deps.now();
    const facts = this.facts(now);
    const { first, today, people, drinks, evenings } = facts;
    const groups = [...facts.groups.values()];
    const size = today - first + 1;

    const joined = new Array<number>(size).fill(0);
    for (const p of people) joined[p.joined - first]! += 1;
    const [day, week, month] = [1, 7, 30].map((length) => activeWithin(people, length, first, today)) as [number[], number[], number[]];
    const groups30 = activeWithin(groups, RETURN_DAYS, first, today);
    const groups7 = activeWithin(groups, 7, first, today);

    const sum = (list: readonly number[], a: number, b: number) => {
      let n = 0;
      for (let d = Math.max(a, first); d <= Math.min(b, today); d += 1) n += list[d - first]!;
      return n;
    };

    const until = Math.min(to, now + 1);
    const since = Math.min(from ?? dayStart(first), until - 1);
    const step = trendStep(since, until);
    const buckets = trendBuckets(since, until, step === "hour" ? "day" : step);
    const starts = [...buckets.at, buckets.end].map((ms) => dayAndNight(ms).day);
    /** One value of each step from its first and last day, those that have been. */
    const each = (value: (a: number, b: number) => number) => buckets.at.map((_, i) => value(starts[i]!, Math.min(starts[i + 1]! - 1, today)));
    const asEnded = (list: readonly number[]) => each((_, b) => (b < first ? 0 : list[b - first]!));
    let total = 0;
    const totals = joined.map((n) => (total += n));

    const a = dayAndNight(since).day;
    const b = Math.min(today, dayAndNight(until - 1).day);
    const days = b - a + 1;
    const period = (a: number, b: number): AdminGrowthPeriod => ({
      accounts: sum(joined, a, b),
      active: people.filter((p) => anyWithin(p.days, a, b)).length,
      drinks: sum(drinks, a, b),
      evenings: sum(evenings, a, b),
      groups: groups.filter((g) => anyWithin(g.days, a, b)).length,
    });

    const uses = [...facts.uses.values()];
    const usedSince = Math.min(...uses.map((nights) => nights[0]!));
    return {
      now,
      asOf: facts.asOf,
      first: dayStart(first),
      accounts: people.length,
      drinks: sum(drinks, first, today),
      drinksBefore: facts.drinksBefore,
      active: { day: day.at(-1)!, week: week.at(-1)!, month: month.at(-1)! },
      rolling: [30, 90].map((n) => ({ days: n, n: sum(joined, today - n + 1, today), before: today - 2 * n + 1 < first ? null : sum(joined, today - 2 * n + 1, today - n) })),
      period: { days, now: period(a, b), before: a - days < first ? null : period(a - days, a - 1) },
      series: {
        ...buckets,
        counts: {
          accounts: asEnded(totals),
          joined: each((a, b) => sum(joined, a, b)),
          drinks: each((a, b) => sum(drinks, a, b)),
          day: each((a, b) => (b < first ? 0 : Math.round((sum(day, a, b) / (b - Math.max(a, first) + 1)) * 10) / 10)),
          week: asEnded(week),
          month: asEnded(month),
          groups: asEnded(groups30),
        },
      },
      people: { ...staying(people, first, today, facts.deletions), weeks: cohorts(people, "week", today).slice(-WEEKS_SHOWN) },
      groups: {
        ...staying(groups, first, today),
        total: groups.length,
        active7: groups7.at(-1)!,
        membersPerActive: facts.membersPerActive,
        used: uses.length
          ? {
              since: dayStart(usedSince),
              last7: uses.filter((nights) => anyWithin(nights, today - 6, today)).length,
              last30: uses.filter((nights) => anyWithin(nights, today - RETURN_DAYS + 1, today)).length,
              months2: uses.filter((nights) => new Set(nights.map(monthOf)).size > 1).length,
            }
          : null,
      },
      origins: origins(people, today),
      bringers: bringers(people, facts.groups, today),
    };
  }

  private facts(now: number): Facts {
    if (this.kept && now >= this.kept.asOf && now - this.kept.asOf < GROWTH_KEEP_MS && dayAndNight(now).day === this.kept.today) return this.kept;
    return (this.kept = this.read(now));
  }

  private read(now: number): Facts {
    const { db } = this.deps;
    const { day: today } = dayAndNight(now);
    const people = new Map<string, Person & { days: number[] }>();
    const users = db
      .query(
        `SELECT id, ${JOINED_AT} AS joined, created_at AS created,
                (SELECT platform FROM identities WHERE account_id = users.id ORDER BY created_at, rowid LIMIT 1) AS login
         FROM users`,
      )
      .all() as { id: string; joined: number; created: number; login: string | null }[];
    for (const u of users) {
      people.set(u.id, { joined: dayAndNight(u.joined).day, joinedAt: u.joined, days: [], nights: [], login: u.login ?? "none", imported: u.created < u.joined - DAY_MS, group: null });
    }
    const first = [...people.values()].reduce((min, p) => Math.min(min, p.joined), today);
    const drinks = new Array<number>(today - first + 1).fill(0);
    const evenings = [...drinks];
    let drinksBefore = 0;

    const known = new Map<number, { day: number; night: number }>();
    const rows = db
      .query(`SELECT user_id AS id, created_at / ${QUARTER} AS quarter, count(*) AS n FROM drinks WHERE created_at <= ? GROUP BY user_id, quarter ORDER BY user_id, quarter`)
      .iterate(now) as Iterable<{ id: string; quarter: number; n: number }>;
    for (const { id, quarter, n } of rows) {
      const p = people.get(id);
      if (!p) continue;
      let at = known.get(quarter);
      if (!at) known.set(quarter, (at = dayAndNight(quarter * QUARTER)));
      if (at.day < p.joined) {
        drinksBefore += n;
        // Not someone who only forgot to log last night's: a history brought along.
        if (at.day < p.joined - 7) p.imported = true;
        continue;
      }
      drinks[at.day - first]! += n;
      if (p.days.at(-1) !== at.day) p.days.push(at.day);
      if (p.nights.at(-1) !== at.night) {
        p.nights.push(at.night);
        evenings[Math.max(0, at.night - first)]! += 1; // the first day's small hours are the night before's
      }
    }

    const groups = new Map<string, GroupFacts & { days: number[] }>();
    for (const g of db.query("SELECT id, kind, created_at AS at FROM groups").all() as { id: string; kind: AdminGroupKind; at: number }[]) {
      const { day, night } = dayAndNight(g.at);
      groups.set(g.id, { kind: g.kind, created: monthOf(day), joined: night, days: [], members: 0 });
    }
    const memberships = (db.query("SELECT user_id AS person, group_id AS grp, joined_at AS at FROM group_members ORDER BY joined_at, rowid").all() as { person: string; grp: string; at: number }[]).map((m) => ({
      ...m,
      night: dayAndNight(m.at).night,
    }));
    /** Each group's nights, and how many of its members had a drink on each. */
    const together = new Map<string, Map<number, number>>();
    for (const m of memberships) {
      const p = people.get(m.person);
      const g = groups.get(m.grp);
      if (!p || !g) continue;
      g.members += 1;
      if (p.group === null && m.at < p.joinedAt + DAY_MS) p.group = m.grp;
      let nights = together.get(m.grp);
      if (!nights) together.set(m.grp, (nights = new Map()));
      for (const night of p.nights) if (night >= m.night) nights.set(night, (nights.get(night) ?? 0) + 1);
    }
    for (const [id, nights] of together) {
      groups.get(id)!.days = [...nights].flatMap(([night, n]) => (n >= GROUP_NIGHT_MEMBERS ? [night] : [])).sort((a, b) => a - b);
    }

    // Lately active groups' members who were there on those nights.
    const lately = new Map([...groups].flatMap(([id, g]) => {
      const nights = g.days.filter((night) => night > today - RETURN_DAYS);
      return nights.length ? [[id, new Set(nights)] as const] : [];
    }));
    let there = 0;
    for (const m of memberships) {
      const nights = lately.get(m.grp);
      if (nights && people.get(m.person)?.nights.some((night) => night >= m.night && nights.has(night))) there += 1;
    }

    const uses = new Map<string, number[]>();
    for (const { id, night } of db.query("SELECT group_id AS id, night FROM group_use_nights ORDER BY group_id, night").all() as { id: string; night: string }[]) {
      const own = uses.get(id);
      if (own) own.push(Date.parse(night) / DAY_MS);
      else uses.set(id, [Date.parse(night) / DAY_MS]);
    }
    const deletions = new Map((db.query("SELECT joined, SUM(uses) AS n FROM account_deletions GROUP BY joined").all() as { joined: string; n: number }[]).map((d) => [d.joined, d.n]));
    return { asOf: now, first, today, people: [...people.values()], groups, drinks, evenings, drinksBefore, membersPerActive: lately.size ? there / lately.size : null, uses, deletions };
  }
}

/** Counts an account about to be deleted, by month alone. Inside the deletion's transaction. */
export function countDeletion({ db, now }: Deps, userId: string): void {
  const row = db.query(`SELECT ${JOINED_AT} AS joined FROM users WHERE id = ?`).get(userId) as { joined: number } | null;
  if (!row) return;
  const month = (ms: number) => monthKey(monthOf(dayAndNight(ms).day));
  db.query("INSERT INTO account_deletions (joined, deleted, uses) VALUES (?, ?, 1) ON CONFLICT(joined, deleted) DO UPDATE SET uses = uses + 1").run(month(row.joined), month(now()));
}

function origins(people: readonly Person[], today: number): AdminOrigin[] {
  const by = (what: AdminOrigin["by"], keyOf: (p: Person) => string): AdminOrigin[] => {
    const kinds = new Map<string, Person[]>();
    for (const p of people) kinds.set(keyOf(p), [...(kinds.get(keyOf(p)) ?? []), p]);
    return [...kinds]
      .sort(([, a], [, b]) => b.length - a.length)
      .map(([key, own]) => ({
        by: what,
        key,
        n: own.length,
        logged: own.filter((p) => p.days.length).length,
        days: GROWTH_DAYS.map((after) => cameBack(own, after, today)),
        later: cameBackLater(own, today),
      }));
  };
  return [...by("group", (p) => (p.group ? "yes" : "no")), ...by("import", (p) => (p.imported ? "yes" : "no")), ...by("login", (p) => p.login)];
}

function bringers(people: readonly Person[], groups: ReadonlyMap<string, GroupFacts>, today: number): AdminBringer[] {
  const brought = new Map<string, Person[]>();
  for (const p of people) if (p.group) brought.set(p.group, [...(brought.get(p.group) ?? []), p]);
  return [...brought]
    .filter(([, own]) => own.length >= BROUGHT_MIN)
    .sort(([, a], [, b]) => b.length - a.length)
    .slice(0, BRINGERS_SHOWN)
    .map(([id, own]) => {
      const { kind, created, members } = groups.get(id)!;
      const known = knownFrom(own, GROWTH_DAYS[0]);
      return { kind, created: dayStart(firstDayOf(created)), members, brought: own.length, stayed: cameBack(own, GROWTH_DAYS[0], today), knownFrom: known === null ? null : dayStart(known) };
    });
}
