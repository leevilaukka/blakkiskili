// The Spotify test: an ordinary unknown address unless the server marked this page load as a
// tester's (MUSIC_META, src/server/static.ts). So it opens with a full page load only, which also
// brings the policy that lets Spotify's player in.
import { error } from "@sveltejs/kit";
import { spotifyClientId } from "#lib/screen/spotify.svelte.ts";

export function load() {
  const clientId = spotifyClientId();
  if (!clientId) error(404);
  return { clientId };
}
