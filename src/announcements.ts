// Announcements shown once to every user, on their next private interaction with the bot
// after publishedAt. Users who register later never see older ones.
//
// To announce something: append an entry (newest last) and deploy. `text` is Telegram HTML:
// only <b>, <i>, <code> and <a href="..."> tags; escape & < > as &amp; &lt; &gt;.
//
// On the website the same text is shown as a banner. With `push: true` it is also sent at publish
// time, as one message: Telegram, else Discord DM, else Web Push. A delivery on any channel counts,
// so a notice isn't repeated elsewhere. Keep publishedAt unique: it is the announcement's id.
//
// Examples:
//   { publishedAt: "2026-12-01T12:00:00+02:00", text: "Uutta: /kuvaaja piirtää nyt myös ennusteen!" },
//   { publishedAt: "2026-12-02T18:00:00+02:00", text: "Bläkkiskili täyttää vuosia!", push: true },

export interface Announcement {
  publishedAt: string; // ISO 8601 with offset, unique
  text: string;
  /** Show it as a banner on the website too (default true). The bot still sends it either way. */
  showOnWeb?: boolean;
  /** Send it at publish time too, without waiting for the next use (default false; for bigger news only). */
  push?: boolean;
}

export const ANNOUNCEMENTS: Announcement[] = [];
