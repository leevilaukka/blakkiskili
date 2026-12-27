// Turns the services' data into the shapes of shared/api.ts. Used by the handlers and by the live
// updates (live.ts), which push the same views.

import { estimateFor, paramsAt } from "../../lib/bac.ts";
import { buildChartData, Curves } from "../../lib/chart.ts";
import { CLOSING_MS, COUNTDOWN_MS, eventRecap } from "../../lib/eventrecap.ts";
import { emojiFor, isAlkoProductId, type CatalogDrink } from "../../lib/servings.ts";
import { HOUR_MS, toStandardDrinks } from "../../lib/units.ts";
import { DEFAULT_LOCALE } from "../../i18n.ts";
import { S } from "../../strings.ts";
import { chartLabel, type Profile } from "../../services/accounts.ts";
import { EBAC_WINDOW_MS, type Drink } from "../../services/drinks.ts";
import { canInvite, canMakeScreens, canManage, type GroupInfo, type GroupRole, type Member } from "../../services/groups.ts";
import type { Services } from "../../services/index.ts";
import type { ScreenAccess } from "../../services/screens.ts";
import type { Dashboard, DrinkItem, GroupSummary, GroupView, JamInfo, Me, ProductItem, ScreenLinkItem, ScreenPresence, ScreenView } from "../../../shared/api.ts";
import { buildBoard, memberRef, type Board } from "../boards.ts";
import type { BoardView } from "../livewire.ts";
import type { Restriction } from "../../services/restrictions.ts";

export const toBody = (p: Profile): Omit<Me, "admin" | "telegram" | "restrictions"> => ({
  name: p.name,
  nameFollows: p.nameFollows,
  chartName: p.chartName,
  chartLabel: chartLabel(p),
  weight: p.weight,
  height: p.height,
  gender: p.gender,
});

export const toMe = (p: Profile, admin: boolean, telegram: boolean, restrictions: Restriction[], loginNames: NonNullable<Me["loginNames"]>, deleteOldMonths: Me["deleteOldMonths"]): Me => ({
  ...toBody(p),
  loginNames,
  admin,
  telegram,
  restrictions: restrictions.map(({ scope, until }) => ({ scope, until })),
  outboxTag: outboxTag(p.id),
  locale: p.locale ?? DEFAULT_LOCALE,
  announcementMessages: p.announcementMessages,
  deleteOldMonths,
});

/** Me.outboxTag: the account's id is itself derived from APP_SECRET, so its labelled hash tells nothing more. */
export const outboxTag = (accountId: string) => new Bun.CryptoHasher("sha256").update(`outbox:${accountId}`).digest("base64url").slice(0, 22);

export const toItem = (d: Drink): DrinkItem => ({
  id: d.id,
  description: d.description,
  alcoholMg: d.alcoholMg,
  standardDrinks: toStandardDrinks(d.alcoholMg / 1000),
  kcal: d.kcal,
  createdAt: d.createdAt,
  productId: d.productId,
});

export const toProduct = (d: CatalogDrink): ProductItem => ({
  id: d.id,
  name: d.name,
  maker: d.product.maker,
  abv: d.product.abv,
  type: d.product.type,
  emoji: emojiFor(d.product),
  kcal100: d.product.kcal100,
  photo: isAlkoProductId(d.id),
  servings: d.servings.map((s) => ({
    key: s.key,
    label: s.label,
    standardDrinks: s.standardDrinks,
    kcal: s.kcal,
    priceEur: s.priceEur,
  })),
});

/** The dashboard's label while the account's own model is in force. */
function calibrationNow(p: Profile, t: number): Pick<Dashboard, "calibration"> {
  const params = paramsAt(p.model, t);
  if (!params) return {};
  const since = p.model.findLast((s) => s.from <= t)!.from;
  return { calibration: { ...params, since } };
}

/** The view as the JSON routes give it. */
export function wholeView({ now, board, me, rest }: BoardView): GroupView | ScreenView {
  // How someone appears on screens is theirs to know (only in their own group.screen): telling the
  // others would point out which line on a screen is whose.
  const members = board.screen
    ? board.rows.map(({ name, permille, standardDrinks12h }) => ({ name, permille, standardDrinks12h }))
    : board.rows.map((r) => ({ ...r, isMe: r.ref === me, role: board.roles.get(r.ref) ?? "member" }));
  return { ...rest, now, chart: board.chart, members } as GroupView | ScreenView;
}

/** `isTelegramAdmin`: by what is already known, without asking Telegram (see GroupAdmins.wasAdmin). */
export function createViews(services: Services, now: () => number, hasPicture: (groupId: string) => boolean, isTelegramAdmin: (groupId: string, accountId: string) => boolean = () => false) {
  function dashboard(p: Profile): Dashboard {
    const t = now();
    const recent = services.drinks.since(p.id, t - EBAC_WINDOW_MS);
    const ebac = estimateFor(p, recent, t);
    const session = services.drinks.session(p.id, t);
    return {
      now: t,
      me: toBody(p),
      permille: ebac.permilles,
      soberAt: ebac.burnHours > 0 ? t + ebac.burnHours * HOUR_MS : null,
      session: {
        drinks: session.map(toItem),
        standardDrinks: toStandardDrinks(session.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000),
        kcal: session.reduce((sum, d) => sum + (d.kcal ?? 0), 0),
        unknownKcal: session.filter((d) => d.kcal === null).length,
      },
      chart: buildChartData([{ id: p.id, name: chartLabel(p), body: p, drinks: recent }], t),
      ...calibrationNow(p, t),
    };
  }

  // The same board is shown to everyone watching a group, so it is built once for a moment and
  // shared; any change announced on the bus drops it.
  const boards = new Map<string, { at: number; board: Board }>();
  const curves = new Curves();
  services.bus.subscribe(() => boards.clear());
  function board(key: string, groupId: string, members: () => Member[], screen: boolean): Board {
    const t = now();
    const hit = boards.get(key);
    if (hit && Math.abs(t - hit.at) < 2000) return hit.board;
    const built = buildBoard(services, groupId, members(), t, { screen, curves });
    boards.set(key, { at: t, board: built });
    return built;
  }

  const summary = (info: GroupInfo, p: Profile, screen: ScreenPresence, role = services.groups.roleOf(info.id, p.id) ?? "member"): GroupSummary => ({
    id: info.id,
    name: info.name ?? (info.kind === "discord" ? S.site.discord_server : S.site.telegram_group),
    kind: info.kind,
    memberCount: info.memberCount,
    isOwner: role === "owner",
    role,
    screen,
    photo: hasPicture(info.id),
  });

  /**
   * `nameOf` gives a creator's name (null: no longer there); without it every link is the viewer's own.
   * `jams`: the group's as the viewer is shown them, so who may not invite isn't told a screen's either.
   */
  const screenItems = (links: ReturnType<Services["screens"]["list"]>, p: Profile, nameOf?: (accountId: string) => string | null, jams: JamInfo[] = []): ScreenLinkItem[] =>
    links.map((l) => ({
      ref: l.ref,
      createdAt: l.createdAt,
      expiresAt: l.expiresAt,
      mine: l.createdBy === p.id,
      cast: l.cast,
      createdBy: nameOf ? nameOf(l.createdBy) : chartLabel(p),
      invite: jams.find((j) => l.jamHash?.startsWith(j.ref))?.ref ?? null,
    }));

  function groupView(p: Profile, groupId: string): GroupView | null {
    const v = groupBoardView(p, groupId);
    return v && (wholeView(v) as GroupView);
  }

  /** A group's page as its live stream takes it (livewire.ts): what everyone shares apart from the viewer's own. */
  function groupBoardView(p: Profile, groupId: string): BoardView | null {
    const info = services.groups.get(groupId);
    const mine = services.groups.listFor(p.id).find((g) => g.id === groupId);
    if (!info || !mine) return null;
    const b = board(`g:${groupId}`, groupId, () => services.groups.members(groupId), false);
    const me = memberRef(services, groupId, p.id);
    const role = services.groups.roleOf(groupId, p.id) ?? "member";
    // A member who may not invite doesn't see the link either: they could pass it on.
    const jams = info.kind === "web" && canInvite(role) ? jamInfos(groupId, p.id, role) : [];
    const rest: Omit<GroupView, "now" | "chart" | "members"> = {
      group: summary(info, p, mine.screen, role),
      inviteExpiresAt: role === "owner" ? services.groups.hasInvite(groupId) : null,
      jams,
      memberLimit: info.memberLimit,
      canInvite: info.kind === "web" && canInvite(role),
      canMakeScreens: canMakeScreens(info.kind, role),
      isTelegramAdmin: info.kind === "telegram" && isTelegramAdmin(groupId, p.id),
      screens: screenItems(services.screens.list({ groupId }), p, (accountId) => {
        const ref = memberRef(services, groupId, accountId);
        return b.rows.find((r) => r.ref === ref)?.name ?? null;
      }, jams),
      ...services.groups.extras(groupId),
      events: services.groups.eventsOn && info.kind === "web",
    };
    return { now: now(), board: b, me, rest };
  }

  function jamInfos(groupId: string, accountId: string, role: GroupRole): JamInfo[] {
    return services.groups.jams(groupId).map((jam) => {
      const starter = jam.startedBy ? services.accounts.get(jam.startedBy) : null;
      return {
        ref: jam.ref,
        name: jam.name,
        code: jam.code,
        expiresAt: jam.expiresAt,
        startedBy: starter ? chartLabel(starter) : S.site.former_member,
        startedByRef: jam.startedBy ? memberRef(services, groupId, jam.startedBy) : null,
        joins: jam.joins,
        canEnd: canManage(role) || jam.startedBy === accountId,
      };
    });
  }

  /** The account as a one-person group, for the personal screen. */
  function personAsMember(p: Profile): Member {
    return { userId: p.id, name: p.name, fullName: p.fullName, chartName: p.chartName, body: p, drinks: services.drinks.since(p.id, now() - EBAC_WINDOW_MS), joinedAt: 0, screen: "name" };
  }

  /** What a group's screens show of its note and its event: when it begins, for COUNTDOWN_MS before, and its recap for CLOSING_MS after. In Finnish: a screen has no account whose language to follow. */
  function screenExtras(groupId: string): Pick<ScreenView, "note" | "startsAt" | "closing"> {
    const { note, event } = services.groups.extras(groupId);
    const over = event && now() >= event.to && now() < event.to + CLOSING_MS;
    return {
      note: note?.onScreen ? note.text : null,
      startsAt: event && now() < event.from && now() >= event.from - COUNTDOWN_MS ? event.from : null,
      closing: over ? eventRecap(services.groups.yearDrinks(groupId, event.from, event.to, { onScreen: true }), event, DEFAULT_LOCALE) : null,
    };
  }

  function screenView(access: ScreenAccess): ScreenView | null {
    const v = screenBoardView(access);
    return v && "board" in v ? (wholeView(v) as ScreenView) : v;
  }

  /** As groupBoardView, for a screen; a person's own has no board to share and comes whole. */
  function screenBoardView(access: ScreenAccess): BoardView | ScreenView | null {
    if (access.groupId) {
      const info = services.groups.get(access.groupId);
      if (!info) return null;
      const b = board(`s:${access.groupId}`, access.groupId, () => services.groups.members(access.groupId!), true);
      const rest: Omit<ScreenView, "now" | "chart" | "members"> = {
        title: info.name ?? "Ryhmä",
        kind: "group",
        expiresAt: access.expiresAt,
        photo: hasPicture(access.groupId),
        groupId: access.groupId,
        ref: access.ref,
        invite: access.jamHash && services.groups.jamCode(access.jamHash),
        ...screenExtras(access.groupId),
      };
      return { now: now(), board: b, rest };
    }
    const p = access.accountId ? services.accounts.get(access.accountId) : null;
    if (!p) return null;
    const b = board(`p:${p.id}`, p.id, () => [personAsMember(p)], false);
    return { now: now(), title: chartLabel(p), kind: "person", chart: b.chart, members: [], expiresAt: access.expiresAt, photo: false, groupId: null, ref: null, invite: null, note: null, startsAt: null, closing: null };
  }

  return { dashboard, summary, screenItems, groupView, groupBoardView, screenView, screenBoardView };
}

export type Views = ReturnType<typeof createViews>;
