import { Glob } from "bun";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { findQueries, generate, OUTPUT, Typer } from "../scripts/sql-types.ts";
import { setup } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..");

test("every fixed query is valid SQL, and queries.gen.ts is up to date (bun run sql:types)", async () => {
  expect(await Bun.file(OUTPUT).text()).toBe(await generate());
});

test("every query in queries.gen.ts is still in the code", async () => {
  const code = new Set<string>();
  for await (const file of new Glob("src/**/*.ts").scan(ROOT)) {
    if (join(ROOT, file) === OUTPUT) continue;
    const { queries, others } = findQueries(await Bun.file(join(ROOT, file)).text());
    for (const sql of [...queries, ...others]) code.add(sql);
  }
  const written = [...(await Bun.file(OUTPUT).text()).matchAll(/^  ("(?:[^"\\]|\\.)*"): \[/gm)].map((m) => JSON.parse(m[1]!) as string);
  expect(written.length).toBeGreaterThan(300);
  expect(written.filter((sql) => !code.has(sql))).toEqual([]);
});

test("queries are read as the program sees them, and SQL put together at run time is left out", () => {
  expect(findQueries('db.query("SELECT \\"a\\"").get(); db.query<X, []>(\n  `SELECT 1\n FROM t`,\n).all()').queries).toEqual(['SELECT "a"', "SELECT 1\n FROM t"]);
  expect(findQueries("db.query(`SELECT ${x}`); db.query(sql)")).toEqual({ queries: [], others: [] });
  expect(findQueries('one("SELECT 1 AS n")')).toEqual({ queries: [], others: ["SELECT 1 AS n"] });
});

test("what may be null or isn't known is never typed as if it were", () => {
  const typer = new Typer(setup().db);
  const row = (sql: string) => typer.type(sql).replace(/^\[\{ (.*) \}, \[.*$/, "$1");
  expect(row("SELECT d.id, u.id AS u FROM users u LEFT JOIN drinks d ON d.user_id = u.id")).toBe("id: number | null; u: string");
  expect(row("SELECT a.id, b.id AS b FROM drinks a LEFT JOIN drinks b ON b.id = a.id")).toBe("id: number; b: number | null");
  expect(row("SELECT max(kcal) AS k, id FROM drinks")).toBe("k: number | null; id: number | null");
  expect(row("SELECT user_id, count(*) AS n FROM drinks GROUP BY user_id")).toBe("user_id: string; n: number");
  expect(row("SELECT (SELECT id FROM drinks WHERE user_id = u.id) AS d, (SELECT count(*) FROM drinks) AS n FROM users u")).toBe("d: number | null; n: number");
  expect(row("SELECT id / 2 AS half, id / kcal AS x, id > 1 AS y FROM drinks")).toBe("half: number; x: number | null; y: unknown");
  expect(row("SELECT id FROM drinks UNION SELECT kcal FROM drinks")).toBe("id: unknown");
  expect(row("WITH drinks AS (SELECT NULL AS id) SELECT id FROM drinks")).toBe("id: unknown");
  expect(row("SELECT id FROM (SELECT NULL AS id)")).toBe("id: unknown");
  expect(() => typer.type("SELECT nothing_like_it FROM drinks")).toThrow();
});

// Checked by `bun check`: an unused @ts-expect-error is an error.
test("the row, whether it can be null and the number of parameters are typed", () => {
  const { db } = setup();
  const last = db.query("SELECT * FROM drinks WHERE user_id = ? AND id = ?");
  const row = last.get("nobody", 1);
  expect(row).toBeNull();
  const mg: number | undefined = row?.alcohol_mg;
  expect(mg).toBeUndefined();
  // @ts-expect-error kcal can be null
  const kcal: number | undefined = row?.kcal;
  expect(kcal).toBeUndefined();
  // @ts-expect-error no such column
  expect(row?.alcohol).toBeUndefined();
  // @ts-expect-error one parameter is missing
  const tooFew = () => last.get("nobody");
  expect(tooFew).toBeFunction();
  const built: string = "SELECT 1 AS one";
  // @ts-expect-error SQL that isn't fixed has unknown rows
  expect(db.query(built).get()?.one).toBe(1);
});
