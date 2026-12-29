// Writes src/db/queries.gen.ts: the row and parameters of every fixed SQL string given to
// `.query()` in src/, by preparing each against an empty database with all the migrations.
//
//   bun run sql:types
//
// SQL that SQLite refuses (a typo, a column that is gone) fails here. test/sqltypes.test.ts fails
// when the file is behind the code. SQL with `${…}` in it or put together at run time is
// left out, and so are pragmas, whose types SQLite doesn't tell.
//
// SQLite tells the names of the results. Their types are read from the SQL: a column's from the
// schema, and those of the usual functions and sums. Where that isn't certain, the type errs towards
// `| null` or `unknown`, never the other way, and the caller narrows it with a cast.

import { Glob } from "bun";
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { openDatabase } from "../src/db/index.ts";
import { createCrypto } from "../src/lib/ids.ts";

const ROOT = join(import.meta.dir, "..");
export const OUTPUT = join(ROOT, "src/db/queries.gen.ts");

/**
 * Migrations read the schema of their time, perfcheck measures the disk with a table of its own, and
 * what this script wrote last time would keep queries that are gone.
 */
const SKIPPED = new Set(["src/db/migrations.ts", "src/ops/perfcheck.ts", "src/db/queries.gen.ts"]);

interface Type {
  /** A TypeScript type without null. */
  ts: string;
  nullable: boolean;
}
const UNKNOWN: Type = { ts: "unknown", nullable: false };
const NUMBER: Type = { ts: "number", nullable: false };
const COLUMN_TYPES: Record<string, string> = { TEXT: "string", INTEGER: "number", INT: "number", REAL: "number", BLOB: "Uint8Array" };

const AGGREGATE = /\b(?:count|sum|total|avg|min|max|group_concat|string_agg|json_group_\w+)\s*\(/i;

const print = (t: Type) => (t.nullable && t.ts !== "unknown" ? `${t.ts} | null` : t.ts);

const LITERAL = /"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[^])*`/.source;

export interface Found {
  /** Given to `.query()` as they are: SQLite must accept them. */
  queries: string[];
  /** Other strings that look like SQL, such as those given to a helper that takes SQL. */
  others: string[];
}

/** The fixed SQL strings in a source text, as the program sees them. */
export function findQueries(source: string): Found {
  const read = (literals: string[]) =>
    literals.filter((l) => l[0] === '"' || !/(?<!\\)\$\{/.test(l)).map((l) => new Function(`return ${l}`)() as string);
  const given = source.matchAll(new RegExp(`\\.query(?:<[^()]*>)?\\(\\s*(${LITERAL})\\s*,?\\s*\\)`, "g"));
  const all = source.match(new RegExp(LITERAL, "g")) ?? [];
  return { queries: read([...given].map((m) => m[1]!)), others: read(all.filter((l) => /^.\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH)\s/.test(l))) };
}

/** The SQL with what is in quotes, comments and parentheses blanked, positions kept: what is left is its top level. */
function topLevel(sql: string): string {
  let depth = 0;
  return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[^]*?\*\/|[^]/g, (token) => {
    if (token.length > 1) return "_".repeat(token.length);
    if (token === ")") depth -= 1;
    const shown = depth === 0 ? token : "_";
    if (token === "(") depth += 1;
    return shown;
  });
}

/** The SQL with its subqueries blanked. */
function withoutSubqueries(sql: string): string {
  const start = /\(\s*SELECT\b/i.exec(sql);
  if (!start) return sql;
  const inner = topLevel(sql.slice(start.index)).indexOf(")") + 1;
  return withoutSubqueries(sql.slice(0, start.index) + "_".repeat(inner) + sql.slice(start.index + inner));
}

/** Splits at the top-level matches of `separator`. */
function split(sql: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let from = 0;
  for (const m of topLevel(sql).matchAll(separator)) {
    parts.push(sql.slice(from, m.index));
    from = m.index + m[0].length;
  }
  return [...parts, sql.slice(from)].map((p) => p.trim());
}

/** Where the list of results is in the SQL; null if it gives none, or is a kind not looked into. */
function resultList(sql: string): { from: number; to: number } | null {
  const top = topLevel(sql);
  const returning = /\bRETURNING\b/i.exec(top);
  if (returning) return { from: returning.index + returning[0].length, to: sql.length };
  const select = /\bSELECT\b(?:\s+DISTINCT\b)?/i.exec(top);
  if (!select) return null;
  const from = select.index + select[0].length;
  const end = /\b(?:FROM|WHERE|LIMIT)\b/i.exec(top.slice(from));
  return { from, to: end ? from + end.index : sql.length };
}

/** A table the SQL reads or writes, under the name the SQL gives it. */
interface Source {
  name: string;
  columns: Map<string, Type>;
}

const KEYWORDS = /^(?:ON|USING|JOIN|LEFT|RIGHT|FULL|INNER|OUTER|CROSS|NATURAL|WHERE|SET|VALUES|DEFAULT|SELECT|GROUP|ORDER|LIMIT|RETURNING|INDEXED|NOT|WINDOW|HAVING)$/i;

export class Typer {
  private readonly tables = new Map<string, Map<string, Type>>();

  constructor(private readonly db: Database) {
    const names = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    for (const { name } of names) {
      const columns = db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string; type: string; notnull: number; pk: number }[];
      const keys = columns.filter((c) => c.pk > 0).length;
      const typed = columns.map((c): [string, Type] => {
        const rowid = c.pk > 0 && keys === 1 && c.type.toUpperCase() === "INTEGER";
        return [c.name, { ts: COLUMN_TYPES[c.type.toUpperCase()] ?? "unknown", nullable: c.notnull !== 1 && !rowid }];
      });
      this.tables.set(name, new Map(typed));
    }
  }

  /** `[row, parameters]` as TypeScript. Throws if SQLite refuses the SQL. */
  type(sql: string): string {
    const statement = this.db.prepare(sql);
    const names = statement.columnNames;
    const params = `[${Array.from({ length: statement.paramsCount }, () => "B").join(", ")}]`;
    if (names.length === 0) return `[never, ${params}]`;
    const results = this.results(sql);
    const row = new Map<string, string>();
    // Not as many as SQLite says: misread. Of two with the same name only one is in the row.
    names.forEach((name, i) => row.set(name, row.has(name) || results.length !== names.length ? "unknown" : print(results[i]!)));
    return `[{ ${[...row].map(([name, ts]) => `${/^[a-z_]\w*$/i.test(name) ? name : JSON.stringify(name)}: ${ts}`).join("; ")} }, ${params}]`;
  }

  /** The type of each result. `outer`: the tables around a subquery, which it can use too. */
  private results(sql: string, outer: Source[][] = []): Type[] {
    const top = topLevel(sql);
    const list = resultList(sql);
    // A UNION's halves can differ, and a WITH can name its own table like a real one.
    if (!list || /\b(?:UNION|INTERSECT|EXCEPT|WITH)\b/i.test(top)) return [];
    const scopes = [this.sources(top), ...outer];
    const items = split(sql.slice(list.from, list.to), /,/g);
    // Totals over no rows are still a row, in which the plain columns are null.
    const total = AGGREGATE.test(withoutSubqueries(items.join(","))) && !/\bGROUP\s+BY\b/i.test(top);
    return items.flatMap((item) => {
      const star = /^(?:(\w+)\s*\.\s*)?\*$/.exec(item);
      if (!star) return [this.expression(item.replace(/\s+AS\s+(?:\w+|"[^"]*")$/i, ""), scopes, total)];
      return scopes[0]!.filter((s) => !star[1] || s.name === star[1].toLowerCase()).flatMap((s) => [...s.columns.values()]);
    });
  }

  /** The tables at the top level of the SQL, in order. Subqueries and functions like json_each are left out. */
  private sources(top: string): Source[] {
    const end = /\b(?:WHERE|GROUP\s+BY|ORDER\s+BY|LIMIT|RETURNING|SET|VALUES)\b/i;
    const start = /\b(?:FROM|INTO|UPDATE(?:\s+OR\s+\w+)?)\b/i.exec(top);
    if (!start) return [];
    const rest = top.slice(start.index + start[0].length);
    const clause = `, ${rest.slice(0, end.exec(rest)?.index)}`;
    const allNullable = /\b(?:RIGHT|FULL)\s+(?:OUTER\s+)?JOIN\b/i.test(clause);
    return [...clause.matchAll(/(,|\b(LEFT\s+(?:OUTER\s+)?)?JOIN\b)\s*(\w+)(?:\s+(?:AS\s+)?(\w+))?/gi)].flatMap(([, , left, table, alias]) => {
      const columns = this.tables.get(table!);
      if (!columns) return [];
      const nullable = allNullable || !!left; // the joined side may have no row
      return [
        {
          name: (alias && !KEYWORDS.test(alias) ? alias : table!).toLowerCase(),
          columns: nullable ? new Map([...columns].map(([c, t]) => [c, { ...t, nullable: true }])) : columns,
        },
      ];
    });
  }

  private expression(expr: string, scopes: Source[][], total: boolean): Type {
    const of = (e: string) => this.expression(e, scopes, total);
    if (/^\d+$/.test(expr)) return NUMBER;
    if (/^'(?:[^']|'')*'$/.test(expr)) return { ts: "string", nullable: false };
    if (/^NULL$/i.test(expr)) return { ts: "null", nullable: false };

    const column = /^(?:(\w+)\s*\.\s*)?(\w+)$/.exec(expr);
    if (column) {
      for (const scope of scopes) {
        const found = scope.filter((s) => (!column[1] || s.name === column[1].toLowerCase()) && s.columns.has(column[2]!));
        if (found.length > 1) return UNKNOWN;
        const type = found[0]?.columns.get(column[2]!);
        if (type) return { ts: type.ts, nullable: type.nullable || total };
      }
      return UNKNOWN;
    }

    const top = topLevel(expr);
    if (/^(?:NOT\s+)?EXISTS\s*\(_*\)$/i.test(top)) return NUMBER;
    if (/^\(_*\)$/.test(top)) {
      const inner = expr.slice(1, -1).trim();
      if (!/^SELECT\b/i.test(inner)) return of(inner);
      const type = this.results(inner, scopes)[0] ?? UNKNOWN;
      // It may find no row; a count without groups always gives one.
      const always = /^SELECT\s+count\s*\(_*\)\s+FROM\b/i.test(topLevel(inner)) && !/\b(?:GROUP|HAVING|LIMIT|OFFSET)\b/i.test(topLevel(inner));
      return always ? type : { ...type, nullable: true };
    }

    const call = /^(\w+)\s*\(_*\)$/.exec(top);
    if (call) {
      const args = split(expr.slice(expr.indexOf("(") + 1, -1), /,/g);
      switch (call[1]!.toLowerCase()) {
        case "count":
        case "total":
          return NUMBER;
        case "sum":
          return { ts: "number", nullable: true };
        case "min":
        case "max":
          return args.length === 1 ? { ...of(args[0]!), nullable: true } : UNKNOWN;
        case "coalesce":
        case "ifnull": {
          const types = args.map(of);
          if (types.some((t) => t.ts === "unknown")) return UNKNOWN;
          const names = new Set(types.map((t) => t.ts).filter((ts) => ts !== "null"));
          return { ts: [...names].join(" | ") || "null", nullable: types.every((t) => t.nullable || t.ts === "null") };
        }
      }
      return UNKNOWN;
    }

    if (!/\|\||->|[=<>~&]|\b(?:CASE|AND|OR|NOT|IS|IN|LIKE|COLLATE|OVER|FILTER|BETWEEN)\b/i.test(top) && /[-+*/%]/.test(top)) {
      const operands = split(expr, /[-+*/%]/g).map(of);
      if (operands.some((o) => o.ts === "unknown" || o.ts === "null")) return UNKNOWN;
      // Divided by zero is null.
      const divides = [...top.matchAll(/[/%]\s*(\d*)/g)].some((m) => !Number(m[1]));
      return { ts: "number", nullable: divides || operands.some((o) => o.nullable) };
    }
    return UNKNOWN;
  }
}

/** The text of queries.gen.ts for the code as it is now. */
export async function generate(): Promise<string> {
  const db = openDatabase(":memory:", createCrypto("only-for-an-empty-database-0123456789"));
  const typer = new Typer(db);
  const types = new Map<string, string>();
  for await (const file of new Glob("src/**/*.ts").scan(ROOT)) {
    if (SKIPPED.has(file)) continue;
    const { queries, others } = findQueries(await Bun.file(join(ROOT, file)).text());
    for (const sql of queries) {
      if (/^\s*PRAGMA\b/i.test(sql)) continue;
      try {
        types.set(sql, typer.type(sql));
      } catch (e) {
        throw new Error(`${file}: ${(e as Error).message}\n${sql}`);
      }
    }
    for (const sql of others) {
      try {
        types.set(sql, typer.type(sql));
      } catch {
        // Part of a query, or not SQL. A helper that takes SQL refuses it in the type check.
      }
    }
  }
  db.close();
  const lines = [...types].sort(([a], [b]) => (a < b ? -1 : 1)).map(([sql, type]) => `  ${JSON.stringify(sql)}: ${type};\n`);
  return `// Written by \`bun run sql:types\` from the queries in src/ and the schema: don't edit.

import type { SQLQueryBindings as B } from "bun:sqlite";

/** By SQL: its row, and its parameters. */
export interface Queries {
${lines.join("")}}
`;
}

if (import.meta.main) {
  const text = await generate();
  await Bun.write(OUTPUT, text);
  console.log(`${OUTPUT}: ${text.split("\n").filter((l) => l.startsWith('  "')).length} queries`);
}
