// A group note's formatting: **bold**, *italic*, [links](https://…) and bare addresses, "- " and
// "1. " lists. Parsed to pieces that NoteText.svelte draws as elements, so nobody's text is ever
// HTML; what isn't formatting stays as it was typed. The server stores the text as written.
// Also what the editor's buttons do to the text (NoteCard.svelte).

export interface Piece {
  text: string;
  bold?: true;
  italic?: true;
  /** Only http and https. */
  href?: string;
}
export type Block = { type: "p"; lines: Piece[][] } | { type: "ul" | "ol"; start: number; items: Piece[][] };

const URL_CHARS = String.raw`https?:\/\/[^\s<>()\[\]*]+(?:\([^\s<>()]*\)[^\s<>()\[\]*]*)*`;
// No lookbehind: a Chromecast and older Safaris draw notes too. An underscore counts only at a
// word's edge, so snake_case and addresses keep theirs.
const INLINE = new RegExp(
  [
    String.raw`\[([^\[\]]+)\]\((${URL_CHARS})\)`,
    `(${URL_CHARS})`,
    String.raw`\*\*\*(?!\s)((?:[^*]*[^*\s])?)\*\*\*`,
    String.raw`\*\*(?![\s*])((?:[^*]|\*(?!\*))*?[^\s])\*\*(?!\*)`,
    String.raw`\*(?![\s*])([^*]*[^*\s])\*`,
    String.raw`(^|[^\p{L}\p{N}_])_(?![\s_])([^_]*[^_\s])_(?![\p{L}\p{N}_])`,
  ].join("|"),
  "u",
);

type Style = Omit<Piece, "text">;

function inline(text: string, style: Style = {}): Piece[] {
  const out: Piece[] = [];
  const plain = (t: string) => void (t && out.push({ text: t, ...style }));
  let rest = text;
  for (let m = INLINE.exec(rest); m; m = INLINE.exec(rest)) {
    const [all, label, target, bare, both, bold, italic, before, under] = m;
    plain(rest.slice(0, m.index));
    let used = all.length;
    if (target !== undefined) {
      // A label that is itself an address must not hide another one behind it.
      if (/^\s*(https?:|www\.)/i.test(label!)) out.push({ text: target, ...style, href: target });
      else for (const p of inline(label!, style)) out.push({ ...p, href: target });
    } else if (bare !== undefined) {
      const href = bare.replace(/[.,;:!?'"]+$/, ""); // the sentence's, not the address's
      used = href.length;
      out.push({ text: href, ...style, href });
    } else if (both) out.push(...inline(both, { ...style, bold: true, italic: true }));
    else if (bold) out.push(...inline(bold, { ...style, bold: true }));
    else if (italic) out.push(...inline(italic, { ...style, italic: true }));
    else if (under) {
      plain(before!);
      out.push(...inline(under, { ...style, italic: true }));
    } else plain(all);
    rest = rest.slice(m.index + used);
  }
  plain(rest);
  return out;
}

const BULLET = /^[-*•] +(.+)$/;
const NUMBER = /^(\d{1,3})[.)] +(.+)$/;

export function parseNote(note: string): Block[] {
  const blocks: Block[] = [];
  let last: Block | undefined; // the block the next line may continue
  for (const line of note.split("\n")) {
    if (!line.trim()) {
      last = undefined;
      continue;
    }
    const bullet = BULLET.exec(line);
    const number = bullet ? null : NUMBER.exec(line);
    if (bullet || number) {
      const type = bullet ? "ul" : "ol";
      const item = inline(bullet ? bullet[1]! : number![2]!);
      if (last?.type === type) last.items.push(item);
      else blocks.push((last = { type, start: Number(number?.[1] ?? 1), items: [item] }));
    } else if (last?.type === "p") last.lines.push(inline(line));
    else blocks.push((last = { type: "p", lines: [inline(line)] }));
  }
  return blocks;
}

/** One line for a screen: every line and list item after another, links as their text. */
export const noteLines = (note: string): Piece[][] =>
  parseNote(note).flatMap((b) =>
    b.type === "p" ? b.lines : b.type === "ul" ? b.items : b.items.map((item, i): Piece[] => [{ text: `${b.start + i}. ` }, ...item]),
  );

/** Whether the note has any formatting, so that a preview tells more than the text itself. */
export const hasFormatting = (note: string) => parseNote(note).some((b) => b.type !== "p" || b.lines.some((l) => l.some((p) => p.bold || p.italic || p.href)));

// ---------- the editor's buttons ----------

/** Replace from…to of the text with `insert`, then select selectFrom…selectTo. */
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
  selectFrom: number;
  selectTo: number;
}
export type Tool = "bold" | "italic" | "ul" | "ol" | "link";

/** What a button does to the text with this selection; pressed again it takes the formatting off. */
export function applyTool(tool: Tool, text: string, start: number, end: number, linkText: string): TextEdit {
  if (tool === "bold" || tool === "italic") {
    // Formatting doesn't cross lines or begin with a space: a selection's outer blanks stay outside.
    while (start < end && /\s/.test(text[start]!)) start += 1;
    while (end > start && /\s/.test(text[end - 1]!)) end -= 1;
    const mark = tool === "bold" ? "**" : "*";
    const n = mark.length;
    const picked = text.slice(start, end);
    /** The stars just outside the selection: 1 italic, 2 bold, 3 both. */
    const after = /^\**/.exec(text.slice(end))![0].length;
    const stars = Math.min(/\**$/.exec(text.slice(0, start))![0].length, after);
    if (stars === 3 || stars === n) return { from: start - n, to: end + n, insert: picked, selectFrom: start - n, selectTo: end - n };
    // Pressed again at the end of what was just written: step out of the formatting.
    if (start === end && (after === 3 || after === n) && /[^\s*]$/.test(text.slice(0, start))) return { from: end, to: end, insert: "", selectFrom: end + n, selectTo: end + n };
    const lines = picked.split("\n");
    const insert = lines
      .map((l) => {
        const [, lead, body] = /^((?:[-*•] +|\d{1,3}[.)] +)?)(.*)$/.exec(l)!;
        return body || lines.length === 1 ? `${lead}${mark}${body}${mark}` : l;
      })
      .join("\n");
    return lines.length > 1 || /^(?:[-*•] +|\d{1,3}[.)] +)/.test(picked)
      ? { from: start, to: end, insert, selectFrom: start, selectTo: start + insert.length }
      : { from: start, to: end, insert, selectFrom: start + n, selectTo: end + n };
  }
  if (tool === "link") {
    const picked = text.slice(start, end).replace(/\s*\n\s*/g, " ").trim();
    const isUrl = /^https?:\/\/\S+$/.test(picked);
    const label = isUrl || !picked ? linkText : picked;
    const insert = `[${label}](${isUrl ? picked : "https://"})`;
    // What is still to be written is selected: the text of an address, else the address.
    const at = isUrl ? start + 1 : start + label.length + 3;
    return { from: start, to: end, insert, selectFrom: at, selectTo: at + (isUrl ? label.length : "https://".length) };
  }
  // Lists: the whole lines the selection touches.
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const next = text.indexOf("\n", end);
  const to = next === -1 ? text.length : next;
  const lines = text.slice(from, to).split("\n");
  const own = tool === "ul" ? /^[-*•] +/ : /^\d{1,3}[.)] +/;
  const filled = lines.filter((l) => l.trim());
  const off = filled.length > 0 && filled.every((l) => own.test(l));
  let i = 0;
  const insert = lines
    .map((l) => {
      if (!l.trim() && filled.length) return l;
      const body = l.replace(/^(?:[-*•]|\d{1,3}[.)]) +/, "");
      return off ? body : `${tool === "ul" ? "-" : `${++i}.`} ${body}`;
    })
    .join("\n");
  const caret = from + insert.length;
  return { from, to, insert, selectFrom: lines.length > 1 ? from : caret, selectTo: caret };
}
