/**
 * Full details for one episode by its number — used by the frontend modal that
 * shows the complete shownotes behind a "Diese Folgen könnten auch interessant
 * sein" recommendation.
 */
export default defineEventHandler((event) => {
  const raw = getRouterParam(event, 'episodeNumber')
  const episodeNumber = Number(raw)
  if (!Number.isFinite(episodeNumber)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid episode number' })
  }

  const db = useDb()
  const row = db
    .prepare(
      `SELECT episode_number AS episodeNumber, title, shownotes,
              published_at AS publishedAt, duration, audio_url AS audioUrl
       FROM episodes
       WHERE episode_number = ?
       LIMIT 1`,
    )
    .get(episodeNumber)

  if (!row) throw createError({ statusCode: 404, statusMessage: 'Episode not found' })
  return row
})
