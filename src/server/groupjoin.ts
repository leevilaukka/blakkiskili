// Joining a Telegram chat's or Discord server's group from the website, for someone who is in the
// chat or server but hasn't said /moro there. Telegram or Discord is asked whether the person is
// really in it (the group's page and QR code are public enough to be seen on a screen), and only
// then are they added, as /moro would. Only ids of the chat or server and of the person's own
// login on that platform go out. Of the answer only the login's names are kept, and only when
// the person joins: the group shows them by those.
//
// Groups can only be joined once they exist and their chat or server is known (rememberChat for
// Telegram, the server id for Discord); nothing is created here.
//
// It also takes out a member who has left the Discord server, when they open the group (stillMember).

import type { Services } from "../services/index.ts";
import type { GuildMember } from "../discord/api.ts";
import { telegramNames } from "./telegram.ts";
import { fetchInit } from "./photos.ts";

export type Membership = "in" | "out" | "unknown";

export interface GroupJoinOptions {
  botToken: string;
  /** Bot API base, for tests. */
  apiUrl?: string;
  fetch?: typeof fetch;
  /** Whether a Discord user is in a server (DiscordApi.guildMember); without the Discord bot, Discord groups can't be joined here. */
  discordMember?: (guildId: string, userId: string) => Promise<GuildMember>;
}

/** What a person could join: its name is all the page shows before they have. */
export interface Joinable {
  kind: "telegram" | "discord";
  name: string | null;
}

const TIMEOUT_MS = 4000;
/** How long a confirmed "in" lets the person see the group's picture on the join card. */
const CONFIRMED_MS = 5 * 60_000;
const MAX_CONFIRMED = 2000;
/** After Discord couldn't be asked about a member, it isn't asked again about them for this long. */
const RETRY_MS = 30_000;
/** How long a member's page waits for Discord's answer; a later one still counts. */
const WAIT_MS = 3000;
const IN = new Set(["creator", "administrator", "member"]);

/** URLs carry the bot token: never log them. */
export class GroupJoin {
  private readonly fetchFn: typeof fetch;
  private readonly api: string;

  /** "account:group" → when the platform last said the account is in it; in memory only, oldest first. */
  private readonly confirmed = new Map<string, number>();
  /** "account:group" → when Discord couldn't say. */
  private readonly unsure = new Map<string, number>();
  private readonly checking = new Map<string, Promise<void>>();

  constructor(
    private readonly services: Services,
    private readonly opts: GroupJoinOptions,
  ) {
    this.fetchFn = opts.fetch ?? fetch;
    this.api = (opts.apiUrl ?? "https://api.telegram.org").replace(/\/+$/, "");
  }

  /** The group, if it is a Telegram or Discord one that can be joined from here; null otherwise. */
  joinable(groupId: string): Joinable | null {
    const { groups } = this.services;
    const info = groups.get(groupId);
    if (!info) return null;
    if (info.kind === "telegram") return groups.telegramChatId(groupId) === null ? null : { kind: "telegram", name: info.name };
    if (info.kind === "discord") return this.opts.discordMember && groups.discordGuildId(groupId) ? { kind: "discord", name: info.name } : null;
    return null;
  }

  /**
   * Whether Telegram or Discord says the account's login on the group's platform is in the chat or
   * server. Adds nobody. "out" also covers having no login on that platform.
   */
  async check(groupId: string, accountId: string): Promise<{ result: "in" | "out" | "unknown" | "already_member" | "not_found"; what?: Joinable; login?: { address: string; names: GuildMember["names"] } }> {
    const { groups, identities } = this.services;
    const what = this.joinable(groupId);
    if (!what) return { result: "not_found" };
    if (groups.isMemberOf(accountId, groupId)) return { result: "already_member", what };
    const addresses = identities.contacts(accountId).filter((c) => c.platform === what.kind).map((c) => c.address);
    let where: Membership = "out";
    for (const address of addresses) {
      const { where: answer, names }: GuildMember = what.kind === "telegram" ? await this.telegram(groups.telegramChatId(groupId)!, address) : await this.opts.discordMember!(groups.discordGuildId(groupId)!, address);
      if (answer === "in") {
        this.remember(groupId, accountId);
        return { result: "in", what, login: { address, names } };
      }
      if (answer === "unknown") where = "unknown";
    }
    return { result: where, what };
  }

  private remember(groupId: string, accountId: string) {
    const key = `${accountId}:${groupId}`;
    this.confirmed.delete(key);
    this.confirmed.set(key, this.services.deps.now());
    if (this.confirmed.size > MAX_CONFIRMED) this.confirmed.delete(this.confirmed.keys().next().value!);
  }

  /** Whether the platform said a moment ago (check()) that the account is in the chat or server: enough to show the group's picture on the join card. */
  confirmedIn(groupId: string, accountId: string): boolean {
    const at = this.confirmed.get(`${accountId}:${groupId}`);
    return at !== undefined && this.services.deps.now() - at < CONFIRMED_MS;
  }

  /** Adds the account to the group if its login on the group's platform is in the chat or server (as check() says). */
  async join(groupId: string, accountId: string): Promise<"joined" | "already_member" | "not_found" | "out" | "unknown"> {
    const { result, what, login } = await this.check(groupId, accountId);
    if (result !== "in") return result;
    const { groups, identities } = this.services;
    if (login?.names) identities.setNames(identities.key({ platform: what!.kind, platformUserId: login.address }), login.names.name, login.names.fullName);
    if (what!.kind === "telegram") groups.join(accountId, groups.telegramChatId(groupId)!);
    else groups.joinDiscord(accountId, groups.discordGuildId(groupId)!, null);
    return "joined";
  }

  /**
   * Whether a member still belongs to the group. The bot isn't told when someone leaves a Discord
   * server, so Discord is asked about the member's own login when they open the group here (at most
   * every CONFIRMED_MS), and one who has left is taken out of it. Anything but a clear "out" keeps
   * them, and so does having no Discord login left to ask about.
   */
  async stillMember(groupId: string, accountId: string): Promise<boolean> {
    const { groups, deps } = this.services;
    const ask = this.opts.discordMember;
    const guildId = ask ? groups.discordGuildId(groupId) : null;
    if (!ask || !guildId || this.confirmedIn(groupId, accountId)) return true;
    const key = `${accountId}:${groupId}`;
    const failed = this.unsure.get(key);
    if (failed !== undefined && deps.now() - failed < RETRY_MS) return true;
    let check = this.checking.get(key);
    if (!check) {
      check = this.checkMember(ask, guildId, groupId, accountId).finally(() => this.checking.delete(key));
      this.checking.set(key, check);
    }
    let timer: Timer | undefined;
    await Promise.race([check, new Promise<void>((done) => (timer = setTimeout(done, WAIT_MS)))]);
    clearTimeout(timer);
    return groups.isMemberOf(accountId, groupId);
  }

  private async checkMember(ask: NonNullable<GroupJoinOptions["discordMember"]>, guildId: string, groupId: string, accountId: string): Promise<void> {
    const { groups, identities, deps } = this.services;
    const key = `${accountId}:${groupId}`;
    const logins = identities.contacts(accountId).filter((c) => c.platform === "discord");
    let out = logins.length > 0;
    for (const { address } of logins) {
      const { where } = await ask(guildId, address).catch((): GuildMember => ({ where: "unknown" }));
      if (where === "in") {
        this.unsure.delete(key);
        return this.remember(groupId, accountId);
      }
      if (where === "unknown") out = false;
    }
    if (out) {
      groups.leaveGroup(accountId, groupId);
      return;
    }
    this.unsure.delete(key);
    this.unsure.set(key, deps.now());
    if (this.unsure.size > MAX_CONFIRMED) this.unsure.delete(this.unsure.keys().next().value!);
  }

  private async telegram(chatId: number, address: string): Promise<GuildMember> {
    const userId = Number(address);
    if (!Number.isSafeInteger(userId)) return { where: "out" };
    try {
      const res = await this.fetchFn(`${this.api}/bot${this.opts.botToken}/getChatMember?chat_id=${chatId}&user_id=${userId}`, fetchInit("application/json", TIMEOUT_MS));
      // 400: not a participant of this chat (or the chat is gone). 403: the bot was removed, so it can't tell.
      if (res.status === 400) {
        await res.body?.cancel().catch(() => {});
        return { where: "out" };
      }
      const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: { status?: unknown; is_member?: unknown; user?: unknown } } | null;
      if (!res.ok || !body?.ok || !body.result) return { where: "unknown" };
      const { status, is_member } = body.result;
      const isIn = typeof status === "string" && (IN.has(status) || (status === "restricted" && is_member === true));
      return isIn ? { where: "in", names: telegramNames(body.result.user) } : { where: "out" };
    } catch {
      return { where: "unknown" };
    }
  }
}
