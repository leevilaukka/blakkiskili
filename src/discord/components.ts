// Turns the menus' Views (src/bot/menu.ts: Telegram HTML text and an inline keyboard) into a
// Discord message. Messages are Components V2 (flag IS_COMPONENTS_V2): one container in the kili's
// colour holding the text (beside the product's photo when there is one), the picture (a chart),
// the files, and the keyboard as buttons whose custom_id is the same callback data
// ("m:<node>[:<arg>]"), so a press runs the same node. Discord allows 5 rows of 5 buttons; a
// longer menu (Juo with favourites) folds its one-button rows into a select menu.
//
// A message sent before Components V2 (embeds) keeps that form when one of its buttons updates it
// (`legacy`): Discord doesn't document turning a message into Components V2 by editing it.

import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  TextInputStyle,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIComponentInContainer,
  type APIComponentInMessageActionRow,
  type APIEmbed,
} from "discord-api-types/v10";
import type { InlineKeyboardButton } from "grammy/types";
import type { View } from "../bot/ui.ts";
import { S } from "../strings.ts";
import type { DiscordMessage } from "./api.ts";
import { labelEmoji, withAppEmojis } from "./emojis.ts";
import { htmlToMarkdown, htmlToPlain } from "./markdown.ts";

const MAX_ROWS = 5;
const MAX_PER_ROW = 5;
const MAX_LABEL = 80;
const MAX_OPTIONS = 25;
const MAX_CUSTOM_ID = 100;
/** All text displays of a message or modal together (an embed's description took 4096). */
export const TEXT_LIMIT = 4000;
const EMBED_LIMIT = 4096;
/** The kili's colour (the site's accent) on every message. */
export const COLOR = 0xe0a526;
/** The message flag of Components V2 messages. */
export const V2 = MessageFlags.IsComponentsV2;
/** custom_id of the select menu that stands in for one-button rows; its values are the buttons' data. */
export const SELECT_ID = "sel";

type Row = APIActionRowComponent<APIComponentInMessageActionRow>;

const label = (text: string, max = MAX_LABEL) => {
  const plain = htmlToPlain(text);
  return plain.length <= max ? plain : `${plain.slice(0, max - 1)}…`;
};

/** Message text: converted, then cut at a line boundary like Telegram's clip(), ending with `more` when given. */
export function markdownText(html: string, more?: string, limit = TEXT_LIMIT): string {
  const text = withAppEmojis(htmlToMarkdown(html));
  if (text.length <= limit) return text;
  const tail = more ? `\n\n${withAppEmojis(htmlToMarkdown(more))}` : "";
  const room = limit - 2 - tail.length;
  const cut = text.lastIndexOf("\n", room);
  return text.slice(0, cut > 0 ? cut : room) + "\n…" + tail;
}

/** An embed, for messages sent before Components V2 (see `legacy`). */
export const embed = (html: string, more?: string, image?: string, thumbnail?: string): APIEmbed => ({
  description: markdownText(html, more, EMBED_LIMIT) || "​",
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
  const { label: text, emoji } = labelEmoji(label(b.label));
  const icon = emoji ? { emoji: { id: emoji.id, name: emoji.name } } : {};
  if ("url" in b) return { type: ComponentType.Button, style: ButtonStyle.Link, label: text, url: b.url, ...icon };
  const style = b.label === S.yes ? ButtonStyle.Success : b.label === S.back ? ButtonStyle.Secondary : ButtonStyle.Primary;
  return { type: ComponentType.Button, style, label: text, custom_id: b.data, ...icon };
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
          options: item.select.map((o) => {
            const { label: text, emoji } = labelEmoji(label(o.label, 100));
            return { label: text, value: o.data, ...(emoji ? { emoji: { id: emoji.id, name: emoji.name } } : {}) };
          }),
        },
      ],
    };
  });
}

export interface MessageOptions {
  /** An attached picture shown in the message (a chart): `attachment://<image>`. */
  image?: string;
  /** Names of the files sent with the message: each is shown (Components V2 shows only files it names). */
  files?: string[];
  /** Flags on top (EPHEMERAL); not for edits, which may only carry IS_COMPONENTS_V2. */
  flags?: number;
  /** The old embed form, for a message sent before Components V2. */
  legacy?: boolean;
}

/** A whole message from a View (an empty keyboard removes the old buttons). */
export function viewMessage(view: View, opts: MessageOptions = {}): DiscordMessage {
  const rows = toComponents(view.keyboard);
  if (opts.legacy) {
    return { content: "", embeds: [embed(view.text, view.more, opts.image, view.thumbnail)], components: rows, ...(opts.flags ? { flags: opts.flags } : {}) };
  }
  const text = { type: ComponentType.TextDisplay, content: markdownText(view.text, view.more) || "​" } as const;
  const parts: APIComponentInContainer[] = [
    // Discord fetches the photo through its media proxy, so the person's app doesn't contact the host.
    view.thumbnail
      ? { type: ComponentType.Section, components: [text], accessory: { type: ComponentType.Thumbnail, media: { url: view.thumbnail } } }
      : text,
  ];
  if (opts.image) parts.push({ type: ComponentType.MediaGallery, items: [{ media: { url: `attachment://${opts.image}` } }] });
  for (const name of opts.files ?? []) {
    if (name !== opts.image) parts.push({ type: ComponentType.File, file: { url: `attachment://${name}` } });
  }
  parts.push(...rows);
  return { components: [{ type: ComponentType.Container, accent_color: COLOR, components: parts }], flags: V2 | (opts.flags ?? 0) } as DiscordMessage;
}

/** A plain HTML reply (no buttons). */
export const htmlMessage = (html: string, keyboard: InlineKeyboardButton[][] = [], opts: MessageOptions = {}): DiscordMessage => viewMessage({ text: html, keyboard }, opts);

// ---------- modals ----------

interface FieldBase {
  id: string;
  /** Max 45 characters. */
  label: string;
  /** Under the label, max 100 characters. */
  description?: string;
}

/** A modal's field. Each is a Label holding one input, except `note`, a text display. */
export type Field =
  | (FieldBase & { kind?: "text"; placeholder?: string; value?: string; required?: boolean; long?: boolean; max?: number })
  /** One choice of 2–10; submitted as the chosen value ("" when none). */
  | (FieldBase & { kind: "radio"; options: { value: string; label: string; default?: boolean }[]; required?: boolean })
  /** Submitted as "y" or "n". */
  | (FieldBase & { kind: "checkbox"; checked?: boolean })
  /** Images; submitted as the attachments' ids, the attachments themselves in `files`. */
  | (FieldBase & { kind: "file"; required?: boolean })
  /** Text shown in the modal (Telegram HTML); nothing is submitted. */
  | { kind: "note"; id: string; html: string };

const MAX_MODAL_COMPONENTS = 5;

function fieldComponent(f: Field) {
  if (f.kind === "note") return { type: ComponentType.TextDisplay, content: markdownText(f.html) };
  const input = (() => {
    switch (f.kind) {
      case "radio":
        return {
          type: ComponentType.RadioGroup,
          custom_id: f.id,
          required: f.required ?? true,
          options: f.options.slice(0, 10).map((o) => ({ value: o.value, label: o.label.slice(0, 100), ...(o.default ? { default: true } : {}) })),
        };
      case "checkbox":
        return { type: ComponentType.Checkbox, custom_id: f.id, ...(f.checked ? { default: true } : {}) };
      case "file":
        return { type: ComponentType.FileUpload, custom_id: f.id, required: f.required ?? true, min_values: f.required === false ? 0 : 1, max_values: 1, file_types: ["image"] };
      default:
        return {
          type: ComponentType.TextInput,
          custom_id: f.id,
          style: f.long ? TextInputStyle.Paragraph : TextInputStyle.Short,
          required: f.required ?? true,
          max_length: f.max ?? 100,
          ...(f.placeholder ? { placeholder: f.placeholder.slice(0, 100) } : {}),
          ...(f.value ? { value: f.value.slice(0, f.max ?? 100) } : {}),
        };
    }
  })();
  return { type: ComponentType.Label, label: f.label.slice(0, 45), ...(f.description ? { description: f.description.slice(0, 100) } : {}), component: input };
}

/** A modal's response data; `customId` is "f:" + the button's data, so the submit knows what it answers. */
export function modal(customId: string, title: string, fields: Field[]) {
  return {
    custom_id: customId.slice(0, MAX_CUSTOM_ID),
    title: title.slice(0, 45),
    components: fields.slice(0, MAX_MODAL_COMPONENTS).map(fieldComponent),
  };
}
