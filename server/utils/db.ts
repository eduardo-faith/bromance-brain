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

    -- Podcast episodes scraped from the Acast RSS feed (title + shownotes).
    -- Keyed by the feed's stable guid so a re-sync upserts in place. This is
    -- the app-side source of truth the n8n shownotes-index workflow reads.
    CREATE TABLE IF NOT EXISTS episodes (
      guid            TEXT PRIMARY KEY,
      episode_number  INTEGER,
      title           TEXT NOT NULL,
      shownotes       TEXT,
      published_at    TEXT,
      duration        TEXT,
      audio_url       TEXT,
      synced_at       TEXT NOT NULL
    );

    -- Small key/value store for app state (feed hash, last sync/reindex time).
    CREATE TABLE IF NOT EXISTS app_meta (
      key    TEXT PRIMARY KEY,
      value  TEXT
    );
  `)

  // Migrate: add messages.related_episodes to older DBs that predate the
  // "Diese Folgen könnten auch interessant sein" shownote recommendations.
  const cols = db.prepare(`PRAGMA table_info(messages)`).all() as Array<{ name: string }>
  if (!cols.some((c) => c.name === 'related_episodes')) {
    db.exec(`ALTER TABLE messages ADD COLUMN related_episodes TEXT`)
  }

  return db
}

/** Read a value from the app_meta key/value store, or null if unset. */
export function getMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

/** Write (upsert) a value into the app_meta key/value store. */
export function setMeta(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value)
}
