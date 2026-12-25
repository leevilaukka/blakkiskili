import type { HandleClientError } from "@sveltejs/kit/hooks";
import { reportError } from "#lib/errorreport.ts";
import { takeSource } from "#lib/signupsource.ts";

// Here, as this runs before the router reads the address.
takeSource();

// Errors while loading or showing a page (not 404s and other errors SvelteKit makes itself) go to
// the admins too (#lib/errorreport.ts). Returning nothing keeps SvelteKit's error page as it is.
export const handleError: HandleClientError = ({ error, event, kind }) => {
  if (kind === "unknown") reportError(error, event.route.id);
};
