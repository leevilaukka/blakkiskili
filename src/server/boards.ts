// Turns the members of a group (or one person) into what the website shows: a chart and a
// leaderboard. Used by the group page and by event screens; screens anonymise members who asked
// for it and leave out those who chose not to appear at all.

import { estimateFor } from "../lib/bac.ts";
import { buildChartData, type ChartSeries, type Curves } from "../lib/chart.ts";
import { chartLabel } from "../services/accounts.ts";
import type { GroupRole, Member } from "../services/groups.ts";
import type { Services } from "../services/index.ts";
import { HOUR_MS, STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import type { BoardRow, ChartData } from "../../shared/api.ts";

/** A member's row as everyone sees it; `isMe` is added per viewer, `role` by the group page. */
export type SharedRow = Omit<BoardRow, "isMe" | "role">;

export interface Board {
  /** As a screen shows it. */
  screen: boolean;
  chart: ChartData;
  /** Highest first, and those with the same ‰ by name. */
  rows: SharedRow[];
  /** The same rows by name: an order that stays while the ‰ change (livewire.ts). */
  byName: SharedRow[];
  /** Each member's role by their ref; empty on a screen. */
  roles: Map<string, GroupRole>;
}

const FINNISH = new Intl.Collator("fi");

/** A stable opaque handle for a member inside one group; reveals nothing about the account. */
export const memberRef = (services: Services, groupId: string, accountId: string) =>
  services.deps.crypto.webTokenKey(`member:${groupId}:${accountId}`).slice(0, 16);

/**
 * A member's line on the group's screens. Not memberRef: members see every memberRef next to a
 * name on the group page, so a screen keyed by it would tell who "Nimetön n" is (by the line's id,
 * by its colour, which is a public hash of its key, or by the numbering's order). This one is
 * derived from the app secret and shown nowhere else.
 */
const screenRef = (services: Services, groupId: string, accountId: string) =>
  services.deps.crypto.webTokenKey(`screen-line:${groupId}:${accountId}`).slice(0, 16);

export function buildBoard(
  services: Services,
  groupId: string,
  all: readonly Member[],
  now: number,
  opts: { screen: boolean; curves?: Curves },
): Board {
  // On a screen, those who chose to stay off it aren't there at all: no line, no row.
  const members = opts.screen ? all.filter((m) => m.screen !== "absent") : all;
  const anonymous = (m: Member) => opts.screen && m.screen === "anonymous";
  // A line's id: on a screen its own handle, which nothing else shows (see screenRef).
  const lineId = (m: Member) => (opts.screen ? screenRef : memberRef)(services, groupId, m.userId);
  // "Nimetön 1, 2, ...": numbered in the order of their screen handles, so the numbers stay put
  // and their order says nothing about who is who.
  const hidden = members.filter(anonymous).map(lineId).sort();
  const nameOf = (m: Member) => (anonymous(m) ? `Nimetön ${hidden.indexOf(lineId(m)) + 1}` : chartLabel(m));

  const series: ChartSeries[] = members.map((m) => ({
    id: lineId(m),
    // Keyed by account like /kuvaaja, so a line is the same colour there and here; except someone
    // shown as "Nimetön n", whose colour would otherwise give away who they are: theirs is keyed by
    // the screen handle, which members can't hash themselves.
    colorKey: anonymous(m) ? lineId(m) : m.userId,
    name: nameOf(m),
    body: m.body,
    drinks: m.drinks,
  }));
  // Each ref is an HMAC: they are made here once, not again for everyone watching the group.
  const places = opts.screen ? null : services.groups.placesOf(groupId);
  const roles = new Map<string, GroupRole>();
  const rows = members.map((m): SharedRow => {
    const ebac = estimateFor(m.body, m.drinks, now);
    const grams12h = m.drinks.filter((d) => d.createdAt > now - 12 * HOUR_MS).reduce((sum, d) => sum + d.alcoholMg, 0) / 1000;
    const ref = memberRef(services, groupId, m.userId);
    const role = places?.get(m.userId)?.role;
    if (role) roles.set(ref, role);
    return {
      ref,
      name: nameOf(m),
      permille: ebac.permilles,
      standardDrinks12h: grams12h / STANDARD_DRINK_GRAMS,
    };
  });
  const byName = rows.sort((a, b) => FINNISH.compare(a.name, b.name));
  const chart = buildChartData(series, now, undefined, opts.curves);
  // Those with the same peak by their id, which the stream has them by (livewire.ts).
  chart.lines.sort((a, b) => b.peak - a.peak || (a.id < b.id ? -1 : 1));
  return { screen: opts.screen, chart, rows: byName.toSorted((a, b) => b.permille - a.permille), byName, roles };
}
