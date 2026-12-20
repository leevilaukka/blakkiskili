// The website installed as an app (PWA): the page says when it runs in the app's own window, and
// what came of the install prompt (web/src/lib/install.svelte.ts). Only for the admin page's
// counts: a session is marked as opened in the app (it goes with the session), and the prompt's
// events are daily totals without who.

import { APP_INSTALL_EVENTS, APP_INSTALL_METHODS, APP_INSTALL_SOURCES, type AppInstallEventRequest } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { limitByAccount, signedIn, userOrVisitor } from "./guards.ts";

const oneOf = <T extends string>(list: readonly T[], x: unknown): x is T => (list as readonly unknown[]).includes(x);

/** The request's event, or null. */
export function installEvent(data: Record<string, unknown> | null): AppInstallEventRequest | null {
  if (!data) return null;
  const { event, source, method } = data;
  if (!oneOf(APP_INSTALL_EVENTS, event) || !oneOf(APP_INSTALL_SOURCES, source) || !oneOf(APP_INSTALL_METHODS, method)) return null;
  return { event, source, method };
}

export function appRoutes({ services, auth }: Api): Routes {
  return {
    // This session was opened in the installed app's window.
    "/api/app/opened": {
      POST: signedIn(
        limitByAccount("api")((c) => {
          services.webSessions.markApp(c.sessionToken!);
          return json({ ok: true });
        }),
      ),
    },

    // The install prompt: counted for signed-in people, and for local accounts' visitors when
    // those are on (they have no session but see the prompt too).
    "/api/app/install-event": {
      POST: userOrVisitor(auth.local)(async (c) => {
        const e = installEvent(await c.body());
        if (!e) return fail(400, "bad_request");
        services.stats.recordAppInstall(e.event, e.source, e.method);
        return json({ ok: true });
      }),
    },
  };
}
