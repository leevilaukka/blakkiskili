import { Database } from "bun:sqlite";
import type { Crypto, MigrationCrypto } from "../lib/ids.ts";
import { MIGRATIONS } from "./migrations.ts";
import type {} from "./sqltypes.ts";

/**
 * Stops a start with another APP_SECRET than the data was stored with (a restore on a new server
 * with the wrong .env): nobody would be found, everyone would register anew beside their old data,
 * and an encrypting migration would mix two keys in one file.
 */
function checkSecret(db: Database, crypto: Crypto): void {
  if (!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'").get()) return;
  const names = db.query("SELECT id, name_enc FROM users ORDER BY created_at DESC LIMIT 5").all() as { id: string; name_enc: string }[];
  const opens = ({ id, name_enc }: { id: string; name_enc: string }) => {
    try {
      crypto.open("users.name_enc", id, name_enc);
      return true;
    } catch {
      return false;
    }
  };
  if (names.length && !names.some(opens)) throw new Error("APP_SECRET isn't the one this database was stored with: put the right one in .env (RUNBOOK §4)");
}

export function openDatabase(path: string, crypto: MigrationCrypto): Database {
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  // With WAL, NORMAL syncs the disk at checkpoints instead of on every commit: bun:sqlite is
  // synchronous, so FULL held the event loop for an fsync on each write. A crash of the process
  // loses nothing; a power loss or OS crash may undo the last few commits, never corrupt the file.
  db.run("PRAGMA synchronous = NORMAL");
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");
  // Zeroes deleted and replaced rows. Without it they stay readable in the file's free space until
  // something overwrites them, though the person deleted a drink or their whole account.
  db.run("PRAGMA secure_delete = ON");
  checkSecret(db, crypto);
  migrate(db, { crypto });
  return db;
}

/**
 * Runs the pending migrations, up to `to` (tests use it to build an old schema). `crypto` is
 * needed only when a function migration is among them.
 */
export function migrate(db: Database, { to: target = MIGRATIONS.length, crypto }: { to?: number; crypto?: MigrationCrypto } = {}): void {
  const { user_version: current } = db.query("PRAGMA user_version").get() as { user_version: number };
  if (current >= target) return;
  const keyed = MIGRATIONS.slice(current, target).some((m) => typeof m === "function");
  if (keyed && !crypto) throw new Error("These migrations encrypt data: pass the app's crypto to migrate()");
  // Foreign keys are off while migrating, as SQLite advises for rebuilding a table (its CHECKs
  // can't be altered): with them on, dropping a table others reference would cascade. Each
  // migration must leave no more violations than there were before it, or it is rolled back.
  const violations = () => db.query("PRAGMA foreign_key_check").all().length;
  const { foreign_keys: enforced } = db.query("PRAGMA foreign_keys").get() as { foreign_keys: number };
  db.run("PRAGMA foreign_keys = OFF");
  // Zeroes what is replaced as it goes, in case we never get to the VACUUM below (stopped, or a later
  // migration fails): the next start finds the encrypting one done and wouldn't vacuum again.
  const { secure_delete: zeroing } = db.query("PRAGMA secure_delete").get() as { secure_delete: number };
  if (keyed) db.run("PRAGMA secure_delete = ON");
  try {
    let before = violations();
    for (let v = current; v < target; v += 1) {
      db.transaction(() => {
        const m = MIGRATIONS[v]!;
        if (typeof m === "function") m(db, crypto!);
        else db.run(m);
        const after = violations();
        if (after > before) throw new Error(`Migration ${v + 1} broke ${after - before} foreign key reference(s)`);
        before = after;
        db.run(`PRAGMA user_version = ${v + 1}`);
      })();
    }
  } finally {
    if (enforced) db.run("PRAGMA foreign_keys = ON");
    if (keyed) db.run(`PRAGMA secure_delete = ${zeroing}`);
  }
  if (keyed) {
    // The replaced plaintext is still in the file's free pages (and the WAL) until overwritten:
    // rewrite the file and empty the WAL.
    db.run("VACUUM");
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  }
}
