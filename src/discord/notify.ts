// Messages the Discord bot sends on its own (not as an answer): DMs to admins and to one
// account's Discord login. The texts are the same Telegram HTML as on Telegram, converted.

import type { Services } from "../services/index.ts";
import type { DiscordApi, DmResult } from "./api.ts";
import type { InlineKeyboardButton } from "grammy/types";
import { htmlMessage } from "./components.ts";

/** DMs every Discord admin (ADMIN_IDS entries discord:<id>). Never throws. */
export async function notifyDiscordAdmins(api: DiscordApi, adminDiscordIds: readonly string[], html: string): Promise<void> {
  for (const id of adminDiscordIds) {
    const r = await api.dm(id, htmlMessage(html));
    if (r !== "ok") console.error(`Could not notify a Discord admin (${r})`);
  }
}

/** DMs the account's Discord login. "closed" also when it has none. Never throws. */
export async function dmAccount(api: DiscordApi, services: Services, accountId: string, html: string, keyboard: InlineKeyboardButton[][] = []): Promise<DmResult> {
  const contact = services.identities.contacts(accountId).find((c) => c.platform === "discord");
  if (!contact) return "closed";
  return api.dm(contact.address, htmlMessage(html, keyboard));
}
