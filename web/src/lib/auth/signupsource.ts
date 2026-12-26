// Where a new person came from: a known link on another site, "/?from=<source>" (SIGNUP_SOURCES).
// The visit and the account made after it are counted per day, without who (services/stats.ts).
//
// It is kept only in this page's memory, never in the browser's storage. Signing in with a provider
// or Telegram leaves the page: both come back to /login or /signup with ?from= again (the server's
// redirects, Telegram's return address), which isn't a new visit.

import type { SignupSource } from "#shared/api.ts";
import { sourceOfUrl } from "./signupsource-core.ts";

let source: SignupSource | null = null;
let visit = false;

/** Reads the source off the address, before SvelteKit reads it (hooks.client.ts). */
export function takeSource() {
  const found = sourceOfUrl(new URL(location.href));
  if (!found) return;
  ({ source, visit } = found);
  history.replaceState(history.state, "", found.stripped);
}

/** The source if this page load was a visit through its link, once. */
export function takeVisit(): SignupSource | null {
  const visited = visit ? source : null;
  visit = false;
  return visited;
}

export const signupSource = (): SignupSource | undefined => source ?? undefined;

/** An account was made: the next one from this page would not be the link's doing. */
export function forgetSource() {
  source = null;
}
