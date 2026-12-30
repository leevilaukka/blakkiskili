// The website installed as an app (PWA): the page says when it runs in the app's own window, and
// what came of the install prompt (web/src/lib/app/install.svelte.ts). Only for the admin page's
// counts: a session is marked as opened in the app (it goes with the session), and the prompt's
// events are daily totals without who. Loading times (shared/pagespeed.ts) are counted the same way.

import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { limitByAccount, limitByIp, open, signedIn, userOrVisitor } from "./guards.ts";
import { installEventRequest, pageSpeedRequest } from "../schemas.ts";

export function appRoutes({ services, auth }: Api): Routes {
  return {
    // For the curious (web/static/humans.txt tells of them): RFC 2324's teapot, which is a goat. The
    // RFC's own method is BREW, but Bun answers 501 to a method it doesn't know before any route
    // sees it, so it comes in the usual override header.
    "/api/coffee": {
      GET: open((c) => {
        const brew = c.req.headers.get("x-http-method-override")?.toUpperCase() === "BREW";
        return json({ error: "teapot", message: brew ? "Luit RFC:n. Kunnioitettavaa. Kili on silti teekannu." : "Bäää. Kili ei keitä kahvia." }, 418);
      }),
    },
    "/api/tea": {
      GET: open(() => json({ message: "Vihdoin joku kysyy oikein." })),
    },

    // This session was opened in the installed app's window.
    "/api/app/opened": {
      POST: signedIn(
        limitByAccount("api")((c) => {
          services.webSessions.markApp(c.sessionToken);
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

    // How fast a page load was (web/src/lib/app/pagespeed.ts): counted by steps, from anyone, who
    // isn't asked. A made-up one can only skew the admins' numbers.
    "/api/page-speed": {
      POST: open(limitByIp("api", "speed:")(async (c) => {
        const load = await c.parse(pageSpeedRequest);
        if (!load) return fail(400, "bad_request");
        services.stats.recordPageSpeed(load);
        return json({ ok: true });
      })),
    },
  };
}
