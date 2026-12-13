import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

let db: DatabaseSync | null = null

/**
 * Lazily open the persistent SQLite store and ensure the schema exists.
 * Uses Node's built-in `node:sqlite` (no native compile step) — one file,
 * no DB server. Persistence survives LXC/process restarts.
 * Path comes from runtimeConfig.dbPath (NUXT_DB_PATH in production).
 */
export function useDb(): DatabaseSync {
  if (db) return db

  const { dbPath } = useRuntimeConfig()
  const file = resolve(dbPath)
  mkdirSync(dirname(file), { recursive: true })

  db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA foreign_keys = ON;')

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id          TEXT PRIMARY KEY,
      title       TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id          TEXT PRIMARY KEY,
      session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      role        TEXT NOT NULL,
      content     TEXT NOT NULL,
      sources     TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_messages_session
      ON messages(session_id, created_at);
  `)

  return db
}
