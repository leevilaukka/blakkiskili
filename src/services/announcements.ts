import type { Locale } from "../i18n.ts";
import type { Announcement } from "../announcements.ts";
import type { Profile } from "./accounts.ts";
import type { Deps } from "./index.ts";

export interface DatedAnnouncement {
  /** publishedAt in epoch ms; unique, and what announcement_seen rows point at. */
  id: number;
  publishedAt: number;
  text: string;
  /** The English text, for those whose bot speaks English (src/i18n.ts); null: the Finnish one for everyone. */
  textEn: string | null;
  showOnWeb: boolean;
  push: boolean;
}

/** An announcement's text in `locale`: the English one when there is one, else the Finnish. */
export const announcementIn = (a: Pick<DatedAnnouncement, "text" | "textEn">, locale: Locale) => (locale === "en" && a.textEn ? a.textEn : a.text);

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
        return { id: publishedAt, publishedAt, text: a.text, textEn: a.textEn ?? null, showOnWeb: a.showOnWeb !== false, push: a.push === true };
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
