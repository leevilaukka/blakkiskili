// The Discord REST calls the bot makes, on top of @discordjs/rest (rate limits, uploads) and
// discord-api-types (routes and payload types): answering interactions, DMs, guild membership
// checks, command registration, Activity instances and the application's emojis.
//
// Secrets: the bot token is in a header, and an interaction's token is in its webhook URL. The
// library's errors keep that URL in `url`, so never log an error from here as is: log
// describeError(e) (src/lib/redact.ts), which prints only the method, status, code and message.

import { REST, type RawFile } from "@discordjs/rest";
import {
  ApplicationCommandType,
  Routes,
  type APIApplicationCommand,
  type RESTPatchAPIWebhookWithTokenMessageJSONBody,
  type RESTPostAPIChannelMessageJSONBody,
  type RESTPostAPIWebhookWithTokenJSONBody,
  type RESTPutAPIApplicationCommandsJSONBody,
} from "discord-api-types/v10";

export { DiscordAPIError, HTTPError, type RawFile } from "@discordjs/rest";
import { DiscordAPIError } from "@discordjs/rest";

/** The biggest attachment the bot downloads (a barcode photo, a CSV file). */
export const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
/** Where Discord serves attachments; nothing else is downloaded. */
const ATTACHMENT_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

/** A message the bot sends: what interaction answers, follow-ups and DMs have in common. */
export type DiscordMessage = RESTPatchAPIWebhookWithTokenMessageJSONBody & RESTPostAPIChannelMessageJSONBody & { flags?: number };

/** What a DM attempt came to: sent, the person can't be messaged (closed DMs, unknown user), or try later. */
export type DmResult = "ok" | "closed" | "failed";

export interface ActivityInstance {
  instanceId: string;
  guildId: string | null;
  channelId: string | null;
  /** Discord user ids taking part. */
  users: string[];
}

export interface DiscordApiOptions {
  applicationId: string;
  botToken: string;
  /** Replaces fetch (tests talk to a fake Discord). */
  fetch?: typeof fetch;
  /** Waits before each retry of an answer Discord can't place yet (ACK_RETRY_MS); tests shorten them. */
  ackRetryMs?: readonly number[];
}

/**
 * The first answer to an interaction goes back to Discord as the HTTP response (through the
 * tunnel), while the bot edits it in by calling Discord's API directly. An answer that is ready
 * at once can arrive before Discord has the acknowledgement, and Discord then says Unknown
 * Webhook (10015). It has the acknowledgement within 3 s or never, so the edit is retried that long.
 */
const ACK_RETRY_MS = [250, 500, 1000, 2000];
const UNKNOWN_WEBHOOK = 10015;

const snowflake = (v: unknown) => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);
const NO_MENTIONS = { allowed_mentions: { parse: [] } } as const;

/** What Discord says of a user in a guild. `names`: as discordContext takes them from an interaction. */
export interface GuildMember {
  where: "in" | "out" | "unknown";
  names?: { name: string; fullName: string };
}

export class DiscordApi {
  readonly rest: REST;
  private readonly fetchFn: typeof fetch;
  /** DM channel per user id, in memory: a DM channel id never changes. */
  private readonly dmChannels = new Map<string, string>();

  constructor(private readonly opts: DiscordApiOptions) {
    this.fetchFn = opts.fetch ?? fetch;
    this.rest = new REST({ timeout: 15_000, makeRequest: (url, init) => this.fetchFn(url, init as RequestInit) }).setToken(opts.botToken);
  }

  get applicationId() {
    return this.opts.applicationId;
  }

  // ---------- interactions (webhook routes: the interaction's token is the credential) ----------

  /** Replaces the interaction's first answer (after a deferred one). */
  editOriginal(interactionToken: string, message: DiscordMessage, files?: RawFile[]) {
    return this.acknowledged(() =>
      this.rest.patch(Routes.webhookMessage(this.opts.applicationId, interactionToken), {
        body: { ...NO_MENTIONS, ...message, ...(files ? { attachments: files.map((f, id) => ({ id, filename: f.name })) } : {}) },
        files,
        auth: false,
      }),
    );
  }

  /** Another message after the first answer (e.g. unseen announcements). */
  followUp(interactionToken: string, message: RESTPostAPIWebhookWithTokenJSONBody & { flags?: number }, files?: RawFile[]) {
    return this.acknowledged(() =>
      this.rest.post(Routes.webhook(this.opts.applicationId, interactionToken), {
        body: { ...NO_MENTIONS, ...message, ...(files ? { attachments: files.map((f, id) => ({ id, filename: f.name })) } : {}) },
        files,
        auth: false,
      }),
    );
  }

  /** `call`, tried again while Discord doesn't know the interaction yet (see ACK_RETRY_MS). */
  private async acknowledged<T>(call: () => Promise<T>): Promise<T> {
    const waits = this.opts.ackRetryMs ?? ACK_RETRY_MS;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await call();
      } catch (e) {
        if (!(e instanceof DiscordAPIError && e.code === UNKNOWN_WEBHOOK) || attempt >= waits.length) throw e;
        await Bun.sleep(waits[attempt]!);
      }
    }
  }

  // ---------- the bot ----------

  /** Replaces the application's global commands (scripts/discord-commands.ts and startup). */
  /**
   * Replaces the application's commands. An Entry Point command Discord already has (made when
   * Activities were turned on in the portal) is kept when `commands` has none: Discord refuses a
   * bulk overwrite that would remove it (50240), e.g. from a bot without DISCORD_ACTIVITY.
   */
  async putCommands(commands: RESTPutAPIApplicationCommandsJSONBody) {
    const route = Routes.applicationCommands(this.opts.applicationId);
    let body = commands;
    if (!commands.some((c) => c.type === ApplicationCommandType.PrimaryEntryPoint)) {
      const current = (await this.rest.get(route)) as APIApplicationCommand[];
      const entry = Array.isArray(current) ? current.find((c) => c.type === ApplicationCommandType.PrimaryEntryPoint) : undefined;
      if (entry) {
        const { id, name, description, type, handler, integration_types, contexts } = entry;
        // With its id, the overwrite keeps that same command (the type has no id field).
        const keep = { id, name, description, type, handler, integration_types, contexts: contexts ?? undefined };
        body = [...commands, keep as unknown as RESTPutAPIApplicationCommandsJSONBody[number]];
      }
    }
    return this.rest.put(route, { body });
  }

  /**
   * The application's emojis (src/discord/emojis.ts), uploading those it doesn't have yet. Returns
   * every emoji the application has. Throws when Discord couldn't be asked.
   */
  async syncEmojis(wanted: readonly { name: string; data: Uint8Array; contentType: string }[]): Promise<{ id: string; name: string }[]> {
    const route = `/applications/${this.opts.applicationId}/emojis` as const;
    const listed = (await this.rest.get(route)) as { items?: unknown };
    const have = (Array.isArray(listed.items) ? listed.items : [])
      .map((e: { id?: unknown; name?: unknown }) => ({ id: snowflake(e.id), name: typeof e.name === "string" ? e.name : "" }))
      .filter((e): e is { id: string; name: string } => e.id !== null && e.name !== "");
    for (const w of wanted) {
      if (have.some((e) => e.name === w.name)) continue;
      const image = `data:${w.contentType};base64,${Buffer.from(w.data).toString("base64")}`;
      const made = (await this.rest.post(route, { body: { name: w.name, image } })) as { id?: unknown; name?: unknown };
      const id = snowflake(made.id);
      if (id) have.push({ id, name: w.name });
    }
    return have;
  }

  /** Sends a DM. Never throws. */
  async dm(userId: string, message: DiscordMessage): Promise<DmResult> {
    if (!snowflake(userId)) return "closed";
    try {
      let channel = this.dmChannels.get(userId);
      if (!channel) {
        const made = (await this.rest.post(Routes.userChannels(), { body: { recipient_id: userId } })) as { id: string };
        channel = made.id;
        this.dmChannels.set(userId, channel);
      }
      await this.rest.post(Routes.channelMessages(channel), { body: { ...NO_MENTIONS, ...message } });
      return "ok";
    } catch (e) {
      // 50007: doesn't take DMs from the bot (or shares no server with it); 10013: unknown user.
      if (e instanceof DiscordAPIError && (e.code === 50007 || e.code === 10013 || e.status === 403)) return "closed";
      return "failed";
    }
  }

  /** Forgets the user's DM channel (they removed the app); the next DM asks Discord again. */
  forgetDm(userId: string) {
    this.dmChannels.delete(userId);
  }

  /**
   * Whether the user is in the guild, and their names on Discord when they are; "unknown" when
   * Discord couldn't be asked. Never throws.
   */
  async guildMember(guildId: string, userId: string): Promise<GuildMember> {
    try {
      const m = (await this.rest.get(Routes.guildMember(guildId, userId))) as { user?: { username?: unknown; global_name?: unknown } } | null;
      const name = m?.user?.username;
      if (typeof name !== "string" || !name) return { where: "in" };
      const full = m!.user!.global_name;
      return { where: "in", names: { name, fullName: typeof full === "string" && full ? full : name } };
    } catch (e) {
      // 10007 Unknown Member. 10004 Unknown Guild: the bot can't see the server, which says nothing about the person.
      if (e instanceof DiscordAPIError && e.code !== 10004 && (e.status === 404 || e.code === 10007)) return { where: "out" };
      return { where: "unknown" };
    }
  }

  /** The guild's name, or null when the bot can't see it. Never throws. */
  async guildName(guildId: string): Promise<string | null> {
    try {
      const g = (await this.rest.get(Routes.guild(guildId))) as { name?: unknown };
      return typeof g.name === "string" ? g.name : null;
    } catch {
      return null;
    }
  }

  /**
   * The guild's icon hash, or null when it has none or the bot can't see the guild. Throws when
   * Discord couldn't be asked.
   */
  async guildIcon(guildId: string): Promise<string | null> {
    try {
      const g = (await this.rest.get(Routes.guild(guildId))) as { icon?: unknown };
      return typeof g.icon === "string" && /^(a_)?[0-9a-f]{32}$/.test(g.icon) ? g.icon : null;
    } catch (e) {
      if (e instanceof DiscordAPIError && (e.status === 403 || e.status === 404)) return null;
      throw e;
    }
  }

  /** A running Activity's instance: where it is and who is in it. Null when Discord doesn't know it. */
  async activityInstance(instanceId: string): Promise<ActivityInstance | null> {
    try {
      // GET /applications/{app}/activity-instances/{instance} (not in Routes yet).
      const r = (await this.rest.get(`/applications/${this.opts.applicationId}/activity-instances/${encodeURIComponent(instanceId)}`)) as {
        instance_id?: unknown;
        location?: { guild_id?: unknown; channel_id?: unknown };
        users?: unknown;
      };
      return {
        instanceId: typeof r.instance_id === "string" ? r.instance_id : instanceId,
        guildId: snowflake(r.location?.guild_id),
        channelId: snowflake(r.location?.channel_id),
        users: Array.isArray(r.users) ? r.users.filter((u): u is string => snowflake(u) !== null) : [],
      };
    } catch (e) {
      if (e instanceof DiscordAPIError && e.status === 404) return null;
      throw e;
    }
  }

  /** An attachment's bytes (Discord's CDN only), at most MAX_DOWNLOAD_BYTES. */
  async download(url: string): Promise<Uint8Array> {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      // handled below
    }
    if (!ATTACHMENT_HOSTS.has(host)) throw new Error("Not a Discord attachment");
    let res: Response;
    try {
      res = await this.fetchFn(url, { signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      throw new Error(`Attachment download failed (${e instanceof Error ? e.name : "unknown"})`);
    }
    if (!res.ok) throw new Error(`Attachment download failed: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("Attachment too big");
    return bytes;
  }
}
