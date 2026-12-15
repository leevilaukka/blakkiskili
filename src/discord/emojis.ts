// The application's own emojis (Discord's application emojis): owned by the app, so they work on
// every server and in DMs without the server having them. Uploaded at start when missing
// (DiscordApi.syncEmojis, from index.ts); each stands in for a Unicode emoji in the bot's texts, so
// the shared Telegram texts stay as they are: the goats around every heading become the kili.
// Until the upload has been seen (or without it, in tests) the Unicode emoji stays.

export interface AppEmojiDef {
  /** The emoji's name on Discord (2–32 characters: letters, digits, underscore). */
  name: string;
  /** The picture, relative to the built website (WEB_DIST): PNG, JPEG or GIF, at most 256 KiB. */
  file: string;
  /** The Unicode emoji it replaces in texts and button labels. */
  replaces: string;
}

export const APP_EMOJIS: readonly AppEmojiDef[] = [{ name: "kili", file: "kili-head-96.jpg", replaces: "🐐" }];

export interface AppEmoji {
  id: string;
  name: string;
}

/** By the Unicode emoji each replaces. */
let inUse = new Map<string, AppEmoji>();

/** The application's emojis as Discord has them (from DiscordApi.syncEmojis); unknown names are ignored. */
export function useAppEmojis(emojis: readonly AppEmoji[]): void {
  const next = new Map<string, AppEmoji>();
  for (const def of APP_EMOJIS) {
    const e = emojis.find((x) => x.name === def.name && /^\d{1,20}$/.test(x.id));
    if (e) next.set(def.replaces, { id: e.id, name: e.name });
  }
  inUse = next;
}

/** Markdown with the app's emojis in place of the Unicode ones they replace. */
export function withAppEmojis(markdown: string): string {
  let out = markdown;
  for (const [unicode, e] of inUse) out = out.replaceAll(unicode, `<:${e.name}:${e.id}>`);
  return out;
}

/** A button label that starts with a replaced emoji: the label without it, and the app's emoji for the button. */
export function labelEmoji(label: string): { label: string; emoji?: AppEmoji } {
  for (const [unicode, e] of inUse) {
    if (label.startsWith(unicode)) return { label: label.slice(unicode.length).trimStart() || e.name, emoji: e };
  }
  return { label };
}
