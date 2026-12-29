// Web Push subscriptions from the settings page. The server sends a push when an inactive
// account with no chat login is about to be deleted (src/bot/inactivity.ts, src/server/webpush.ts).
// A subscription belongs to the signed-in account, never to an id in the request.

import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { signedIn, user } from "./guards.ts";
import { renewPushRequest, subscribeRequest, unsubscribeRequest } from "../schemas.ts";

export function pushRoutes({ services, opts }: Api): Routes {
  return {
    // The application server key the browser subscribes with (null when Web Push is off).
    "/api/push/key": {
      GET: signedIn((_c) => json({ key: opts.pushPublicKey ?? null })),
    },

    "/api/push/subscribe": {
      POST: user(async (c) => {
        const sub = await c.parse(subscribeRequest);
        if (!sub) return fail(400, "bad_request");
        services.push.upsert(c.user.id, { endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth });
        return json({ ok: true });
      }),
    },

    // Sent by the browser itself, not a tap in Settings: never moves another account's subscription
    // here (this browser may have had notifications turned on by it), and doesn't tell of it either.
    "/api/push/renew": {
      POST: user(async (c) => {
        const sub = await c.parse(renewPushRequest);
        if (!sub) return fail(400, "bad_request");
        services.push.renew(c.user.id, { endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth }, sub.replaces);
        return json({ ok: true });
      }),
    },

    "/api/push/unsubscribe": {
      POST: user(async (c) => {
        const data = await c.parse(unsubscribeRequest);
        if (!data) return fail(400, "bad_request");
        services.push.removeEndpoint(c.user.id, data.endpoint);
        return json({ ok: true });
      }),
    },
  };
}
