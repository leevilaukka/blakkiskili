// /moro before there is an account: the reply links to registration, and finishing it joins the
// chat where /moro was said. Which chats are waiting is kept in memory only (a restart forgets
// them, and the person says /moro again), so no chat id is written to disk for someone without
// an account.

import type { Services } from "../services/index.ts";
import { fmt } from "../lib/format.ts";
import { DAY_MS } from "../lib/units.ts";
import { S } from "../strings.ts";
import type { BotContext } from "./context.ts";
import { membershipOf } from "./groupmembers.ts";
import { sendHtml } from "./ui.ts";

const TTL_MS = DAY_MS;

interface Waiting {
  title: string;
  at: number;
}

// Identity key → chat id → the waiting /moro.
const waiting = new WeakMap<Services, Map<string, Map<number, Waiting>>>();

/** Answers a /moro that can't join yet, and remembers the chat for when registration is done. */
export async function askToRegister(ctx: BotContext, title: string) {
  const { identityId, services } = ctx.kili;
  // No person behind it (an anonymous admin, a channel): there is nobody to remember.
  if (!identityId) return sendHtml(ctx, S.user404_group);
  const now = services.deps.now();
  let all = waiting.get(services);
  if (!all) waiting.set(services, (all = new Map()));
  for (const [id, chats] of all) if ([...chats.values()].every((w) => w.at < now - TTL_MS)) all.delete(id);
  let chats = all.get(identityId);
  if (!chats) all.set(identityId, (chats = new Map()));
  chats.set(ctx.chat!.id, { title, at: now });
  return sendHtml(ctx, fmt(S.commands.moro_register, { chat_title: title }), [
    [{ text: S.register.button, url: `https://t.me/${ctx.me.username}?start=tunnus` }],
  ]);
}

/**
 * Registration finished: joins the chats that were waiting for it, as long as Telegram says the
 * person is still in them. Returns what to tell them (HTML), or "" when nothing was waiting.
 */
export async function joinWaitingGroups(ctx: BotContext, accountId: string): Promise<string> {
  const { identityId, services, config } = ctx.kili;
  const chats = identityId ? waiting.get(services)?.get(identityId) : undefined;
  if (!identityId || !chats || !ctx.from) return "";
  waiting.get(services)!.delete(identityId);
  const lines: string[] = [];
  for (const [chatId, { title, at }] of chats) {
    if (at < services.deps.now() - TTL_MS) continue;
    const where = await membershipOf(ctx, chatId, ctx.from.id);
    if (where === "in") {
      services.groups.join(accountId, chatId, title);
      if (config.web.enabled) services.groups.rememberChat(chatId);
      lines.push(fmt(S.commands.moro_joined, { chat_title: title }));
    } else if (where === "unknown") {
      lines.push(fmt(S.commands.moro_retry, { chat_title: title }));
    }
  }
  return lines.join("\n");
}
