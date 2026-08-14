import Database from "better-sqlite3";
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Opens (creating if needed) the SQLite database and applies schema.sql.
 * Exported as a function rather than a module-level singleton so tests can
 * spin up an isolated in-memory database per test file.
 */
export function openDb(path: string = defaultDbPath()): Database.Database {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  const schema = readFileSync(join(__dirname, "schema.sql"), "utf-8");
  db.exec(schema);
  migrateAddDomainColumn(db);
  return db;
}

/**
 * `CREATE TABLE IF NOT EXISTS` (above) only applies to a brand-new database
 * — an `activity_events` table created before the `domain` column existed
 * is left as-is, and every INSERT that references `domain` would then fail
 * at runtime. This is a one-off, idempotent ALTER TABLE for that case
 * (checked via PRAGMA table_info rather than a fragile "ADD COLUMN IF NOT
 * EXISTS", which SQLite doesn't support).
 */
function migrateAddDomainColumn(db: Database.Database): void {
  const columns = db.prepare(`PRAGMA table_info(activity_events)`).all() as { name: string }[];
  if (!columns.some(c => c.name === "domain")) {
    db.exec(`ALTER TABLE activity_events ADD COLUMN domain TEXT`);
  }
}

function defaultDbPath(): string {
  const dataDir = join(__dirname, "..", "data");
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, "activity.db");
}
