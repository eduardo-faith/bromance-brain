/** Full message history for one conversation, oldest first. */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing session id' })

  const db = useDb()
  const rows = db
    .prepare(
      `SELECT id, role, content, sources, created_at AS createdAt
       FROM messages
       WHERE session_id = ?
       ORDER BY created_at ASC`,
    )
    .all(id) as Array<{
    id: string
    role: string
    content: string
    sources: string | null
    createdAt: string
  }>

  return rows.map((r) => ({
    ...r,
    sources: r.sources ? JSON.parse(r.sources) : [],
  }))
})
