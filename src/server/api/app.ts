// The website installed as an app (PWA): the page says when it runs in the app's own window, and
// what came of the install prompt (web/src/lib/app/install.svelte.ts). Only for the admin page's
// counts: a session is marked as opened in the app (it goes with the session), and the prompt's
// events are daily totals without who.

import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { limitByAccount, signedIn, userOrVisitor } from "./guards.ts";
import { installEventRequest } from "../schemas.ts";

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
        const e = await c.parse(installEventRequest);
        if (!e) return fail(400, "bad_request");
        services.stats.recordAppInstall(e.event, e.source, e.method);
        return json({ ok: true });
      }),
    },
  };
}
