// Reading a link's ?from= (#lib/auth/signupsource.ts): kept apart from the browser's APIs so
// test/signupsource.test.ts can check it.

import { isSignupSource, type SignupSource } from "#shared/api.ts";

/** What `url`'s ?from= says; null unless it names a known source (the logbook has a `from` of its own). */
export function sourceOfUrl(url: URL): { source: SignupSource; visit: boolean; stripped: string } | null {
  const from = url.searchParams.get("from");
  if (!isSignupSource(from)) return null;
  const rest = new URL(url);
  rest.searchParams.delete("from");
  return { source: from, visit: url.pathname !== "/login" && url.pathname !== "/signup", stripped: rest.pathname + rest.search + rest.hash };
}
