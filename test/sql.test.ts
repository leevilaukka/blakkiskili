import { Glob } from "bun";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { setup } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..");
/** Migrations read the schema of their time; perfcheck measures the disk with a table of its own. */
const SKIPPED = new Set(["src/db/migrations.ts", "src/ops/perfcheck.ts"]);

// Finds a typo or a column that is gone also in a query no other test runs. SQL with `${…}` in it is left out.
test("SQLite accepts every fixed query in src/", async () => {
  const { db } = setup();
  const refused: string[] = [];
  let checked = 0;
  for await (const file of new Glob("src/**/*.ts").scan(ROOT)) {
    if (SKIPPED.has(file)) continue;
    const source = await Bun.file(join(ROOT, file)).text();
    for (const [literal] of source.matchAll(/"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\[^])*`/g)) {
      if (!/^.\s*(?:SELECT|INSERT|UPDATE|DELETE|WITH)\s/.test(literal) || (literal[0] === "`" && literal.includes("${"))) continue;
      const sql = new Function(`return ${literal}`)() as string;
      checked += 1;
      try {
        db.prepare(sql).finalize();
      } catch (e) {
        refused.push(`${file}: ${(e as Error).message}\n${sql}`);
      }
    }
  }
  expect(refused).toEqual([]);
  expect(checked).toBeGreaterThan(300); // the search above still finds them
});
