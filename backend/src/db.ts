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
  return db;
}

function defaultDbPath(): string {
  const dataDir = join(__dirname, "..", "data");
  mkdirSync(dataDir, { recursive: true });
  return join(dataDir, "activity.db");
}
