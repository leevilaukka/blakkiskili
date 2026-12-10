// Turns the menus' Views (src/bot/menu.ts: Telegram HTML text and an inline keyboard) into a
// Discord message: the text in an embed (4096 characters, like Telegram's 4096), the keyboard as
// buttons whose custom_id is the same callback data ("m:<node>[:<arg>]"), so a press runs the same
// node. Discord allows 5 rows of 5 buttons; a longer menu (Juo with favourites) folds its
// one-button rows into a select menu.

import { ButtonStyle, ComponentType, TextInputStyle, type APIActionRowComponent, type APIButtonComponent, type APIComponentInMessageActionRow, type APIEmbed } from "discord-api-types/v10";
import type { InlineKeyboardButton } from "grammy/types";
import type { View } from "../bot/ui.ts";
import { S } from "../strings.ts";
import type { DiscordMessage } from "./api.ts";
import { htmlToMarkdown, htmlToPlain } from "./markdown.ts";

const MAX_ROWS = 5;
const MAX_PER_ROW = 5;
const MAX_LABEL = 80;
const MAX_OPTIONS = 25;
const MAX_CUSTOM_ID = 100;
const EMBED_LIMIT = 4096;
/** The kili's colour (the site's accent) on every embed. */
const COLOR = 0xe0a526;
/** custom_id of the select menu that stands in for one-button rows; its values are the buttons' data. */
export const SELECT_ID = "sel";

type Row = APIActionRowComponent<APIComponentInMessageActionRow>;

const label = (text: string, max = MAX_LABEL) => {
  const plain = htmlToPlain(text);
  return plain.length <= max ? plain : `${plain.slice(0, max - 1)}…`;
};

/** Embed text: converted, then cut at a line boundary like Telegram's clip(), ending with `more` when given. */
export function embedText(html: string, more?: string): string {
  const text = htmlToMarkdown(html);
  if (text.length <= EMBED_LIMIT) return text;
  const tail = more ? `\n\n${htmlToMarkdown(more)}` : "";
  const room = EMBED_LIMIT - 2 - tail.length;
  const cut = text.lastIndexOf("\n", room);
  return text.slice(0, cut > 0 ? cut : room) + "\n…" + tail;
}

export const embed = (html: string, more?: string, image?: string, thumbnail?: string): APIEmbed => ({
  description: embedText(html, more) || "​",
  color: COLOR,
  ...(image ? { image: { url: `attachment://${image}` } } : {}),
  // Discord fetches it through its media proxy, so the person's app doesn't contact the host.
  ...(thumbnail ? { thumbnail: { url: thumbnail } } : {}),
});

type Button = { label: string; data: string } | { label: string; url: string };

/** A Telegram button as Discord sees it; null for kinds Discord has no use for (inline-mode search). */
function toButton(b: InlineKeyboardButton): Button | null {
  if ("callback_data" in b && b.callback_data && b.callback_data.length <= MAX_CUSTOM_ID) return { label: b.text, data: b.callback_data };
  if ("url" in b && b.url && /^https:\/\//.test(b.url)) return { label: b.text, url: b.url };
  return null;
}

function buttonComponent(b: Button): APIButtonComponent {
  if ("url" in b) return { type: ComponentType.Button, style: ButtonStyle.Link, label: label(b.label), url: b.url };
  const style = b.label === S.yes ? ButtonStyle.Success : b.label === S.back ? ButtonStyle.Secondary : ButtonStyle.Primary;
  return { type: ComponentType.Button, style, label: label(b.label), custom_id: b.data };
}

/**
 * Discord's rows for a keyboard. Over five rows, the rows of exactly one button (favourites,
 * recent drinks, products) become one select menu where the first of them was; rows that still
 * don't fit are merged with their neighbours, and only then is anything dropped (the back row is
 * kept last).
 */
export function toComponents(keyboard: InlineKeyboardButton[][]): Row[] {
  const rows: Button[][] = keyboard.map((r) => r.map(toButton).filter((b): b is Button => b !== null).slice(0, MAX_PER_ROW)).filter((r) => r.length > 0);
  type Item = { buttons: Button[] } | { select: { label: string; data: string }[] };
  let items: Item[] = rows.map((buttons) => ({ buttons }));
  if (items.length > MAX_ROWS) {
    const last = rows.length - 1;
    const singles = rows
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => r.length === 1 && "data" in r[0]! && i !== last && r[0]!.label !== S.back);
    if (singles.length >= 2) {
      const at = singles[0]!.i;
      const skip = new Set(singles.slice(0, MAX_OPTIONS).map((s) => s.i));
      const options = singles.slice(0, MAX_OPTIONS).map(({ r }) => r[0] as { label: string; data: string });
      items = [];
      rows.forEach((buttons, i) => {
        if (i === at) items.push({ select: options });
        if (!skip.has(i)) items.push({ buttons });
      });
    }
  }
  // Still too many: merge neighbouring button rows that fit together.
  for (let i = 0; items.length > MAX_ROWS && i < items.length - 1; ) {
    const a = items[i]!;
    const b = items[i + 1]!;
    if ("buttons" in a && "buttons" in b && a.buttons.length + b.buttons.length <= MAX_PER_ROW && i + 1 !== items.length - 1) {
      items.splice(i, 2, { buttons: [...a.buttons, ...b.buttons] });
    } else i++;
  }
  if (items.length > MAX_ROWS) items = [...items.slice(0, MAX_ROWS - 1), items[items.length - 1]!];

  return items.map((item): Row => {
    if ("buttons" in item) return { type: ComponentType.ActionRow, components: item.buttons.map(buttonComponent) };
    return {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.StringSelect,
          custom_id: SELECT_ID,
          placeholder: "Valitse…",
          options: item.select.map((o) => ({ label: label(o.label, 100), value: o.data })),
        },
      ],
    };
  });
}

/** A whole message from a View (an empty keyboard removes the old buttons). */
export function viewMessage(view: View, opts: { image?: string } = {}): DiscordMessage {
  return { content: "", embeds: [embed(view.text, view.more, opts.image, view.thumbnail)], components: toComponents(view.keyboard) };
}

/** A plain HTML reply (no buttons). */
export const htmlMessage = (html: string, keyboard: InlineKeyboardButton[][] = []): DiscordMessage => viewMessage({ text: html, keyboard });

// ---------- modals ----------

export interface Field {
  id: string;
  label: string;
  placeholder?: string;
  value?: string;
  required?: boolean;
  long?: boolean;
  max?: number;
}

/** A modal's response data; `customId` is "f:" + the button's data, so the submit knows what it answers. */
export function modal(customId: string, title: string, fields: Field[]) {
  return {
    custom_id: customId.slice(0, MAX_CUSTOM_ID),
    title: title.slice(0, 45),
    components: fields.slice(0, 5).map((f) => ({
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.TextInput,
          custom_id: f.id,
          label: f.label.slice(0, 45),
          style: f.long ? TextInputStyle.Paragraph : TextInputStyle.Short,
          required: f.required ?? true,
          max_length: f.max ?? 100,
          ...(f.placeholder ? { placeholder: f.placeholder.slice(0, 100) } : {}),
          ...(f.value ? { value: f.value.slice(0, f.max ?? 100) } : {}),
        },
      ],
    })),
  };
}
