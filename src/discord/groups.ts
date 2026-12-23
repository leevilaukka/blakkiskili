// Discord servers as groups. A server is a group of its own, like a Telegram chat: made on the
// first /moro there (Groups.joinDiscord), named after the server, with no owner.
//
// The bot gets no gateway events (it only answers interactions over HTTP), so it never hears
// that someone left the server. Instead, whenever the group is shown or counted on the server,
// its members are checked with Discord (GET /guilds/{id}/members/{user}), and those who have left
// are taken out of the group, which also revokes their screen links. Answers are cached for a few
// minutes so a busy channel doesn't ask Discord again on every command.

import type { Services } from "../services/index.ts";
import { MINUTE_MS } from "../lib/units.ts";
import type { DiscordApi } from "./api.ts";

const CACHE_MS = 5 * MINUTE_MS;

export class GuildMembers {
  /** "guild:user" → when the user was last seen in the guild. In memory only. */
  private readonly seen = new Map<string, number>();
  /** Guilds being checked right now: two commands at once check only once. */
  private readonly checking = new Map<string, Promise<number>>();

  constructor(
    private readonly api: DiscordApi,
    private readonly services: Services,
  ) {}

  /** The user just used the bot in the guild, so they are in it. */
  markPresent(guildId: string, userId: string) {
    this.seen.set(`${guildId}:${userId}`, this.services.deps.now());
  }

  /**
   * Takes out of the server's group the members who have left the server. Returns how many were
   * taken out. "unknown" answers (Discord down) keep the member.
   */
  sync(groupId: string, guildId: string): Promise<number> {
    const running = this.checking.get(groupId);
    if (running) return running;
    const task = this.run(groupId, guildId).finally(() => this.checking.delete(groupId));
    this.checking.set(groupId, task);
    return task;
  }

  private async run(groupId: string, guildId: string): Promise<number> {
    const { groups, identities, deps } = this.services;
    let removed = 0;
    for (const accountId of groups.memberIds(groupId)) {
      const contact = identities.contacts(accountId).find((c) => c.platform === "discord");
      // Their Discord login was removed since: nothing to check against, so they stay.
      if (!contact) continue;
      const key = `${guildId}:${contact.address}`;
      const at = this.seen.get(key);
      if (at !== undefined && deps.now() - at < CACHE_MS) continue;
      const { where, names } = await this.api.guildMember(guildId, contact.address);
      if (where === "in") {
        this.seen.set(key, deps.now());
        // Also names a member whose Discord login has never used the bot.
        if (names) identities.setNames(identities.key({ platform: "discord", platformUserId: contact.address }), names.name, names.fullName);
      } else if (where === "out") {
        this.seen.delete(key);
        if (groups.leaveGroup(accountId, groupId)) removed += 1;
      }
    }
    return removed;
  }
}
