/**
 * List all synced episodes (title + shownotes) as JSON. This is what the n8n
 * shownotes-index workflow reads to chunk, embed and upsert into Qdrant.
 */
export default defineEventHandler(() => {
  const db = useDb()
  return db
    .prepare(
      `SELECT guid, episode_number AS episodeNumber, title, shownotes,
              published_at AS publishedAt, duration, audio_url AS audioUrl,
              synced_at AS syncedAt
       FROM episodes
       ORDER BY episode_number DESC NULLS LAST, published_at DESC`,
    )
    .all()
})
