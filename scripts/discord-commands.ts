// Registers the Discord bot's slash commands (replaces the application's global commands with
// src/discord/commands.ts's). The bot also does this on every start; this is for doing it
// without restarting, e.g. after changing a description.
//
//   bun scripts/discord-commands.ts            # uses .env (DISCORD_BOT_TOKEN, DISCORD_CLIENT_ID…)
//   bun scripts/discord-commands.ts --print    # only print the payload

import { loadConfig } from "../src/config.ts";
import { DiscordApi } from "../src/discord/api.ts";
import { commandPayload } from "../src/discord/commands.ts";
import { describeError, installLogRedaction } from "../src/lib/redact.ts";

const config = loadConfig();
const payload = commandPayload(config);
if (process.argv.includes("--print")) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}
if (!config.discord) {
  console.error("The Discord bot is not configured (DISCORD_BOT_TOKEN, DISCORD_PUBLIC_KEY, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET).");
  process.exit(1);
}
installLogRedaction([config.discord.botToken, config.discord.clientSecret]);
try {
  await new DiscordApi({ applicationId: config.discord.applicationId, botToken: config.discord.botToken }).putCommands(payload);
  console.log(`Registered ${payload.length} commands: ${payload.map((c) => `/${c.name}`).join(" ")}`);
} catch (e) {
  console.error("Could not register the commands:", describeError(e));
  process.exit(1);
}
