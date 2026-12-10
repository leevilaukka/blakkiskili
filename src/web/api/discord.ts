// Discord: the bot's interactions endpoint (src/discord/bot.ts). Discord signs every request with
// the application's key and the bot checks it, so this route skips the same-origin check.

import { fail } from "../http.ts";
import type { Api, Routes } from "./context.ts";
import { external } from "./guards.ts";

export function discordRoutes({ opts }: Api): Routes {
  const bot = opts.discordBot;
  if (!bot) return {};
  return {
    "/api/discord/interactions": {
      POST: external(async (c) => {
        // Discord's payloads are small; a big body is not from Discord.
        if (Number(c.req.headers.get("content-length") ?? 0) > 256 * 1024) return fail(413, "too_big");
        return bot.handle(c.req);
      }),
    },
  };
}
