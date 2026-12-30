// Sharing to Telegram from the Mini App: the bot prepares a message for the person's Telegram
// login (savePreparedInlineMessage) and the page hands its id to Telegram's share dialog, which
// sends it to a chat they pick. The pikakutsu card (api/groups.ts) and the chart as a picture.

import { randomBytes } from "node:crypto";
import { chartImage, type ChartSource } from "../../chartimage.ts";
import { SHARED_RESULT_PREFIX } from "../../lib/ids.ts";
import type { Services } from "../../services/index.ts";
import { fail, json } from "../http.ts";
import type { AccountCtx, Api } from "./context.ts";

/** The Telegram user id of the account's Telegram login, or null without one. */
export function telegramUserOf(services: Services, accountId: string): number | null {
  const contact = services.identities.contacts(accountId).find((x) => x.platform === "telegram");
  const id = Number(contact?.address);
  return Number.isSafeInteger(id) ? id : null;
}

/** An id for a prepared result; the bot's inline handler skips these (they log nothing, src/bot/inline.ts). */
export const sharedResultId = () => SHARED_RESULT_PREFIX + randomBytes(8).toString("hex");

/**
 * A chart as a photo message: drawn as /kuvaaja draws it, uploaded through the bot (a photo needs
 * a file on Telegram first: it goes silently to the person's own chat with the bot and is deleted
 * at once) and prepared with /kuvaaja's caption. 404 nothing_to_draw when nobody has drunk lately;
 * 502 when Telegram refused (e.g. the bot may not message them), and the page then downloads it.
 */
export async function shareChart(api: Api, c: AccountCtx, source: ChartSource): Promise<Response> {
  const { prepareMessage, uploadPhoto } = api.opts;
  if (!prepareMessage || !uploadPhoto) return fail(404, "not_found");
  const telegramUserId = telegramUserOf(api.services, c.user.id);
  if (telegramUserId === null) return fail(409, "no_telegram");
  // It asks Telegram twice, so it shares the small budget of the other calls that do, and it draws.
  if (api.limits.join.hit(`share:${c.user.id}`) !== "ok" || api.limits.chartImage.hit(c.user.id) !== "ok") return fail(429, "rate_limited");
  const image = await chartImage(source, api.services.deps.now(), 0);
  if (!image) return fail(404, "nothing_to_draw");
  const fileId = await uploadPhoto(telegramUserId, image.png);
  if (!fileId) return fail(502, "telegram_failed");
  const id = await prepareMessage(telegramUserId, { type: "photo", id: sharedResultId(), photo_file_id: fileId, caption: image.caption, parse_mode: "HTML" });
  return id ? json({ id }) : fail(502, "telegram_failed");
}
