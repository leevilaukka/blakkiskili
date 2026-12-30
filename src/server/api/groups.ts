// Groups: listing, creating and joining them, and everything under /api/groups/<id>, which only
// members reach.

import { canInvite, canMakeScreens, canManage, cleanGroupName, cleanJamName, type GroupInfo, type GroupRole } from "../../services/groups.ts";
import { fail, json, photoResponse } from "../http.ts";
import { memberRef } from "../boards.ts";
import type { AccountCtx, Api, Route, Routes, UserCtx } from "./context.ts";
import type { Services } from "../../services/index.ts";
import { guarded, limitByAccount, signedIn, user, userOrVisitor } from "./guards.ts";
import { codeRequest, groupEventRequest, groupNoteRequest, groupOrderRequest, memberRoleRequest, screenLookRequest, screenPresenceRequest, startJamRequest, updateJamRequest, updateScreenRequest } from "../schemas.ts";
import { chartLabel } from "../../services/accounts.ts";
import { HOUR_MS } from "../../lib/units.ts";
import { FIRST_YEAR, MIN_PEOPLE, groupYear, groupYearBounds, previousBounds, sharedDrinks } from "../../lib/groupyear.ts";
import { drinkNamer, kindOfProduct, yearOf } from "../../lib/yearreview.ts";
import { eventRecap } from "../../lib/eventrecap.ts";
import { calendarFile } from "../../lib/ics.ts";
import { isMorningAfter, nightWindow, summarizeNight } from "../../lib/recap.ts";
import { buildChartData } from "../../lib/chart.ts";
import { EBAC_WINDOW_MS } from "../../services/drinks.ts";
import { currentLocale } from "../../i18n.ts";
import type { DrinkKind, GroupEventAnswer, GroupJoinPreview, GroupNight, GroupYearAnswer, JamPreview, Locale } from "../../../shared/api.ts";
import { lifetime } from "./screens.ts";
import { chartPicture } from "./drinks.ts";
import { groupChartSource } from "../../chartimage.ts";
import { S } from "../../strings.ts";
import { dateTime, fmt } from "../../lib/format.ts";
import { miniAppLink } from "../../../shared/startapp.ts";
import { asDownloadLink } from "./downloads.ts";
import { sharedResultId, shareChart, telegramUserOf } from "./telegramshare.ts";

interface Group {
  id: string;
  info: GroupInfo;
  /** The viewer's. */
  role: GroupRole;
}
type GroupHandler = (c: UserCtx, g: Group) => Response | Promise<Response>;

export function groupRoutes(api: Api): Routes {
  const { services, views, live, groupAdmins, groupJoin, pictures, opts, limits } = api;
  const { groups, screens } = services;

  /** A signed-in member of :group. Others get the same answer as for a group that doesn't exist. */
  const member = (h: GroupHandler): Route =>
    user(async (c) => {
      const id = c.param("group", /^[0-9a-f]{32,64}$/);
      const info = id ? groups.get(id) : undefined;
      if (!id || !info || !groups.isMemberOf(c.user.id, id)) return fail(404, "not_found");
      if (info.kind === "discord" && !(await groupJoin.stillMember(id, c.user.id))) return fail(404, "not_found");
      return h(c, { id, info, role: groups.roleOf(id, c.user.id) ?? "member" });
    });
  // The group's chart as a picture: what /kuvaaja sends in its chat, which the members see on the group page anyway.
  const groupChart = (c: AccountCtx, g: Group) => chartPicture(api, c, groupChartSource(services, g.id, g.info.name ?? ""));
  const owner = (h: GroupHandler): Route => member((c, g) => (g.role === "owner" ? h(c, g) : fail(403, "not_owner")));
  // The owner or an admin. Only web groups have them.
  const manager = (h: GroupHandler): Route => member((c, g) => (canManage(g.role) ? h(c, g) : fail(403, "not_admin")));
  // Telegram groups are joined by saying /moro in the chat, so they have no invites.
  const webOwner = (h: GroupHandler): Route => member((c, g) => (g.info.kind !== "web" ? fail(409, "telegram_group") : g.role === "owner" ? h(c, g) : fail(403, "not_owner")));
  /** A member of the group other than the viewer, by the ref the group page shows. */
  const otherMember = (c: UserCtx, g: Group): { userId: string; role: GroupRole } | Response => {
    const ref = c.param("member", /^[0-9a-f]{1,64}$/);
    const target = ref ? groups.memberIds(g.id).find((accountId) => memberRef(services, g.id, accountId) === ref) : undefined;
    if (!target) return fail(404, "not_found");
    if (target === c.user.id) return fail(400, "use_leave");
    return { userId: target, role: groups.roleOf(g.id, target) ?? "member" };
  };
  /** The owner or an admin of a web group: its note and event. */
  const webManager = (h: GroupHandler): Route => manager((c, g) => (g.info.kind === "web" ? h(c, g) : fail(409, "telegram_group")));
  /** The event's routes aren't there while events are off (GROUP_EVENTS). */
  const ifEvents = (h: Route): Route => guarded((c) => (groups.eventsOn ? h(c) : fail(404, "not_found")));
  const eventCalendar = (c: AccountCtx, g: Group) => {
    const { event } = groups.extras(g.id);
    if (!event) return fail(404, "not_found");
    const { origin } = c.api.opts;
    // The start is in the id: a group has one event at a time, and the next must not take the last one's place in calendars.
    const uid = `${services.deps.crypto.webTokenKey(`calendar:${g.id}`).slice(0, 24)}-${event.from}@${new URL(origin).hostname}`;
    const body = calendarFile({ uid, from: event.from, to: event.to, title: g.info.name ?? "Bläkkiskili", url: `${origin}/groups/${g.id}` }, services.deps.now());
    return new Response(body, {
      headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="tapahtuma.ics"', "cache-control": "private, no-store" },
    });
  };
  const view = (c: UserCtx, g: Group) => json(views.groupView(c.user, g.id));
  /** The jam `:ref` names, among the group's own. */
  const jamOf = (c: UserCtx, g: Group) => groups.jams(g.id).find((j) => j.ref === c.param("ref", /^[0-9a-f]{16}$/)) ?? null;

  return {
    "/api/groups": {
      GET: user((c) => json({ groups: groups.listFor(c.user.id).map((g) => ({ ...views.summary(g, c.user, g.screen), position: g.position })) })),

      POST: user(async (c) => {
        const name = cleanGroupName((await c.body())?.name);
        if (!name) return fail(422, "invalid_name");
        const made = groups.createWeb(c.user.id, name);
        if (made === "limit") return fail(409, "too_many_groups");
        return json(views.summary(made, c.user, "name"), 201);
      }),
    },

    // { ids }: the account's own order of its list, seen by nobody else.
    "/api/groups/order": {
      PUT: user(async (c) => {
        const data = await c.parse(groupOrderRequest);
        if (!data) return fail(400, "bad_request");
        groups.setOrder(c.user.id, data.ids);
        return json({ ok: true });
      }),
    },

    // ---------- Jams: a web group's join links ----------

    // What the link shows before joining. Anyone with the link: it is the invitation.
    "/api/jam/preview": {
      POST: userOrVisitor(true)(async (c) => {
        const code = jamCode(await c.body());
        const p = code ? pikakutsu(services, code) : null;
        if (!p) return fail(404, "invalid_jam");
        const member = c.user !== undefined && groups.isMemberOf(c.user.id, p.groupId);
        return json({ ...p.public, member, groupId: member ? p.groupId : null } satisfies JamPreview);
      }),
    },

    "/api/jam/join": {
      POST: user(async (c) => {
        const data = await c.parse(codeRequest);
        if (!data || !isJamCode(data.code)) return fail(400, "bad_request");
        return joined(groups.joinJam(data.code, c.user.id));
      }),
    },

    "/api/groups/join": {
      POST: user(async (c) => {
        const data = await c.parse(codeRequest);
        if (!data) return fail(400, "bad_request");
        const r = groups.redeemInvite(data.code, c.user.id);
        if (r.ok) return json({ id: r.groupId });
        if (r.reason === "invalid") return fail(404, "invalid_invite");
        return fail(409, r.reason === "full" ? "group_full" : "already_member");
      }),
    },

    // Opening the page of a Telegram chat's or Discord server's group by someone who isn't in it
    // yet (a screen's QR code). GET asks Telegram or Discord whether they are in the chat or
    // server (it adds nobody) and only then shows the group's name; POST, from the button, joins
    // them as /moro would. Every answer but "in" is the same 404 as for a group that doesn't exist,
    // can't be joined from here (web groups, a chat the bot hasn't seen) or isn't theirs, and so is
    // "couldn't ask" (Telegram or Discord down): only a confirmed "in" is ever different.
    "/api/groups/:group/join": {
      GET: user(
        limitByAccount("join")(async (c) => {
          const id = c.param("group", /^[0-9a-f]{32,64}$/);
          if (!id) return fail(404, "not_found");
          const { result, what } = await groupJoin.check(id, c.user.id);
          if (!what || (result !== "in" && result !== "already_member")) return fail(404, "not_found");
          return json({ id, kind: what.kind, name: what.name, photo: pictures.has(id) } satisfies GroupJoinPreview);
        }),
      ),

      POST: user(
        limitByAccount("join")(async (c) => {
          const id = c.param("group", /^[0-9a-f]{32,64}$/);
          if (!id) return fail(404, "not_found");
          const r = await groupJoin.join(id, c.user.id);
          if (r === "joined" || r === "already_member") return json({ id });
          return fail(404, "not_found");
        }),
      ),
    },

    "/api/groups/:group": {
      // A Telegram group's admins are asked first (cached), so the page knows whether to offer stopping any screen link.
      GET: member(async (c, g) => {
        if (g.info.kind === "telegram") await groupAdmins.isAdmin(g.id, c.user.id);
        services.growth.groupUsed(g.id);
        return view(c, g);
      }),

      PATCH: manager(async (c, g) => {
        const name = (await c.body())?.name;
        if (!cleanGroupName(name)) return fail(422, "invalid_name");
        groups.rename(g.id, name as string);
        return view(c, g);
      }),

      DELETE: owner((_c, g) => (groups.deleteWeb(g.id) ? json({ ok: true }) : fail(409, "telegram_group"))),
    },

    // The Telegram photo or Discord server icon; under the photos' own rate limit, as a list shows many.
    // The group's chart as a picture to share: what /kuvaaja sends in its chat, which the members
    // see on the group page anyway.
    "/api/groups/:group/chart.png": {
      GET: member(groupChart),
      POST: member((c, g) => asDownloadLink((c) => groupChart(c, g))(c)), // a link for Telegram's downloader
    },
    "/api/groups/:group/chart/share": {
      POST: member((c, g) => shareChart(api, c, groupChartSource(services, g.id, g.info.name ?? ""))),
    },

    // The group's year without names, worked out when asked and not stored (lib/groupyear.ts).
    "/api/groups/:group/year/:year": {
      GET: member((c, g) => {
        const year = Number(c.param("year", /^\d{4}$/) ?? NaN);
        const now = services.deps.now();
        if (!(year >= FIRST_YEAR && year <= yearOf(now))) return fail(404, "not_found");
        const { from, to } = groupYearBounds(year);
        const before = previousBounds(year, now);
        // A big group's year has the same products over and over: each one's kind is looked up once.
        const kinds = new Map<string, DrinkKind | null>();
        const kind = ({ productId }: { productId: string | null }) => {
          if (!productId) return null;
          let known = kinds.get(productId);
          if (known === undefined) {
            const product = services.products.get(productId)?.product;
            kinds.set(productId, (known = product ? kindOfProduct(product) : null));
          }
          return known;
        };
        return json({
          name: g.info.name,
          year,
          years: groups.reviewYears(g.id, now),
          review: groupYear(groups.yearDrinks(g.id, from, to), year, now, currentLocale(), { ...groups.totalsBetween(g.id, before.from, before.to), toDate: before.toDate }, kind),
          minPeople: MIN_PEOPLE,
        } satisfies GroupYearAnswer);
      }),
    },

    // Last night, as /yhteenveto tells a chat (lib/recap.ts), while it is the morning after.
    "/api/groups/:group/night": {
      GET: member((_c, g) => {
        const now = services.deps.now();
        const { from, to } = nightWindow(now);
        const drinks = isMorningAfter(now) ? groups.drinksBetween(g.id, from, to) : [];
        if (!drinks.length) return json({ night: null });
        const drank = new Set(drinks.map((d) => d.userId));
        // The chart ends at the last full hour: rounded up, a finished night would draw what is still a forecast.
        const first = drinks[0]!.createdAt;
        const series = groups
          .historiesOf(g.id, now - from + EBAC_WINDOW_MS)
          .filter((m) => drank.has(m.userId))
          .map((m) => ({ id: memberRef(services, g.id, m.userId), colorKey: m.userId, name: chartLabel(m), body: m.body, drinks: m.drinks.filter((d) => d.createdAt <= to) }));
        const locale = currentLocale();
        return json({
          night: {
            from,
            to,
            ...summarizeNight(drinks),
            top: sharedDrinks(drinks, drinkNamer(locale), locale),
            chart: buildChartData(series, to, { from: first, to: Math.max(to - (to % HOUR_MS), first + HOUR_MS) }),
          } satisfies GroupNight,
        });
      }),
    },

    // What the owner or an admin pinned on the page. Nobody is notified of it.
    "/api/groups/:group/note": {
      PUT: webManager(async (c, g) => {
        const data = await c.parse(groupNoteRequest);
        if (!data) return fail(400, "bad_request");
        return groups.setNote(g.id, data) ? view(c, g) : fail(422, "invalid_note");
      }),
    },

    // The group's event, and once it is over its recap without names (lib/eventrecap.ts), worked out when asked.
    "/api/groups/:group/event": {
      GET: ifEvents(member((c, g) => {
        const { event } = groups.extras(g.id);
        const over = event && services.deps.now() >= event.to;
        return json({
          name: g.info.name ?? "",
          event,
          recap: over ? eventRecap(groups.yearDrinks(g.id, event.from, event.to), event, currentLocale()) : null,
          minPeople: MIN_PEOPLE,
        } satisfies GroupEventAnswer);
      })),
      PUT: ifEvents(webManager(async (c, g) => {
        const data = await c.parse(groupEventRequest);
        if (!data) return fail(400, "bad_request");
        return groups.setEvent(g.id, data) ? view(c, g) : fail(422, "invalid_event");
      })),
      DELETE: ifEvents(webManager((c, g) => {
        groups.setEvent(g.id, null);
        return view(c, g);
      })),
    },

    // The event for one's own calendar; a copy, which doesn't follow later changes.
    "/api/groups/:group/event/calendar": {
      GET: ifEvents(member((c, g) => eventCalendar(c, g))),
      POST: ifEvents(member((c, g) => asDownloadLink((c) => eventCalendar(c, g))(c))), // a link for Telegram's downloader
    },

    "/api/groups/:group/photo": {
      GET: signedIn(
        limitByAccount("photo")(async (c) => {
          const id = c.param("group", /^[0-9a-f]{32,64}$/);
          // A member, or someone the join check has just confirmed is in the chat (the join card shows the picture).
          if (!id || !(groups.isMemberOf(c.session.accountId, id) || groupJoin.confirmedIn(id, c.session.accountId))) return fail(404, "not_found");
          return photoResponse(await pictures.get(id), 3600);
        }),
      ),
    },

    "/api/groups/:group/me": {
      PATCH: member(async (c, g) => {
        const data = await c.parse(screenPresenceRequest);
        if (!data) return fail(400, "bad_request");
        groups.setScreen(c.user.id, g.id, data.screen);
        return view(c, g);
      }),
    },

    "/api/groups/:group/leave": {
      POST: member((c, g) => {
        groups.leaveGroup(c.user.id, g.id);
        return json({ ok: true });
      }),
    },

    // The owner removes anyone; an admin removes members and inviters.
    "/api/groups/:group/members/:member": {
      DELETE: manager((c, g) => {
        const target = otherMember(c, g);
        if (target instanceof Response) return target;
        if (g.role !== "owner" && canManage(target.role)) return fail(403, "not_owner");
        groups.leaveGroup(target.userId, g.id);
        return json({ ok: true });
      }),

      // { role }: the owner gives any role but its own; an admin makes members inviters and back.
      PATCH: manager(async (c, g) => {
        if (g.info.kind !== "web") return fail(409, "telegram_group");
        const data = await c.parse(memberRoleRequest);
        if (!data) return fail(400, "bad_request");
        const { role } = data;
        const target = otherMember(c, g);
        if (target instanceof Response) return target;
        if (target.role === "owner") return fail(403, "not_owner");
        if (g.role !== "owner" && (canManage(target.role) || role === "admin")) return fail(403, "not_owner");
        groups.setRole(g.id, target.userId, role);
        return view(c, g);
      }),
    },

    "/api/groups/:group/jams": {
      // The owner, an admin or an inviter starts one.
      POST: member(async (c, g) => {
        if (g.info.kind !== "web") return fail(409, "telegram_group");
        if (!canInvite(g.role)) return fail(403, "not_inviter");
        const data = await c.parse(startJamRequest);
        if (!data) return fail(400, "bad_request");
        const made = groups.startJam(g.id, c.user.id, data.hours === null ? null : data.hours * HOUR_MS, cleanJamName(data.name ?? ""));
        if (made === "limit") return fail(409, "too_many_jams");
        services.bus.emit({ groupId: g.id });
        return view(c, g);
      }),
    },
    "/api/groups/:group/jams/:ref": {
      // Its end and name, by those who may end it. An admin may also take it over from whoever
      // started it, so that it outlives their leaving. The link and code stay as they are.
      PATCH: member(async (c, g) => {
        const jam = jamOf(c, g);
        if (!jam) return fail(404, "not_found");
        if (!canManage(g.role) && jam.startedBy !== c.user.id) return fail(403, "not_admin");
        const data = await c.parse(updateJamRequest);
        if (!data) return fail(400, "bad_request");
        const { hours, name, takeOver } = data;
        if (takeOver && !canManage(g.role)) return fail(403, "not_admin");
        groups.updateJam(g.id, jam.ref, {
          ...(hours !== undefined && { durationMs: hours === null ? null : hours * HOUR_MS }),
          ...(name !== undefined && { name: cleanJamName(name) }),
          ...(takeOver && { startedBy: c.user.id }),
        });
        services.bus.emit({ groupId: g.id });
        return view(c, g);
      }),
      DELETE: member((c, g) => {
        const jam = jamOf(c, g);
        if (!jam) return fail(404, "not_found");
        if (!canManage(g.role) && jam.startedBy !== c.user.id) return fail(403, "not_admin");
        groups.endJam(g.id, jam.ref);
        services.bus.emit({ groupId: g.id });
        return view(c, g);
      }),
    },

    // Sharing the jam from Telegram's Mini App: the bot prepares a message for this person (their
    // account's Telegram login) and Telegram's share dialog sends it to a chat they pick. Its link
    // preview is the site's invite card (/liity/<code>, the browser's way in) and its button opens
    // the invite in the Mini App (the site's page without a Main Mini App). Only what the card
    // already shows goes to Telegram: the group's name, the link and when it ends. Only those who
    // may invite.
    "/api/groups/:group/jams/:ref/share": {
      POST: member(async (c, g) => {
        if (!canInvite(g.role)) return fail(403, "not_inviter"); // they aren't shown the link either
        const jam = jamOf(c, g);
        if (!opts.prepareMessage || !jam) return fail(404, "not_found");
        const telegramUserId = telegramUserOf(services, c.user.id);
        if (telegramUserId === null) return fail(409, "no_telegram");
        // It asks Telegram, so it shares the small budget of the other calls that do.
        if (limits.join.hit(`share:${c.user.id}`) !== "ok") return fail(429, "rate_limited");
        const path = `/liity/${jam.code}`;
        const site = `${opts.origin}${path}`;
        const username = typeof opts.botUsername === "function" ? opts.botUsername() : opts.botUsername;
        const button = (opts.botMiniApp?.() && miniAppLink(username, path)) || site;
        const group = g.info.name ?? "Bläkkiskili";
        const id = await opts.prepareMessage(telegramUserId, {
          type: "article",
          id: sharedResultId(), // not a drink to log (bot/inline.ts)
          title: S.jam_share.title.replace("{group}", group), // plain text, not HTML
          input_message_content: {
            message_text: jam.expiresAt === null ? fmt(S.jam_share.text_open, { group }) : fmt(S.jam_share.text, { group, until: dateTime(jam.expiresAt) }),
            parse_mode: "HTML",
            link_preview_options: { url: site, prefer_large_media: true },
          },
          reply_markup: { inline_keyboard: [[{ text: S.jam_share.button, url: button }]] },
        });
        return id ? json({ id }) : fail(502, "telegram_failed");
      }),
    },

    "/api/groups/:group/invite": {
      POST: webOwner((c, g) => json(groups.createInvite(g.id, c.user.id))),

      DELETE: webOwner((_c, g) => {
        groups.revokeInvite(g.id);
        return json({ ok: true });
      }),
    },

    // In a web group the owner, admins and inviters make them; in a Telegram or Discord group any member.
    "/api/groups/:group/screens": {
      POST: member(async (c, g) => {
        if (!canMakeScreens(g.info.kind, g.role)) return fail(403, "not_inviter");
        const body = await c.body();
        // Shows a pikakutsu's QR code: those who make a web group's screens may also invite, and
        // the other kinds have no pikakutsut.
        const jamHash = typeof body?.invite === "string" ? groups.jamHash(g.id, body.invite) : null;
        if (body?.invite !== undefined && !jamHash) return fail(404, "invite_ended");
        const made = screens.create({ groupId: g.id }, c.user.id, lifetime(body?.hours), { cast: body?.cast === true, jamHash });
        return made === "limit" ? fail(409, "too_many_screens") : json(made, 201);
      }),
    },

    // Any member may stop a screen they made; a web group's owner or admin, or a Telegram group's admin, may stop any.
    "/api/groups/:group/screens/:ref": {
      // The QR code a screen shows, while it is on. Showing an invite lets whoever sees the screen
      // join, so only those who may invite choose it, on their own screens or (owner, admins) any.
      PATCH: member(async (c, g) => {
        if (!canInvite(g.role)) return fail(403, "not_inviter");
        const ref = c.param("ref", /^[0-9a-f]{1,64}$/);
        const link = screens.list({ groupId: g.id }).find((l) => l.ref === ref);
        if (!ref || !link) return fail(404, "not_found");
        if (!canManage(g.role) && link.createdBy !== c.user.id) return fail(403, "not_admin");
        const data = await c.parse(updateScreenRequest);
        if (!data) return fail(400, "bad_request");
        const jamHash = data.invite === null ? null : groups.jamHash(g.id, data.invite);
        if (data.invite !== null && !jamHash) return fail(404, "invite_ended");
        screens.setJam(g.id, ref, jamHash);
        services.bus.emit({ groupId: g.id }); // its screens and the members' open pages follow
        return view(c, g);
      }),
      DELETE: member(async (c, g) => {
        const ref = c.param("ref", /^[0-9a-f]{1,64}$/);
        const link = screens.list({ groupId: g.id }).find((l) => l.ref === ref);
        if (!ref || !link) return fail(404, "not_found");
        const allowed = canManage(g.role) || link.createdBy === c.user.id || (g.info.kind === "telegram" && (await groupAdmins.isAdmin(g.id, c.user.id)));
        if (!allowed) return fail(403, "not_admin");
        screens.revoke({ groupId: g.id }, ref);
        return json({ ok: true });
      }),
    },

    // Controls an open screen from the group's page: whoever made its link, or a web group's owner or
    // admin. The link itself can't, as anyone near the screen may have it. A cast has its own menu.
    "/api/groups/:group/screens/:ref/look": {
      PATCH: member(async (c, g) => {
        const ref = c.param("ref", /^[0-9a-f]{1,64}$/);
        const link = screens.list({ groupId: g.id }).find((l) => l.ref === ref);
        if (!ref || !link || link.cast) return fail(404, "not_found");
        if (!canManage(g.role) && link.createdBy !== c.user.id) return fail(403, "not_admin");
        const look = await c.parse(screenLookRequest);
        if (!look) return fail(400, "bad_request");
        return screens.setLook(g.id, ref, look) ? view(c, g) : fail(404, "not_found");
      }),
    },

    "/api/groups/:group/events": {
      GET: member((c, g) => live.stream(c, `g:${g.id}:${c.user.id}`, c.user.id)),
    },
  };
}

const JAM_CODE = /^[A-Za-z0-9_-]{16,64}$/;
export const isJamCode = (code: unknown): code is string => typeof code === "string" && JAM_CODE.test(code);

/** A jam link's code from a request body, or null. */
function jamCode(data: Record<string, unknown> | null): string | null {
  return isJamCode(data?.code) ? data.code : null;
}

/**
 * What a pikakutsu link shows anyone who has it: its /liity page, and its link preview (og.ts).
 * Null when the code is unknown or the jam is over.
 */
export function pikakutsu(services: Services, code: string, locale: Locale = "fi"): { groupId: string; public: Omit<JamPreview, "member" | "groupId"> } | null {
  const jam = services.groups.jamByCode(code);
  const info = jam ? services.groups.get(jam.groupId) : null;
  if (!jam || !info) return null;
  const { event } = services.groups.extras(jam.groupId);
  const starter = jam.startedBy === null ? null : services.groups.memberLabel(jam.groupId, jam.startedBy);
  return {
    groupId: jam.groupId,
    public: {
      groupName: info.name ?? (locale === "en" ? "Group" : locale === "sv" ? "Grupp" : "Ryhmä"),
      // Someone who appears anonymously on screens, or not at all, isn't named to people outside
      // the group either.
      startedBy: starter?.screen === "name" ? chartLabel(starter) : locale === "en" ? "A group member" : locale === "sv" ? "En gruppmedlem" : "Ryhmän jäsen",
      memberCount: info.memberCount,
      expiresAt: jam.expiresAt,
      event: event?.onInvites && services.deps.now() < event.to ? { from: event.from, to: event.to } : null,
      full: !services.groups.hasRoom(jam.groupId),
    },
  };
}

/** The answer to joining a group. */
function joined(r: ReturnType<Services["groups"]["joinJam"]>): Response {
  if (r.ok) return json({ id: r.groupId });
  if (r.reason === "invalid") return fail(404, "invalid_jam");
  return fail(409, r.reason === "full" ? "group_full" : "already_member");
}
