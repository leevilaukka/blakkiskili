import { MUSIC_META } from "#shared/music.ts";

/**
 * The Spotify app's client id the server put in this page for a tester; null on every other page and
 * for everyone else. On its own so that the layout, which asks it, doesn't bring the player to every page.
 */
export const spotifyClientId = (): string | null =>
  typeof document === "undefined" ? null : (document.querySelector<HTMLMetaElement>(`meta[name="${MUSIC_META}"]`)?.content ?? null);
