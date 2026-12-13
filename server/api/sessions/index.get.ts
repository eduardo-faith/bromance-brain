/** List all conversations for the sidebar, newest first. */
export default defineEventHandler(() => {
  const db = useDb()
  return db
    .prepare(
      `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt
       FROM sessions
       ORDER BY updated_at DESC`,
    )
    .all()
})
