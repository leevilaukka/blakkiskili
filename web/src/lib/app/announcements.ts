// The announcement banner: announcements not served on any channel yet. Loading it is harmless;
// dismissing marks the shown ones seen, which also stops the bot from sending them later.

import { api } from "../api.ts";
import { session } from "../session.svelte.ts";

/** Loads the banner after sign-in. A failure (offline, rate limited) leaves it empty. */
export async function loadAnnouncements() {
  if (session.local || !session.me) {
    session.announcements = [];
    return;
  }
  const res = await api.announcements().catch(() => null);
  if (res) session.announcements = res.announcements;
}

/** Hides the banner and records it as served; a failed call leaves it unseen on the server. */
export async function dismissAnnouncements() {
  if (session.announcements.length === 0) return;
  session.announcements = [];
  await api.markAnnouncementsSeen().catch(() => {});
}
