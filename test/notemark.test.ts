// The formatting of a web group's note (web/src/lib/groups/notemark.ts) and the editor's buttons.
import { describe, expect, test } from "bun:test";
import { applyTool, hasFormatting, noteLines, parseNote, type Piece, type Tool } from "../web/src/lib/groups/notemark.ts";

/** One line's pieces. */
const line = (s: string): Piece[] => {
  const [b] = parseNote(s);
  if (b?.type !== "p") throw new Error("not a paragraph");
  return b.lines[0]!;
};

describe("a note's formatting", () => {
  test("bold, italic and both", () => {
    expect(line("a **b c** d")).toEqual([{ text: "a " }, { text: "b c", bold: true }, { text: " d" }]);
    expect(line("*a* _b_")).toEqual([{ text: "a", italic: true }, { text: " " }, { text: "b", italic: true }]);
    expect(line("***a***")).toEqual([{ text: "a", bold: true, italic: true }]);
    expect(line("**a *b* c**")).toEqual([{ text: "a ", bold: true }, { text: "b", bold: true, italic: true }, { text: " c", bold: true }]);
  });
  test("what isn't formatting stays as typed", () => {
    for (const s of ["2 * 3 * 4", "**", "****", "******", "a ** b", "snake_case_name", "*", "[a](javascript:alert(1))", "[a](x)", "<b>hei</b>", "klo 18.00", "** a **"]) {
      expect(line(s).map((p) => p.text).join(""), s).toBe(s);
      expect(hasFormatting(s), s).toBe(false);
    }
  });
  test("links are http(s) only, and a label can't pass for another address", () => {
    expect(line("[Kartta](https://a.fi/x_(y))!")).toEqual([{ text: "Kartta", href: "https://a.fi/x_(y)" }, { text: "!" }]);
    expect(line("Katso https://a.fi/b_c_d.")).toEqual([{ text: "Katso " }, { text: "https://a.fi/b_c_d", href: "https://a.fi/b_c_d" }, { text: "." }]);
    expect(line("(https://a.fi)")).toEqual([{ text: "(" }, { text: "https://a.fi", href: "https://a.fi" }, { text: ")" }]);
    expect(line("**[a](https://a.fi)**")).toEqual([{ text: "a", bold: true, href: "https://a.fi" }]);
    expect(line("**https://a.fi**")).toEqual([{ text: "https://a.fi", bold: true, href: "https://a.fi" }]);
    expect(line("[https://pankki.fi](https://evil.example)")).toEqual([{ text: "https://evil.example", href: "https://evil.example" }]);
  });
  test("lists, paragraphs and a screen's one line", () => {
    const note = "Moi\nhei\n\n- a\n- **b**\n3. c\n4. d";
    expect(parseNote(note).map((b) => (b.type === "p" ? ["p", b.lines.length] : [b.type, b.start, b.items.length]))).toEqual([["p", 2], ["ul", 1, 2], ["ol", 3, 2]]);
    expect(noteLines(note).map((l) => l.map((p) => p.text).join(""))).toEqual(["Moi", "hei", "a", "b", "3. c", "4. d"]);
  });
  test("a long tangle of marks is parsed at once", () => {
    const start = performance.now();
    for (const s of ["*", "**a", "_a", "[", "[a](", "https://(", "*a *"]) parseNote(s.repeat(500).slice(0, 500));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("the editor's buttons", () => {
  /** `|` marks the selection's ends (one: the caret), before and after. */
  const press = (tool: Tool, marked: string) => {
    const start = marked.indexOf("|");
    const text = marked.replaceAll("|", "");
    const end = marked.lastIndexOf("|") === start ? start : marked.lastIndexOf("|") - 1;
    const e = applyTool(tool, text, start, end, "teksti");
    const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
    const [a, b] = [e.selectFrom, e.selectTo];
    return a === b ? `${out.slice(0, a)}|${out.slice(a)}` : `${out.slice(0, a)}|${out.slice(a, b)}|${out.slice(b)}`;
  };
  test("bold and italic go on and off", () => {
    expect(press("bold", "a |bc| d")).toBe("a **|bc|** d");
    expect(press("bold", "a **|bc|** d")).toBe("a |bc| d");
    expect(press("bold", "a |bc |d")).toBe("a **|bc|** d");
    expect(press("bold", "a |")).toBe("a **|**");
    expect(press("bold", "a **|**")).toBe("a |");
    expect(press("bold", "a **bc|** d")).toBe("a **bc**| d");
    expect(press("italic", "**|bc|**")).toBe("***|bc|***");
    expect(press("italic", "***|bc|***")).toBe("**|bc|**");
    expect(press("bold", "***|bc|***")).toBe("*|bc|*");
    expect(press("bold", "|- a\nb|")).toBe("|- **a**\n**b**|");
  });
  test("lists take whole lines, on, off and from one kind to the other", () => {
    expect(press("ul", "a\nb|c\nd")).toBe("a\n- bc|\nd");
    expect(press("ul", "|a\n\nb|")).toBe("|- a\n\n- b|");
    expect(press("ol", "|- a\n- b|")).toBe("|1. a\n2. b|");
    expect(press("ol", "|1. a\n2. b|")).toBe("|a\nb|");
    expect(press("ul", "|")).toBe("- |");
  });
  test("a link selects what is still to be written", () => {
    expect(press("link", "tule |tänne| nyt")).toBe("tule [tänne](|https://|) nyt");
    expect(press("link", "|https://a.fi|")).toBe("[|teksti|](https://a.fi)");
    expect(press("link", "|")).toBe("[teksti](|https://|)");
  });
});
