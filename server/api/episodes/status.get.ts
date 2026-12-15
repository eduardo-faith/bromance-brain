/**
 * Lightweight sync status for the UI: how many episodes are stored and when
 * they were last synced. Avoids shipping all shownotes just to render the
 * "275 Folgen · zuletzt heute" line in the sidebar.
 */
export default defineEventHandler(() => {
  const db = useDb()
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM episodes`).get() as { c: number }).c
  return { total, lastSync: getMeta(db, 'episodes_synced_at') }
})
