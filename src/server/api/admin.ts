// The admin page: statistics, moderating user-added barcode products (fixing or removing them),
// verifying the people who add good ones (no limit on adding), restricting accounts that misbehave
// (src/services/restrictions.ts), and letting a web group grow bigger for an event.

import { withLocale } from "../../i18n.ts";
import { PRODUCTS_PER_ACCOUNT, type CustomProduct } from "../../services/customproducts.ts";
import { BIG_GROUP_LIMITS, MAX_WEB_GROUP_MEMBERS, type GroupInfo } from "../../services/groups.ts";
import type { Services } from "../../services/index.ts";
import { isRestrictionScope, RESTRICTION_MAX_MS } from "../../services/restrictions.ts";
import { restrictionText } from "../../bot/restricted.ts";
import { invitePathFromUrl } from "../../lib/sharetarget.ts";
import { DAY_MS } from "../../lib/units.ts";
import { TOP_DRINK_MIN_ACCOUNTS } from "../../services/stats.ts";
import type { AdminAccount, AdminAdder, AdminGroup, AdminGrowth, AdminLoadNow, AdminLoadView, AdminProduct, AdminTrends, AdminView } from "../../../shared/api.ts";
import { S } from "../../strings.ts";
import { announcementText } from "../announcements.ts";
import { fail, json } from "../http.ts";
import { productInput } from "./barcodes.ts";
import type { Api, Ctx, Routes } from "./context.ts";
import { admin, adminWatching } from "./guards.ts";
import { adminFindGroupRequest, adminGroupLimitRequest, trustAdderRequest } from "../schemas.ts";

/** Adders show up on the admin page from this many products (80 % of the limit), to be verified. */
export const ADDERS_SHOWN_FROM = Math.ceil(PRODUCTS_PER_ACCOUNT * 0.8);

/** An account's handle on the admin page: the account id stays on the server. */
const accountRef = (services: Services, accountId: string) => services.deps.crypto.webTokenKey(`account:${accountId}`).slice(0, 16);
const REF = /^[0-9a-f]{16}$/;

const toAdminProduct = (services: Services, names: Map<string, string>, c: CustomProduct): AdminProduct => ({
  ean: c.ean,
  kind: c.kind,
  name: c.name,
  sizeL: c.sizeL,
  abv: c.abv,
  kcal100: c.kcal100,
  orphan: c.addedBy === null,
  adderRef: c.addedBy === null ? null : accountRef(services, c.addedBy),
  adderName: c.addedBy === null ? null : (names.get(c.addedBy) ?? null),
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

const toAdminGroup = (g: GroupInfo): AdminGroup => ({
  id: g.id,
  name: g.name ?? "?",
  memberCount: g.memberCount,
  limit: g.memberLimit ?? MAX_WEB_GROUP_MEMBERS,
});

const ean = (c: Ctx) => c.param("ean", /^\d{8,14}$/);

export function adminRoutes({ services, live, now, opts, limits, isAdminAccount }: Api): Routes {
  const { customProducts, restrictions, adminActions, groups } = services;

  /** The account behind a handle: any account, so every id is tried (admins only, and rarely). */
  const accountByRef = (ref: string | null): string | null => {
    if (!ref) return null;
    const ids = services.deps.db.query("SELECT id FROM users").all() as { id: string }[];
    return ids.find((r) => accountRef(services, r.id) === ref)?.id ?? null;
  };

  const toAdminAccount = (accountId: string): AdminAccount | null => {
    const p = services.accounts.get(accountId);
    if (!p) return null;
    return {
      ref: accountRef(services, accountId),
      name: p.name,
      fullName: p.fullName,
      logins: services.identities.list(accountId).map((i) => i.platform),
      admin: isAdminAccount(accountId),
      restrictions: restrictions.forAccount(accountId),
    };
  };

  /** What a range of time, ?from= and ?to=, gives. */
  const overRange = (view: (from?: number, to?: number) => object) => (c: Ctx) => {
    const [from, to] = ["from", "to"].map((name) => {
      const text = c.url.searchParams.get(name);
      return text === null ? undefined : /^\d{1,14}$/.test(text) ? Number(text) : null;
    });
    if (from === null || to === null || (from !== undefined && from >= Math.min(to ?? Infinity, now() + 1))) return fail(400, "bad_request");
    return json(view(from, to));
  };

  return {
    "/api/admin": { GET: admin(overview) },

    // The trend charts over any range, in milliseconds: ?from= (left out: since the first account) and ?to=.
    "/api/admin/trends": { GET: admin(overRange((from, to) => services.stats.trends(from, to) satisfies AdminTrends)) },

    // Whether people and groups stay, with charts over such a range: totals only, nobody's data.
    "/api/admin/growth": { GET: admin(overRange((from, to) => services.growth.view(from, to) satisfies AdminGrowth)) },

    // How the bots and the site have been doing in the last days: numbers only, nobody's data.
    "/api/admin/load": { GET: admin(() => (opts.loadHistory ? json(opts.loadHistory.view(live.viewers()) satisfies AdminLoadView) : fail(404, "not_found"))) },
    "/api/admin/load/now": { GET: adminWatching(() => (opts.loadHistory ? json(opts.loadHistory.live(live.viewers()) satisfies AdminLoadNow) : fail(404, "not_found"))) },

    "/api/admin/products/:ean": {
      // Fixes a product (after a report, say). Only one that still exists: this never adds one.
      PUT: admin(async (c) => {
        const existing = customProducts.get(ean(c) ?? "");
        if (!existing) return fail(404, "not_found");
        const input = productInput(await c.body());
        if (input instanceof Response) return input;
        const r = customProducts.save({ ean: existing.ean, ...input }, c.user.id, true);
        if (!r.ok) return r.reason === "restricted" ? fail(403, "products_restricted") : fail(422, "no_serving");
        console.log(`Custom barcode product edited (admin): ${r.product.ean} ${JSON.stringify(r.product.name)}`);
        return json({ ok: true });
      }),
      DELETE: admin((c) => {
        const code = ean(c);
        return code && customProducts.delete(code, c.user.id, true) ? json({ ok: true }) : fail(404, "not_found");
      }),
    },

    // Verify an adder (no limit on adding products), or take it back.
    "/api/admin/adders/:ref": {
      PUT: admin(async (c) => {
        const ref = c.param("ref", /^[0-9a-f]{16}$/);
        const data = await c.parse(trustAdderRequest);
        if (!data) return fail(400, "bad_request");
        const { trusted } = data;
        const adder = ref ? customProducts.adders().find((a) => accountRef(services, a.accountId) === ref) : undefined;
        if (!adder) return fail(404, "not_found");
        // Newly verified: they hear it from the bot, so they know they can add more.
        const changed = customProducts.setTrusted(adder.accountId, trusted);
        if (changed) adminActions.record(c.user.id, { kind: trusted ? "verify" : "unverify" });
        // In the person's language (the website itself is Finnish).
        const message = withLocale(services.accounts.localeOf(adder.accountId), () => S.custom.verified_user);
        const notified = changed && trusted ? ((await opts.messageAccount?.(adder.accountId, message)) ?? false) : false;
        return json({ ok: true, notified });
      }),
    },

    // A web group by a link its people sent, to its page or a pikakutsu: an admin needn't be in it,
    // and sees only its name and size. Told and limited as looking up an account is.
    "/api/admin/groups/find": {
      POST: admin(async (c) => {
        const data = await c.parse(adminFindGroupRequest);
        if (!data) return fail(400, "bad_request");
        const [, page, id] = /^\/(groups|liity)\/([^/]+)$/.exec(invitePathFromUrl(data.link.trim(), opts.origin) ?? "") ?? [];
        if (!id) return fail(422, "invalid_group_link");
        if (limits.adminFind.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
        const found = groups.get(page === "groups" ? id : (groups.jamByCode(id)?.groupId ?? ""));
        adminActions.record(c.user.id, { kind: "find_group", found: found !== null });
        if (!found) return fail(404, "not_found");
        return found.kind === "web" ? json(toAdminGroup(found)) : fail(422, "no_group_limit");
      }),
    },

    // How many members a web group takes (an event's group may need more than usual).
    "/api/admin/groups/:group/limit": {
      PUT: admin(async (c) => {
        const id = c.param("group", /^[0-9a-f]{32}$/);
        const data = await c.parse(adminGroupLimitRequest);
        if (!data) return fail(400, "bad_request");
        const { limit } = data;
        if (limit !== null && !BIG_GROUP_LIMITS.includes(limit)) return fail(422, "bad_request");
        const group = id ? groups.get(id) : null;
        if (group?.kind !== "web") return fail(404, "not_found");
        if (groups.setMemberLimit(group.id, limit)) {
          console.log(`Admin set a web group's member limit: ${limit ?? "the ordinary"}`);
          adminActions.record(c.user.id, { kind: "group_limit", limit: limit ?? MAX_WEB_GROUP_MEMBERS });
        }
        return json(toAdminGroup(groups.get(group.id)!));
      }),
    },

    // An account by one of its logins: a Telegram user id, or discord:<user id>. The admins hear of
    // it, found or not (either answer tells something), and there are only so many an hour.
    "/api/admin/accounts/find": {
      POST: admin(async (c) => {
        const login = (await c.body())?.login;
        const m = typeof login === "string" ? /^(?:(telegram|discord):)?(\d{1,20})$/.exec(login.trim().toLowerCase()) : null;
        if (!m) return fail(422, "invalid_login");
        if (limits.adminFind.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
        const platform = m[1] === "discord" ? "discord" : "telegram";
        const key = services.identities.key({ platform, platformUserId: platform === "telegram" ? Number(m[2]) : m[2]! });
        const account = services.accounts.byIdentity(key);
        const found = account ? toAdminAccount(account.id) : null;
        adminActions.record(c.user.id, { kind: "find", found: found !== null });
        return found ? json(found) : fail(404, "not_found");
      }),
    },

    // Restricts the account (or changes how long), and tells them through the bot.
    "/api/admin/accounts/:ref/restrictions": {
      PUT: admin(async (c) => {
        const id = accountByRef(c.param("ref", REF));
        if (!id) return fail(404, "not_found");
        const data = await c.body();
        const scope = data?.scope;
        const hours = data?.hours;
        if (!isRestrictionScope(scope)) return fail(422, "bad_request");
        if (hours !== null && !(typeof hours === "number" && Number.isInteger(hours) && hours >= 1 && hours * 3600_000 <= RESTRICTION_MAX_MS)) {
          return fail(422, "bad_request");
        }
        if (isAdminAccount(id)) return fail(409, "admin");
        const until = hours === null ? null : now() + hours * 3600_000;
        restrictions.set(id, scope, until);
        if (scope === "all") live.endOwner(id); // its open pages find out at once
        console.log(`Admin restricted an account: ${scope}, ${hours === null ? "until lifted" : `${hours} h`}`);
        adminActions.record(c.user.id, { kind: "restrict", scope, until });
        const message = withLocale(services.accounts.localeOf(id), () => restrictionText({ scope, until, createdAt: now() }));
        const notified = (await opts.messageAccount?.(id, message)) ?? false;
        return json({ ok: true, notified, account: toAdminAccount(id) });
      }),
    },

    "/api/admin/accounts/:ref/restrictions/:scope": {
      DELETE: admin((c) => {
        const id = accountByRef(c.param("ref", REF));
        const scope = c.param("scope", /^[a-z]{1,10}$/);
        if (!id || !isRestrictionScope(scope)) return fail(404, "not_found");
        if (!restrictions.lift(id, scope)) return fail(404, "not_found");
        console.log(`Admin lifted an account's restriction: ${scope}`);
        adminActions.record(c.user.id, { kind: "lift", scope });
        return json({ ok: true, account: toAdminAccount(id) });
      }),
    },

    // The reports: the admin has handled them (fixed the product, or found nothing wrong).
    "/api/admin/products/:ean/reports": {
      DELETE: admin((c) => {
        const code = ean(c);
        if (!code) return fail(404, "not_found");
        const product = customProducts.get(code);
        const cleared = customProducts.clearReports(code);
        if (product && cleared > 0) adminActions.record(c.user.id, { kind: "reports_cleared", name: product.name, ean: product.ean });
        return json({ ok: true, cleared });
      }),
    },

    // A problem or an idea someone sent: the admin has handled it (another one may have been first).
    "/api/admin/feedback/:id": {
      DELETE: admin((c) => {
        const id = c.param("id", /^\d{1,15}$/);
        if (!id) return fail(404, "not_found");
        services.feedback.clear(Number(id), c.user.id);
        return json({ ok: true });
      }),
    },
  };

  function overview() {
    const adders = customProducts.adders();
    const names = new Map(adders.map((a) => [a.accountId, a.name]));
    const g = services.stats.global();
    const w = services.stats.web();
    const view: AdminView = {
      now: now(),
      bot: {
        users: g.users,
        usersByLocale: g.usersByLocale,
        newUsers7: g.newUsers7,
        newUsers30: g.newUsers30,
        activeUsers7: g.activeUsers7,
        activeUsers14: g.activeUsers14,
        activeUsers30: g.activeUsers30,
        groups: g.groups,
        telegramGroups: g.telegramGroups,
        discordGroups: g.discordGroups,
        activeGroups7: g.activeGroups7,
        activeGroups14: g.activeGroups14,
        activeGroups30: g.activeGroups30,
        groupMembers: g.groupMembers,
        drinks: g.drinks,
        drinks7: g.drinks7,
        drinks30: g.drinks30,
        drinks24h: w.drinks24h,
        favorites: g.favorites,
        calibrationReadings: g.calibrationReadings,
        calibrationAccounts: g.calibrationAccounts,
        alcoholGrams: g.alcoholGrams,
        identityPlatforms: g.identityPlatforms,
        dailyActivity: services.stats.dailyActivity(),
        hourlyActivity: services.stats.hourlyActivity(72),
        commandUsage: services.stats.commandUsage(),
        distributions: services.stats.distributions30(),
        topDrinks: {
          minAccounts: TOP_DRINK_MIN_ACCOUNTS,
          last30: services.stats.topDrinks(now() - 30 * DAY_MS),
          total: services.stats.topDrinks(),
        },
        top: g.top,
      },
      web: {
        sessions: w.sessions,
        accounts: w.accounts,
        activeAccounts1: w.activeAccounts1,
        activeAccounts7: w.activeAccounts7,
        activeAccounts30: w.activeAccounts30,
        sessions7: w.sessions7,
        sessions30: w.sessions30,
        liveViewers: live.viewers(),
        webGroups: w.webGroups,
        webGroups30: w.webGroups30,
        screenLinks: w.screenLinks,
        screenLinks30: w.screenLinks30,
        activeJams: w.activeJams,
      },
      alkometriikka: services.stats.featureUsage(),
      app: services.stats.appUsage(),
      api: services.stats.apiUsage(),
      pageSpeed: services.stats.pageSpeed(),
      signupSources: services.stats.signupSources(),
      localAccounts: services.stats.localAccounts(),
      yearReview: services.stats.yearReviewUsage(),
      groupYearReview: services.stats.yearReviewUsage(true),
      catalogue: { ready: services.products.ready, drinks: services.products.count },
      announcements: services.announcements.reach().map((a) => ({
        publishedAt: a.publishedAt,
        title: announcementText(a.text).split("\n")[0]!,
        push: a.push,
        eligible: a.eligible,
        seen: a.seen,
      })),
      customProducts: {
        total: customProducts.count(),
        items: customProducts.list().map((p) => toAdminProduct(services, names, p)),
      },
      reported: customProducts.reported().map((r) => ({ ...toAdminProduct(services, names, r.product), reports: r.reports })),
      feedback: services.feedback.list(),
      adders: {
        limit: PRODUCTS_PER_ACCOUNT,
        shownFrom: ADDERS_SHOWN_FROM,
        items: adders
          .filter((a) => a.trustedSince !== null || a.products >= ADDERS_SHOWN_FROM)
          .map(
          (a): AdminAdder => ({
            ref: accountRef(services, a.accountId),
            name: a.name,
            fullName: a.fullName,
            products: a.products,
            openReports: a.openReports,
            lastAddedAt: a.lastAddedAt,
            trusted: a.trustedSince !== null,
          }),
        ),
      },
      bigGroups: { ordinary: MAX_WEB_GROUP_MEMBERS, limits: [...BIG_GROUP_LIMITS], items: groups.bigGroups().map(toAdminGroup) },
      restricted: [...new Set(restrictions.list().map((r) => r.accountId))].flatMap((id) => toAdminAccount(id) ?? []),
    };
    return json(view);
  }
}
