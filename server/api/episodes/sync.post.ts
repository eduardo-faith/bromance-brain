/**
 * Sync the podcast episodes + shownotes from the Acast RSS feed into SQLite.
 *
 * Fast and rate-limit-free (just an HTTP GET + upsert). Two guardrails keep a
 * public, auth-less button from burning the shared, rate-limited embedding
 * quota behind the n8n reindex:
 *   - skip-if-already-indexed: only trigger the reindex when the current feed
 *     content has not yet been reindexed (tracked by episodes_reindexed_hash,
 *     set only after a successful ping — NOT by the per-sync feed hash, so a
 *     sync that ran before the webhook URL was configured doesn't permanently
 *     suppress the first real reindex), and
 *   - cooldown: never retrigger the reindex more than once per COOLDOWN_MS.
 *
 * The reindex is a best-effort fire-and-forget ping to the n8n shownotes-index
 * webhook; its failure never fails the sync itself.
 */
const COOLDOWN_MS = 10 * 60 * 1000

export default defineEventHandler(async (event) => {
  const { acastFeedUrl, shownotesIndexWebhookUrl } = useRuntimeConfig()
  const db = useDb()

  let episodes
  try {
    episodes = await fetchAcastEpisodes(acastFeedUrl)
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Acast-Feed nicht erreichbar' })
  }
  if (episodes.length === 0) {
    throw createError({ statusCode: 502, statusMessage: 'Acast-Feed lieferte keine Folgen' })
  }

  const hash = episodesHash(episodes)
  const changed = hash !== getMeta(db, 'episodes_feed_hash')
  const now = new Date().toISOString()

  // Upsert every episode by its stable guid, in one transaction.
  const upsert = db.prepare(
    `INSERT INTO episodes
       (guid, episode_number, title, shownotes, published_at, duration, audio_url, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(guid) DO UPDATE SET
       episode_number = excluded.episode_number,
       title          = excluded.title,
       shownotes      = excluded.shownotes,
       published_at   = excluded.published_at,
       duration       = excluded.duration,
       audio_url      = excluded.audio_url,
       synced_at      = excluded.synced_at`,
  )
  db.exec('BEGIN')
  try {
    for (const e of episodes) {
      upsert.run(
        e.guid,
        e.episodeNumber,
        e.title,
        e.shownotes,
        e.publishedAt,
        e.duration,
        e.audioUrl,
        now,
      )
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  setMeta(db, 'episodes_feed_hash', hash)
  setMeta(db, 'episodes_synced_at', now)

  // Trigger the n8n reindex only when the current content hasn't been
  // reindexed yet (not merely "unchanged since last sync") and the cooldown
  // elapsed. Gating on the last successfully reindexed hash means a sync that
  // ran before the webhook was configured still reindexes on the next sync.
  const needsReindex = hash !== getMeta(db, 'episodes_reindexed_hash')
  const lastReindex = getMeta(db, 'episodes_reindexed_at')
  const cooledDown = !lastReindex || Date.now() - new Date(lastReindex).getTime() >= COOLDOWN_MS
  let reindexTriggered = false
  if (shownotesIndexWebhookUrl && needsReindex && cooledDown) {
    try {
      await $fetch(shownotesIndexWebhookUrl, {
        method: 'POST',
        body: { reason: 'episodes-sync', total: episodes.length, syncedAt: now },
        timeout: 15_000,
      })
      reindexTriggered = true
      setMeta(db, 'episodes_reindexed_at', now)
      setMeta(db, 'episodes_reindexed_hash', hash)
    } catch {
      // Best-effort: a failed reindex ping must not fail the sync.
    }
  }

  const total = (db.prepare(`SELECT COUNT(*) AS c FROM episodes`).get() as { c: number }).c
  return { synced: episodes.length, total, changed, reindexTriggered, lastSync: now }
})
