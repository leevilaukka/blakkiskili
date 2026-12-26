// The Spotify test (SPOTIFY_CLIENT_ID, .claude/rules/spotify-test.md): what the server and the page agree on.

/** The screen with a Spotify player. For everyone but the testers it is an address that doesn't exist. */
export const MUSIC_PATH = "/screen/music";
/** The <meta> the server adds to that page's shell for a tester; its content is the Spotify app's client id. */
export const MUSIC_META = "kili-music";
/** Where Spotify's cover pictures come from: songs' from the first, playlists' from any (its docs name only the first). A picture from elsewhere isn't shown. */
export const COVER_HOSTS = ["https://i.scdn.co", "https://mosaic.scdn.co", "https://image-cdn-ak.spotifycdn.com", "https://image-cdn-fa.spotifycdn.com"];
