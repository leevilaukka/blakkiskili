import type { Reroute } from "@sveltejs/kit/hooks";

// Discord opens an Activity at the URL mapping's root with its launch parameters (frame_id,
// instance_id…). The server redirects that to /discord, but Discord's proxy follows the redirect
// itself, so the address stays /?frame_id=…: render the Activity's page for it, keeping the query
// the Embedded App SDK reads. The query is the same check as `isActivityLaunch` in src/server/static.ts.
export const reroute: Reroute = ({ url }) => {
  if (url.pathname === "/" && url.searchParams.has("frame_id") && url.searchParams.has("instance_id")) return "/discord";
};
