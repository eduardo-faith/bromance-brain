/** Delete a conversation and all its messages (ON DELETE CASCADE). */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing session id' })

  const db = useDb()
  const info = db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id)

  if (info.changes === 0) {
    throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  }
  return { ok: true }
})
