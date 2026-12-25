// Run by test/recovery.test.ts in a process of its own: migrates the database at argv[2] and dies
// (SIGKILL, as when the container is killed) at the moment argv[3] says: "commit" just before
// migration argv[4] commits, "vacuum" when the migrations are done but the file isn't rewritten yet.
import { Database } from "bun:sqlite";
import { migrate } from "../../src/db/index.ts";
import { createCrypto } from "../../src/lib/ids.ts";
import { TEST_SECRET } from "../helpers.ts";

const [, , path, moment, version] = process.argv;
const db = new Database(path!, { strict: true });
db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA synchronous = NORMAL");
db.run("PRAGMA foreign_keys = ON");
const run = db.run.bind(db);
db.run = ((sql: string, ...rest: []) => {
  if (sql === (moment === "commit" ? `PRAGMA user_version = ${version}` : "VACUUM")) process.kill(process.pid, "SIGKILL");
  return run(sql, ...rest);
}) as typeof db.run;
migrate(db, { crypto: createCrypto(TEST_SECRET) });
