// The bot's texts are Telegram HTML (src/strings.ts, built with fmt()): <b>, <i>, <code>,
// <a href>, and <h2> in the website's docs. Discord wants markdown, so the Discord bot converts
// them instead of keeping a second copy of every text. Text outside tags is escaped, so a name
// with * or _ shows as typed instead of turning bold.

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'" };
const unescape = (s: string) => s.replace(/&(lt|gt|amp|quot|#39);/g, (m) => ENTITIES[m]!);

// Inline markers anywhere; list, heading and quote markers only where Discord reads them (line starts).
const escapePart = (s: string) =>
  s
    .replace(/([\\*_~`|[\]])/g, "\\$1")
    .replace(/(^|\n)(\s*)([-#>+])/g, "$1$2\\$3")
    .replace(/(^|\n)(\s*\d+)\.(?=\s)/g, "$1$2\\.")
    .replace(/@/g, "@\u200b");

/**
 * Escapes Discord markdown in plain text (also "@", so nothing can look like a mention). Bare web
 * addresses are left alone: a backslash would break the link.
 */
export const escapeMarkdown = (s: string) =>
  s
    .split(/(https?:\/\/[^\s<>]+)/)
    .map((part, i) => (i % 2 ? part : escapePart(part)))
    .join("");

const TAG = /<(\/?)(b|strong|i|em|u|s|code|pre|h2|a)(?:\s+href="([^"]*)")?\s*>/gi;

/** Telegram HTML → Discord markdown. */
export function htmlToMarkdown(html: string): string {
  let out = "";
  let last = 0;
  let inCode = false;
  let link: string | null = null;
  let linkText = "";
  const emit = (s: string) => {
    if (link !== null) linkText += s;
    else out += s;
  };
  for (const m of html.matchAll(TAG)) {
    const text = unescape(html.slice(last, m.index));
    emit(inCode ? text.replace(/`/g, "'") : escapeMarkdown(text));
    last = m.index! + m[0].length;
    const close = m[1] === "/";
    const tag = m[2]!.toLowerCase();
    switch (tag) {
      case "b":
      case "strong":
        emit("**");
        break;
      case "i":
      case "em":
        emit("*");
        break;
      case "u":
        emit("__");
        break;
      case "s":
        emit("~~");
        break;
      case "code":
      case "pre":
        inCode = !close;
        emit("`");
        break;
      case "h2":
        emit(close ? "**" : "**");
        break;
      case "a":
        if (!close) {
          link = unescape(m[3] ?? "");
          linkText = "";
        } else if (link !== null) {
          const url = link;
          link = null;
          // Only web links become links; anything else stays as its text.
          out += /^https?:\/\//.test(url) ? `[${linkText}](<${url}>)` : linkText;
        }
        break;
    }
  }
  const rest = unescape(html.slice(last));
  emit(inCode ? rest : escapeMarkdown(rest));
  if (link !== null) out += linkText;
  return out;
}

/** Plain text of Telegram HTML (button labels, select options, modal titles). */
export function htmlToPlain(html: string): string {
  // Repeated until nothing changes, so no removal can leave a new tag behind (CodeQL asks for this).
  let text = html;
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, "");
  } while (text !== previous);
  return unescape(text);
}
