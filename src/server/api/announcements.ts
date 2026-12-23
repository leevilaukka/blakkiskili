// Announcements on the website: a banner for notices the account hasn't been served yet, on any
// channel. Dismissing marks only the ones the banner showed, so a Telegram-only announcement is
// still sent by the bot (src/services/announcements.ts, src/bot/index.ts).

import type { AnnouncementsView, AnnouncementView } from "../../../shared/api.ts";
import type { Profile } from "../../services/accounts.ts";
import { announcementIn, announcementLinks, type DatedAnnouncement } from "../../services/announcements.ts";
import { currentLocale } from "../../i18n.ts";
import { announcementRuns } from "../announcements.ts";
import { json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { user } from "./guards.ts";

export function announcementView(a: DatedAnnouncement): AnnouncementView {
  const locale = currentLocale();
  return { id: a.id, publishedAt: a.publishedAt, runs: announcementRuns(announcementIn(a, locale)), links: announcementLinks(a, locale) };
}

export function announcementRoutes({ services }: Api): Routes {
  const shownOnWeb = (profile: Profile) => services.announcements.unseen(profile).filter((a) => a.showOnWeb);

  return {
    "/api/announcements": {
      GET: user((c) => json({ announcements: shownOnWeb(c.user).map(announcementView) } satisfies AnnouncementsView)),
    },

    // The banner's close button: everything it showed counts as served, so the bot won't send it.
    "/api/announcements/seen": {
      POST: user((c) => {
        services.announcements.markSeen(
          c.user.id,
          shownOnWeb(c.user).map((a) => a.id),
        );
        return json({ ok: true });
      }),
    },
  };
}
