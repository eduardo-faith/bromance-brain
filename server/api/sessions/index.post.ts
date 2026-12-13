import { randomUUID } from 'node:crypto'

/** Create a new, empty conversation. Its id doubles as the n8n sessionId. */
export default defineEventHandler(() => {
  const db = useDb()
  const now = new Date().toISOString()
  const id = randomUUID()

  db.prepare(
    `INSERT INTO sessions (id, title, created_at, updated_at)
     VALUES (?, ?, ?, ?)`,
  ).run(id, 'Neue Unterhaltung', now, now)

  return { id, title: 'Neue Unterhaltung', createdAt: now, updatedAt: now }
})
