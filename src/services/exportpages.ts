// The personal-data export as pages to look at (index.html and html/ in the zip of /tiedot and
// Asetukset → Lataa kaikki tiedot), made from the same documents as its JSON files. They must open
// from a disk, offline and in a phone's file preview, for years: no scripts, nothing loaded, styles
// and the picture in each page. Everything in the documents is shown, except HIDDEN.

import { INTL_LOCALES, currentLocale } from "../i18n.ts";
import { EXPORT_TEXTS, type ExportField, type ExportFile, type ExportPage, type ExportSection } from "../exporttexts.ts";
import { dateTime, escapeAttribute, escapeHtml, longDate } from "../lib/format.ts";
import { nightOf } from "../lib/hangover.ts";
import { STANDARD_DRINK_GRAMS } from "../lib/units.ts";
import type { GdprExport } from "./accounts.ts";
import { EXPORT_LOGO } from "./exportlogo.ts";

/** Which page shows which file; the pages come in this order. */
const PAGE_OF: Record<ExportFile, Exclude<ExportPage, "index">> = {
  "drinks.json": "drinks",
  "favorites.json": "favorites",
  "mixed-drinks.json": "favorites",
  "mornings-after.json": "mornings",
  "calibration.json": "mornings",
  "groups.json": "groups",
  "products.json": "products",
  "feedback.json": "products",
  "account.json": "account",
  "logins.json": "account",
  "notifications.json": "notifications",
};
const PAGES: ExportPage[] = ["index", ...new Set(Object.values(PAGE_OF))];

/** Only in the JSON: row numbers and what describes the files themselves (index.html says so). */
const HIDDEN: ReadonlySet<string> = new Set<ExportField | "format" | "files" | "exportedAt">(["id", "productId", "format", "files", "exportedAt"]);
/** Lists with more columns than this are folding rows instead of a table. */
const TABLE_COLUMNS = 5;
/** What a folding row is called: the first of these it has. */
const ROW_NAMES: readonly ExportField[] = ["name", "measuredAt", "loginPlatform", "createdAt"];

type Doc = Record<string, unknown>;
type Drink = GdprExport["drinks.json"]["drinks"][number];
/** With its time as shown: "la 5.12. 22:30". */
type Timed = Drink & { time: string };

const CSS = `
:root{color-scheme:light dark;--top:#52000a;--page:#f6f3f3;--card:#fff;--panel:#f3f4f6;--line:#e5e7eb;--fg:#09090b;--dim:#5b6472;--link:#bf1616;--bar:#bf1616}
@media(prefers-color-scheme:dark){:root{--page:#141011;--card:#211b1c;--panel:#2c2526;--line:#3a3132;--fg:#f4f1f1;--dim:#b3a9aa;--link:#ff8d86;--bar:#e5483f}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--fg);font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
header{background:var(--top);color:#fff;padding:18px 20px 74px}
header>div{max-width:980px;margin:auto}
header p{margin:0;opacity:.85;overflow-wrap:anywhere}
.brand{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;font-weight:700}
.brand img{width:34px;height:34px;border-radius:8px}
h1{font-size:28px;line-height:1.2;margin:22px 0 4px}
main{max-width:1020px;margin:-50px auto 0;padding:0 20px 40px;display:grid;grid-template-columns:210px minmax(0,1fr);gap:18px;align-items:start}
.card,nav{background:var(--card);border-radius:10px;box-shadow:0 1px 3px #0002,0 4px 14px #0000000f;padding:18px 20px;margin-bottom:16px}
nav{padding:8px}
nav a{display:block;padding:8px 12px;border-radius:6px;color:var(--fg);text-decoration:none}
nav a[aria-current]{background:var(--panel);font-weight:650;color:var(--link)}
h2{font-size:18px;margin:0 0 6px}
.dim{color:var(--dim);font-size:14px;margin:0 0 12px}
.dim:last-child{margin:0}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:14px}
.stats b{display:block;font-size:24px;line-height:1.25}
.stats span{color:var(--dim);font-size:13px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:10px}
.tiles a{background:var(--panel);border-radius:8px;padding:12px 14px;text-decoration:none;color:var(--fg)}
.tiles b{display:block;color:var(--link)}
.tiles span{font-size:13px;color:var(--dim)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%}
th{text-align:left;font-size:13px;font-weight:600;color:var(--dim)}
td,th{padding:8px 14px 8px 0;border-top:1px solid var(--line);vertical-align:top}
td{white-space:pre-line;overflow-wrap:break-word}
tr:first-child th{border-top:0}
.n{text-align:right;white-space:nowrap}
td:last-child,th:last-child{padding-right:0}
dl{display:grid;grid-template-columns:minmax(120px,38%) minmax(0,1fr);margin:0}
dt,dd{margin:0;padding:8px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}
dt{color:var(--dim);padding-right:14px}
dd{white-space:pre-line}
dt:first-of-type,dd:first-of-type{border-top:0}
details{border-top:1px solid var(--line)}
details dl{padding:0 0 12px 18px}
summary{cursor:pointer;padding:11px 0;font-weight:600;overflow-wrap:anywhere}
summary span{float:right;font-weight:400;color:var(--dim);margin-left:12px}
svg{display:block;width:100%;height:auto}
svg text{fill:var(--dim);font-size:11px}
svg rect{fill:var(--bar)}
.note{border-left:3px solid var(--bar);padding-left:12px;margin:0}
code{font-size:13px;overflow-wrap:anywhere}
@media(max-width:720px){
main{grid-template-columns:minmax(0,1fr);gap:0;padding:0 12px 30px}
header{padding:14px 16px 70px}
h1{font-size:24px;margin-top:16px}
nav{display:flex;overflow-x:auto;white-space:nowrap}
.card{padding:16px}
td{font-size:14px}
td,th{padding-right:10px}
svg text{font-size:19px}
dl{grid-template-columns:minmax(0,1fr)}
dt{padding-bottom:0;font-size:13px}
dd{border:0;padding-top:0}
}
@media print{nav{display:none}main{display:block}}
`;

/**
 * The pages and README.txt by their path in the zip, in the language in force. Yields after each
 * drink and row, so that a big account's can be made `inSlices`.
 */
export function* exportPages(files: GdprExport): Generator<void, Record<string, string>> {
  const view = new View(files);
  const out: Record<string, string> = { "README.txt": readme(files) };
  for (const p of PAGES) {
    out[pathOf(p)] = yield* view.page(p);
    yield;
  }
  return out;
}

/** How to use the files, with the same warning as index.html. */
function readme(files: GdprExport): string {
  const t = EXPORT_TEXTS[currentLocale()];
  const parts = [
    `Bläkkiskili – ${t.title}\n${t.downloaded} ${dateTime(Date.parse(files["account.json"].exportedAt!))}`,
    ...[t.readme.use, t.keep_safe, t.readme.contents, t.json, t.readme.import].map(({ title, text }) => `${title.toUpperCase()}\n${text}`),
  ];
  return `${parts.join("\n\n")}\n`.replaceAll("\n", "\r\n"); // read in any Windows editor too
}

const pathOf = (page: ExportPage) => (page === "index" ? "index.html" : `html/${page}.html`);
const isObject = (v: unknown): v is Doc => typeof v === "object" && v !== null && !Array.isArray(v);
const isObjects = (v: unknown): v is Doc[] => Array.isArray(v) && v.length > 0 && v.every(isObject);
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
/** What is a time by its field; typed text that only looks like one is left as it is. */
const isTime = (key: string, v: string) => (/(At|Since|until|from|UpTo)$/.test(key) && ISO_TIME.test(v));

class View {
  private readonly locale = currentLocale();
  private readonly t = EXPORT_TEXTS[this.locale];
  private readonly intl = INTL_LOCALES[this.locale];
  private readonly decimals = new Intl.NumberFormat(this.intl, { maximumFractionDigits: 4 });
  private readonly whole = new Intl.NumberFormat(this.intl, { maximumFractionDigits: 0 });
  private readonly oneDecimal = new Intl.NumberFormat(this.intl, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  private readonly weekdays = [0, 1, 2, 3, 4, 5, 6].map((d) => new Intl.DateTimeFormat(this.intl, { weekday: "short", timeZone: "UTC" }).format(Date.UTC(2026, 1, 1 + d)));
  private readonly months = Array.from({ length: 12 }, (_, m) => new Intl.DateTimeFormat(this.intl, { month: "long", timeZone: "UTC" }).format(Date.UTC(2026, m, 1)));
  private readonly groupNames: Map<string, string>;

  constructor(private readonly files: GdprExport) {
    this.groupNames = new Map(files["groups.json"].memberships.flatMap((g) => (g.name ? [[g.groupId, g.name] as const] : [])));
  }

  *page(page: ExportPage): Generator<void, string> {
    const { t } = this;
    const { account, exportedAt } = this.files["account.json"];
    const up = page === "index" ? "" : "../";
    const title = page === "index" ? t.title : t.pages[page];
    const lead = page === "index" ? `${account.name} · ${t.downloaded} ${dateTime(Date.parse(exportedAt!))}` : t.leads[page];
    const nav = PAGES.map((p) => `<a href="${up}${pathOf(p)}"${p === page ? ' aria-current="page"' : ""}>${escapeHtml(t.pages[p])}</a>`).join("");
    let body = "";
    if (page === "index") body = yield* this.index();
    else for (const [key, value] of this.sections(page)) body += yield* this.section(key, value);
    return `<!doctype html>
<html lang="${this.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)} – Bläkkiskili</title><style>${CSS}</style></head>
<body><header><div><a class="brand" href="${up}index.html"><img src="${EXPORT_LOGO}" alt="">Bläkkiskili</a><h1>${escapeHtml(title)}</h1><p>${escapeHtml(lead)}</p></div></header>
<main><nav aria-label="${escapeAttribute(t.nav)}">${nav}</nav><div>${body}</div></main></body></html>
`;
  }

  /** A page's sections: the keys of its files' documents. */
  private sections(page: ExportPage): [ExportSection, unknown][] {
    return (Object.keys(PAGE_OF) as ExportFile[])
      .filter((f) => PAGE_OF[f] === page)
      .flatMap((f) => Object.entries(this.files[f]))
      .filter(([key]) => !HIDDEN.has(key)) as [ExportSection, unknown][];
  }

  private *index(): Generator<void, string> {
    const { t } = this;
    const { drinks } = this.files["drinks.json"];
    const nights = new Set<string>();
    for (const d of drinks) {
      nights.add(nightOf(Date.parse(d.createdAt!)).key);
      yield;
    }
    const stats: [string, string][] = [
      [this.whole.format(drinks.length), t.stats.drinks],
      [this.whole.format(standardDrinks(drinks)), t.stats.standard_drinks],
      [this.whole.format(nights.size), t.stats.nights],
      [this.whole.format(this.files["groups.json"].memberships.length), t.stats.groups],
    ];
    const tiles = PAGES.filter((p) => p !== "index").map((p) => {
      const has = this.sections(p).flatMap(([key, v]) =>
        Array.isArray(v) ? (v.length ? [`${t.sections[key].title} ${this.whole.format(v.length)}`] : []) : v === null ? [] : [t.sections[key].title],
      );
      return `<a href="${pathOf(p)}"><b>${escapeHtml(t.pages[p])}</b><span>${escapeHtml(has.slice(0, 3).join(" · ") || t.nothing)}</span></a>`;
    });
    return (
      card(t.pages.index, `<div class="stats">${stats.map(([n, what]) => `<div><b>${n}</b><span>${escapeHtml(what)}</span></div>`).join("")}</div>`) +
      card(t.contents, `<div class="tiles">${tiles.join("")}</div>`) +
      card(t.keep_safe.title, `<p class="note">${escapeHtml(t.keep_safe.text)}</p>`) +
      card(t.json.title, `<p class="dim">${escapeHtml(t.json.text)}</p>`)
    );
  }

  private *section(key: ExportSection, value: unknown): Generator<void, string> {
    if (key === "drinks") return yield* this.drinks(value as Drink[]);
    const { title, hint } = this.t.sections[key];
    if (Array.isArray(value) && !value.length) return card(title, this.nothing(), hint);
    if (isObjects(value)) return card(title, yield* this.rows(value), hint);
    if (isObject(value)) return card(title, this.fields(value), hint);
    return card(title, `<p class="dim">${value === null ? escapeHtml(this.t.nothing) : this.value(key, value)}</p>`, hint);
  }

  private nothing = () => `<p class="dim">${escapeHtml(this.t.nothing)}</p>`;

  /** The drinks, newest first: a card for each year with a bar for each month, and the months folded. */
  private *drinks(drinks: readonly Drink[]): Generator<void, string> {
    const { t } = this;
    if (!drinks.length) return card(t.sections.drinks.title, this.nothing());
    const years = new Map<number, Map<number, Timed[]>>();
    for (const d of drinks.toReversed()) {
      // "5.12.2026 22:30", taken apart: asking for the time zone's clock is the slow part, so once a drink.
      const [date, clock] = dateTime(Date.parse(d.createdAt!)).split(" ") as [string, string];
      const [day, month, year] = date.split(".").map(Number) as [number, number, number];
      const time = `${this.weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]!} ${day}.${month}. ${clock}`;
      let months = years.get(year);
      if (!months) years.set(year, (months = new Map()));
      const list = months.get(month - 1);
      if (list) list.push({ ...d, time });
      else months.set(month - 1, [{ ...d, time }]);
      yield;
    }
    let open = " open"; // only the newest month
    let cards = "";
    for (const [year, months] of years) {
      let lists = "";
      for (const [month, list] of months) {
        const name = this.months[month]!;
        lists += `<details${open}><summary>${escapeHtml(name[0]!.toUpperCase() + name.slice(1))}<span>${escapeHtml(this.amount(list))}</span></summary>${yield* this.drinkTable(list)}</details>`;
        open = "";
      }
      cards += card(String(year), this.chart(year, months) + lists, `${this.amount([...months.values()].flat())}. ${t.chart_hint}`);
    }
    return cards;
  }

  private amount = (drinks: readonly Drink[]) => this.t.amount(drinks.length, this.oneDecimal.format(standardDrinks(drinks)));

  private *drinkTable(drinks: readonly Timed[]): Generator<void, string> {
    const { fields } = this.t;
    let rows = "";
    for (const d of drinks) {
      rows += `<tr><td>${d.time}</td><td>${escapeHtml(d.description)}</td><td class="n">${this.value("alcoholMg", d.alcoholMg)}</td><td class="n">${this.value("kcal", d.kcal)}</td></tr>`;
      yield;
    }
    return `<div class="scroll"><table><tr><th>${escapeHtml(this.t.time)}</th><th>${escapeHtml(fields.description)}</th><th class="n">${escapeHtml(fields.alcoholMg)}</th><th class="n">${escapeHtml(fields.kcal)}</th></tr>${rows}</table></div>`;
  }

  /** Standard drinks by month, as bars. */
  private chart(year: number, months: ReadonlyMap<number, readonly Drink[]>): string {
    const amounts = Array.from({ length: 12 }, (_, m) => standardDrinks(months.get(m) ?? []));
    const most = Math.max(...amounts, 1);
    const bars = amounts.map((n, m) => {
      const x = 8 + m * 53;
      const height = (n / most) * 120;
      const label = (y: number, text: string) => `<text x="${x + 19}" y="${y.toFixed(1)}" text-anchor="middle">${text}</text>`;
      const bar = n > 0 ? `<rect x="${x}" y="${(145 - height).toFixed(1)}" width="38" height="${height.toFixed(1)}" rx="3"/>${label(139 - height, this.whole.format(n))}` : "";
      return bar + label(164, String(m + 1));
    });
    return `<svg viewBox="0 -8 640 178" role="img" aria-label="${escapeAttribute(`${this.t.chart_label} ${year}`)}">${bars.join("")}</svg>`;
  }

  /** A list as a table, or as folding rows when it has too many columns for one. */
  private *rows(rows: readonly Doc[]): Generator<void, string> {
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => !HIDDEN.has(k));
    if (keys.length > TABLE_COLUMNS) {
      let folding = "";
      for (const r of rows) {
        const by = ROW_NAMES.find((k) => typeof r[k] === "string" && r[k] !== "");
        const at = by === "name" ? (r.joinedAt ?? r.createdAt) : null;
        const right = typeof at === "string" ? `<span>${longDate(Date.parse(at))}</span>` : "";
        folding += `<details><summary>${by ? this.value(by, r[by]) : "–"}${right}</summary>${this.fields(r)}</details>`;
        yield;
      }
      return folding;
    }
    // Numbers go right, headings with them.
    const right = new Set(keys.filter((k) => rows.some((r) => typeof r[k] === "number") && !this.t.values[k as ExportField]));
    const cls = (k: string) => (right.has(k) ? ' class="n"' : "");
    const head = keys.map((k) => `<th${cls(k)}>${escapeHtml(this.label(k))}</th>`).join("");
    let body = "";
    for (const r of rows) {
      body += `<tr>${keys.map((k) => `<td${cls(k)}>${this.value(k, r[k])}</td>`).join("")}</tr>`;
      yield;
    }
    return `<div class="scroll"><table><tr>${head}</tr>${body}</table></div>`;
  }

  private fields(doc: Doc): string {
    const shown = Object.entries(doc).filter(([k]) => !HIDDEN.has(k));
    return `<dl>${shown.map(([k, v]) => `<dt>${escapeHtml(this.label(k))}</dt><dd>${this.value(k, v)}</dd>`).join("")}</dl>`;
  }

  /** The type checker holds that every field has a label; the name itself if one slips by. */
  private label = (key: string): string => this.t.fields[key as ExportField] ?? key;

  /** One value as HTML. */
  private value(key: string, v: unknown): string {
    if (v === null || v === undefined || v === "") return "–";
    if (key === "state") return `<code>${escapeHtml(JSON.stringify(v))}</code>`; // whatever a bot flow keeps
    if (typeof v === "boolean") return escapeHtml(v ? this.t.yes : this.t.no);
    if (typeof v === "number" || typeof v === "string") {
      const word = this.t.values[key as ExportField]?.[v];
      if (word !== undefined) return escapeHtml(word);
    }
    if (typeof v === "number") {
      if (key === "alcoholMg") return this.oneDecimal.format(v / 1000 / STANDARD_DRINK_GRAMS);
      // An id is not an amount: no thousands separators.
      return key.endsWith("Id") ? String(v) : this.decimals.format(v);
    }
    if (typeof v === "string") {
      if (key === "groupId") return escapeHtml(this.groupNames.get(v) ?? v);
      if (key === "night") return v.split("-").map(Number).reverse().join(".");
      return isTime(key, v) ? dateTime(Date.parse(v)) : escapeHtml(v);
    }
    if (isObjects(v)) return inOneGo(this.rows(v)); // a few: a mix's parts, the model's history
    if (Array.isArray(v)) return v.length ? v.map((x) => this.value(key, x)).join(", ") : "–";
    return Object.entries(v)
      .filter(([k]) => !HIDDEN.has(k))
      .map(([k, x]) => `${escapeHtml(this.label(k))}: ${this.value(k, x)}`)
      .join("\n");
  }
}

/** Runs `work` to its end without stopping. */
export function inOneGo<T>(work: Generator<void, T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

const standardDrinks = (drinks: readonly Drink[]) => drinks.reduce((sum, d) => sum + d.alcoholMg, 0) / 1000 / STANDARD_DRINK_GRAMS;
const card = (title: string, body: string, hint?: string) => `<section class="card"><h2>${escapeHtml(title)}</h2>${hint ? `<p class="dim">${escapeHtml(hint)}</p>` : ""}${body}</section>`;
