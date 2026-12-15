// Discord: the bot's interactions endpoint (src/discord/bot.ts), and the Activity's sign-in
// (web/src/routes/discord).
//
// Interactions and webhook events (an app added or removed, POST /api/discord/events): Discord
// signs every request with the application's key and the bot checks it, so those routes skip the
// same-origin check.
//
// Activity: the event screen of the web group linked to the server, inside a voice channel. The
// page sends the code from the Embedded App SDK's authorize command and the instance id; we
// exchange the code for the person's Discord id, ask Discord (with the bot's token) who is in the
// instance and on which server, and give a participant a short-lived screen token of the group
// linked to that server. The page's own idea of its server (the SDK's guildId) is never used.

import type { ActivitySession } from "../../../shared/api.ts";
import { describeError } from "../../lib/redact.ts";
import { DiscordClient } from "../discord.ts";
import { activityDrinkRoutes } from "./activitydrinks.ts";
import { fail, json } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { external, fromActivity, limitByIp } from "./guards.ts";

const SNOWFLAKE = /^\d{1,20}$/;
/** The SDK's authorize codes are short; anything long isn't one. */
const MAX_CODE = 200;

export function discordRoutes(api: Api): Routes {
  const { opts, auth, services, limits } = api;
  const bot = opts.discordBot;
  if (!bot) return {};
  const routes: Routes = {
    "/api/discord/interactions": {
      POST: external(async (c) => {
        // Discord's payloads are small; a big body is not from Discord.
        if (Number(c.req.headers.get("content-length") ?? 0) > 256 * 1024) return fail(413, "too_big");
        return bot.handle(c.req);
      }),
    },
    "/api/discord/events": {
      POST: external(async (c) => {
        if (Number(c.req.headers.get("content-length") ?? 0) > 64 * 1024) return fail(413, "too_big");
        return bot.handleEvent(c.req);
      }),
    },
  };

  const activity = opts.discordActivity;
  const client = auth.oauth.discord;
  if (!activity || !(client instanceof DiscordClient)) return routes;
  Object.assign(routes, activityDrinkRoutes(api));

  routes["/api/discord/activity"] = {
    // Everyone in Activities comes through Discord's proxy, maybe from a few addresses: the
    // address budget is the general one, and each instance has its own on top.
    POST: fromActivity(
      limitByIp("api", "activity:")(async (c) => {
        const data = await c.body();
        const code = data?.code;
        const instanceId = data?.instanceId;
        if (typeof code !== "string" || !code || code.length > MAX_CODE || typeof instanceId !== "string" || !/^[\w.:-]{1,100}$/.test(instanceId)) {
          return fail(400, "bad_request");
        }
        if (limits.api.hit(`activity-instance:${instanceId}`) !== "ok") return fail(429, "rate_limited");

        const signedIn = await client.activity(code);
        if (!signedIn) return fail(401, "exchange_failed");

        let instance;
        try {
          instance = await activity.instance(instanceId);
        } catch (e) {
          console.error("Discord activity instance lookup failed:", describeError(e));
          return fail(502, "discord_unavailable");
        }
        if (!instance || !instance.users.includes(signedIn.userId)) return fail(403, "not_in_activity");
        // The server's group, once someone has said /moro there (in a DM call there is no server).
        const groupId = instance.guildId && SNOWFLAKE.test(instance.guildId) ? services.groups.discordGroupId(instance.guildId) : null;
        if (!groupId || !services.groups.get(groupId)) return fail(404, "no_group");

        const made = services.screens.createActivity(groupId, instanceId, signedIn.userId);
        if (made === "limit") return fail(409, "too_many_screens");
        return json({ token: made.token, expiresAt: made.expiresAt, accessToken: signedIn.accessToken } satisfies ActivitySession);
      }),
    ),
  };
  return routes;
}
