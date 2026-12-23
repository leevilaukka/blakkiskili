import type { Locale } from "../i18n.ts";
import type { Announcement, AnnouncementButton } from "../announcements.ts";
import { startParam } from "../../shared/startapp.ts";
import type { Profile } from "./accounts.ts";
import type { Deps } from "./index.ts";

export interface DatedAnnouncement {
  /** publishedAt in epoch ms; unique, and what announcement_seen rows point at. */
  id: number;
  publishedAt: number;
  text: string;
  /** The English text, for those whose bot speaks English (src/i18n.ts); null: the Finnish one for everyone. */
  textEn: string | null;
  /** The Swedish text, for those whose bot speaks Swedish; null: the Finnish one. */
  textSv: string | null;
  showOnWeb: boolean;
  push: boolean;
  buttons: AnnouncementButton[];
}

const MAX_BUTTONS = 5;

/** The buttons of `announcements` as keyboard rows (one button each) in `locale`; for both bots. */
export function announcementKeyboard(
  announcements: readonly Pick<DatedAnnouncement, "buttons">[],
  locale: Locale,
  /** Telegram's: a Mini App link for a page of the site, or null where there is none (Discord, no Main Mini App). */
  appLink: (path: string) => string | null = () => null,
): ({ text: string; url: string } | { text: string; callback_data: string })[][] {
  return announcements
    .flatMap((a) => a.buttons)
    .slice(0, MAX_BUTTONS)
    .map((b) => {
      const text = buttonText(b, locale);
      if (!b.url) return [{ text, callback_data: `m:${b.node}` }];
      return [{ text, url: (b.miniapp && appLink(b.miniapp)) || b.url }];
    });
}

/** A button's label in `locale`: that language's when there is one, else the Finnish. */
export const buttonText = (b: AnnouncementButton, locale: Locale) => (locale === "en" && b.textEn) || (locale === "sv" && b.textSv) || b.text;

/** The website banner's buttons: the links (a menu node has nothing to open there), a page of the site as its path. */
export function announcementLinks(a: Pick<DatedAnnouncement, "buttons">, locale: Locale): { text: string; href: string }[] {
  return a.buttons.flatMap((b) => (b.url ? [{ text: buttonText(b, locale), href: b.miniapp ?? b.url }] : []));
}

/** The page of the site a Web Push tap opens: the first button that leads to one, else the front page. */
export function announcementPage(a: Pick<DatedAnnouncement, "buttons">, origin?: string): string {
  for (const b of a.buttons) {
    if (b.miniapp) return b.miniapp;
    const url = b.url ? new URL(b.url) : null;
    if (url && url.origin === origin) return `${url.pathname}${url.search}${url.hash}`;
  }
  return "/";
}

/** An announcement's text in `locale`: that language's when there is one, else the Finnish. */
export const announcementIn = (a: Pick<DatedAnnouncement, "text" | "textEn" | "textSv">, locale: Locale) =>
  (locale === "en" && a.textEn) || (locale === "sv" && a.textSv) || a.text;

function checkButtons(a: Announcement): AnnouncementButton[] {
  const buttons = a.buttons ?? [];
  if (buttons.length > MAX_BUTTONS) throw new Error(`Announcement ${a.publishedAt} has over ${MAX_BUTTONS} buttons`);
  for (const b of buttons) {
    if (!b.text || !!b.url === !!b.node) throw new Error(`Announcement ${a.publishedAt}: a button needs text and one of url, node`);
    if (b.url && !/^https:\/\//.test(b.url)) throw new Error(`Announcement ${a.publishedAt}: button url must be https`);
    if (b.miniapp && (!b.url || !startParam(b.miniapp))) throw new Error(`Announcement ${a.publishedAt}: miniapp needs a url and a page startapp links know`);
    if (b.node && `m:${b.node}`.length > 64) throw new Error(`Announcement ${a.publishedAt}: button node too long`);
  }
  return buttons;
}

export class Announcements {
  private readonly list: DatedAnnouncement[];

  constructor(
    private readonly deps: Deps,
    list: readonly Announcement[],
  ) {
    this.list = list
      .map((a) => {
        const publishedAt = Date.parse(a.publishedAt);
        if (!Number.isFinite(publishedAt)) throw new Error(`Bad announcement date: ${a.publishedAt}`);
        return { id: publishedAt, publishedAt, text: a.text, textEn: a.textEn ?? null, textSv: a.textSv ?? null, showOnWeb: a.showOnWeb !== false, push: a.push === true, buttons: checkButtons(a) };
      })
      .sort((a, b) => a.publishedAt - b.publishedAt);
    const ids = new Set<number>();
    for (const a of this.list) {
      if (ids.has(a.id)) throw new Error(`Two announcements have publishedAt ${a.publishedAt}`);
      ids.add(a.id);
    }
  }

  /**
   * Published (not future-dated) announcements the user hasn't been served yet, oldest first.
   * `users.announcements_seen_at` stops new accounts from getting the backlog; the
   * `announcement_seen` rows record what a channel (bot, banner, push) actually delivered.
   */
  unseen(profile: Profile): DatedAnnouncement[] {
    const now = this.deps.now();
    const rows = this.deps.db.query("SELECT announcement_id FROM announcement_seen WHERE user_id = ?").all(profile.id) as {
      announcement_id: number;
    }[];
    const seen = new Set(rows.map((r) => r.announcement_id));
    return this.list.filter((a) => a.publishedAt > profile.announcementsSeenAt && a.publishedAt <= now && !seen.has(a.id));
  }

  /**
   * The accounts the announcement job should send to: those with a published "push: true"
   * announcement not yet served, after their signup and after the last one found undeliverable,
   * with messages on and a Telegram or Discord login or a push subscription. One query, and none
   * at all while no push announcement is published, instead of reading every account each run.
   */
  pushCandidates(): string[] {
    const now = this.deps.now();
    const ids = this.list.filter((a) => a.push && a.publishedAt <= now).map((a) => a.id);
    if (ids.length === 0) return [];
    const rows = this.deps.db
      .query(
        `SELECT DISTINCT u.id FROM users u, json_each(?) a
         WHERE u.announcement_messages = 1
           AND u.announcements_seen_at < a.value AND u.announcements_unreachable_at < a.value
           AND NOT EXISTS (SELECT 1 FROM announcement_seen s WHERE s.user_id = u.id AND s.announcement_id = a.value)
           AND (EXISTS (SELECT 1 FROM identities i WHERE i.account_id = u.id AND i.platform IN ('telegram', 'discord'))
             OR EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.account_id = u.id))`,
      )
      .all(JSON.stringify(ids)) as { id: string }[];
    return rows.map((r) => r.id);
  }

  /** No channel reached the account: the job skips push announcements up to `upTo` (an id) from now on. */
  markUnreachable(userId: string, upTo: number): void {
    this.deps.db
      .query("UPDATE users SET announcements_unreachable_at = max(announcements_unreachable_at, ?) WHERE id = ?")
      .run(upTo, userId);
  }

  /** For the job: the account's unseen push announcements it hasn't given up on, oldest first. */
  pushDue(profile: Profile): DatedAnnouncement[] {
    const row = this.deps.db.query("SELECT announcements_unreachable_at AS at FROM users WHERE id = ?").get(profile.id) as
      | { at: number }
      | null;
    const floor = row?.at ?? 0;
    return this.unseen(profile).filter((a) => a.push && a.publishedAt > floor);
  }

  /**
   * For the admin page: each published announcement, newest first, with how many accounts could
   * get it (registered before it) and how many of those a channel has served it to. Totals only.
   */
  reach(): (DatedAnnouncement & { eligible: number; seen: number })[] {
    const now = this.deps.now();
    const count = this.deps.db.query(
      `SELECT COUNT(*) AS eligible, COUNT(s.user_id) AS seen FROM users u
       LEFT JOIN announcement_seen s ON s.user_id = u.id AND s.announcement_id = ?1
       WHERE u.announcements_seen_at < ?1`,
    );
    return this.list
      .filter((a) => a.publishedAt <= now)
      .reverse()
      .map((a) => ({ ...a, ...(count.get(a.id) as { eligible: number; seen: number }) }));
  }

  /** Marks exactly the announcements a channel delivered; row ids are `DatedAnnouncement.id`. */
  markSeen(userId: string, ids: readonly number[]): void {
    if (ids.length === 0) return;
    const now = this.deps.now();
    const insert = this.deps.db.query(
      "INSERT INTO announcement_seen (user_id, announcement_id, seen_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
    );
    this.deps.db.transaction(() => {
      for (const id of ids) insert.run(userId, id, now);
    })();
  }
}
