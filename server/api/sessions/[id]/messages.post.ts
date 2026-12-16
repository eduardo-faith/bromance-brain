import { randomUUID } from 'node:crypto'

interface Body {
  chatInput?: string
}

/**
 * Send a question in a conversation:
 *  1. read the recent history, build a standalone searchQuery from it for
 *     short/follow-up inputs, and store the user message,
 *  2. forward chatInput + history + searchQuery to the n8n chat webhook
 *     (sessionId = our conversation id),
 *  3. parse the answer + deterministic sources footer,
 *  4. store the assistant message, and return both.
 * On the first message, derive the conversation title from the question.
 */
export default defineEventHandler(async (event) => {
  const sessionId = getRouterParam(event, 'id')
  if (!sessionId) throw createError({ statusCode: 400, statusMessage: 'Missing session id' })

  const body = await readBody<Body>(event)
  const chatInput = body?.chatInput?.trim()
  if (!chatInput) throw createError({ statusCode: 400, statusMessage: 'Missing chatInput' })

  const db = useDb()
  const session = db.prepare(`SELECT id, title FROM sessions WHERE id = ?`).get(sessionId) as
    | { id: string; title: string }
    | undefined
  if (!session) throw createError({ statusCode: 404, statusMessage: 'Session not found' })

  // Conversation history (excluding the message being sent, stored below) —
  // sent to n8n so follow-ups ("sonst noch Tipps für Reisen?") can be resolved
  // against the ongoing topic instead of being embedded in isolation.
  const historyRows = (
    db
      .prepare(
        `SELECT role, content, sources FROM messages
         WHERE session_id = ? ORDER BY created_at DESC LIMIT 8`,
      )
      .all(sessionId) as Array<{ role: string; content: string; sources: string | null }>
  ).reverse()
  const history = historyRows.map((m) => ({ role: m.role, content: m.content.slice(0, 800) }))

  // Standalone search query for the embedding step: for short inputs and
  // follow-ups, prefix the topic of the last user turn plus the episode titles
  // cited in the last answer, so single words ("Reisen") and "sonst noch …"
  // actually retrieve the right follow-up chunks.
  const lastUserContent = [...historyRows].reverse().find((m) => m.role === 'user')?.content
  const lastAssistantRow = [...historyRows].reverse().find((m) => m.role === 'assistant')
  let sourceTitles: string[] = []
  if (lastAssistantRow?.sources) {
    try {
      const parsed = JSON.parse(lastAssistantRow.sources) as Array<{ episodeTitle?: string }>
      sourceTitles = [...new Set(parsed.map((s) => s.episodeTitle).filter(Boolean) as string[])]
    } catch {
      sourceTitles = []
    }
  }
  const wordCount = chatInput.split(/\s+/).filter(Boolean).length
  const isShort = wordCount <= 3
  const isFollowUp =
    /^\s*(und|sonst|noch|mehr|auch|dazu|dort|da)\b/i.test(chatInput) ||
    /\b(sonst noch|noch mehr|mehr dazu|und was|was noch)\b/i.test(chatInput)
  let searchQuery = chatInput
  if ((isShort || isFollowUp) && history.length) {
    searchQuery = [lastUserContent?.slice(0, 80), ...sourceTitles, chatInput]
      .filter(Boolean)
      .join(' ')
      .slice(0, 300)
  }

  const now = new Date().toISOString()

  // 1. Store user message.
  const userMsg = {
    id: randomUUID(),
    role: 'user' as const,
    content: chatInput,
    sources: [] as ChatSource[],
    relatedEpisodes: [] as RelatedEpisode[],
    createdAt: now,
  }
  db.prepare(
    `INSERT INTO messages (id, session_id, role, content, sources, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`,
  ).run(userMsg.id, sessionId, 'user', chatInput, now)

  // Title from first question.
  const isFirst =
    (db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE session_id = ?`).get(sessionId) as {
      c: number
    }).c === 1
  const title = isFirst ? chatInput.slice(0, 60) : session.title
  db.prepare(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`).run(
    title,
    now,
    sessionId,
  )

  // 2. Forward to n8n.
  const { n8nChatWebhookUrl } = useRuntimeConfig()
  let output = ''
  try {
    const res = await $fetch<{ output?: string; text?: string }>(n8nChatWebhookUrl, {
      method: 'POST',
      // LLM answers regularly take 15-30s, occasionally ~100s on the free
      // models — without an explicit timeout the fetch aborts into a 502.
      timeout: 180_000,
      body: { sessionId, action: 'sendMessage', chatInput, history, searchQuery },
    })
    output = res.output ?? res.text ?? ''
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Chat-Backend nicht erreichbar' })
  }

  // 3. Parse answer + sources + related-episode recommendations.
  const { text, sources, relatedEpisodes } = parseAnswer(output)

  // 4. Store assistant message.
  const answeredAt = new Date().toISOString()
  const assistantMsg = {
    id: randomUUID(),
    role: 'assistant' as const,
    content: text,
    sources,
    relatedEpisodes,
    createdAt: answeredAt,
  }
  db.prepare(
    `INSERT INTO messages (id, session_id, role, content, sources, related_episodes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    assistantMsg.id,
    sessionId,
    'assistant',
    text,
    JSON.stringify(sources),
    JSON.stringify(relatedEpisodes),
    answeredAt,
  )
  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(answeredAt, sessionId)

  return { userMessage: userMsg, assistantMessage: assistantMsg, title }
})
