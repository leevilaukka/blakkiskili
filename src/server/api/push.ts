// Web Push subscriptions from the settings page. The server sends a push when an inactive
// account with no chat login is about to be deleted (src/bot/inactivity.ts, src/server/webpush.ts).
// A subscription belongs to the signed-in account, never to an id in the request.

import { fail, json } from "../http.ts";
import { isPushEndpoint } from "../webpush.ts";
import type { Api, Routes } from "./context.ts";
import { signedIn, user } from "./guards.ts";

const MAX_ENDPOINT = 2000;
const MAX_KEY = 300;

/** A subscription from a request body, or null. The endpoint must be a known browser push service. */
function subscription(data: Record<string, unknown> | null) {
  if (!data || typeof data.endpoint !== "string" || data.endpoint.length > MAX_ENDPOINT || !isPushEndpoint(data.endpoint)) return null;
  const keys = data.keys as Record<string, unknown> | null | undefined;
  if (!keys || typeof keys.p256dh !== "string" || keys.p256dh.length > MAX_KEY) return null;
  if (typeof keys.auth !== "string" || keys.auth.length > MAX_KEY) return null;
  return { endpoint: data.endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

export function pushRoutes({ services, opts }: Api): Routes {
  return {
    // The application server key the browser subscribes with (null when Web Push is off).
    "/api/push/key": {
      GET: signedIn((_c) => json({ key: opts.pushPublicKey ?? null })),
    },

    "/api/push/subscribe": {
      POST: user(async (c) => {
        const sub = subscription(await c.body());
        if (!sub) return fail(400, "bad_request");
        services.push.upsert(c.user.id, sub);
        return json({ ok: true });
      }),
    },

    "/api/push/unsubscribe": {
      POST: user(async (c) => {
        const data = await c.body();
        if (!data || typeof data.endpoint !== "string" || data.endpoint.length > MAX_ENDPOINT) return fail(400, "bad_request");
        services.push.removeEndpoint(c.user.id, data.endpoint);
        return json({ ok: true });
      }),
    },
  };
}
