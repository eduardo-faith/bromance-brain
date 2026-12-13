import { randomUUID } from 'node:crypto'

interface Body {
  chatInput?: string
}

/**
 * Send a question in a conversation:
 *  1. store the user message,
 *  2. forward it to the n8n chat webhook (sessionId = our conversation id),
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

  const now = new Date().toISOString()

  // 1. Store user message.
  const userMsg = {
    id: randomUUID(),
    role: 'user' as const,
    content: chatInput,
    sources: [] as ChatSource[],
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
      body: { sessionId, action: 'sendMessage', chatInput },
    })
    output = res.output ?? res.text ?? ''
  } catch {
    throw createError({ statusCode: 502, statusMessage: 'Chat-Backend nicht erreichbar' })
  }

  // 3. Parse answer + sources.
  const { text, sources } = parseAnswer(output)

  // 4. Store assistant message.
  const answeredAt = new Date().toISOString()
  const assistantMsg = {
    id: randomUUID(),
    role: 'assistant' as const,
    content: text,
    sources,
    createdAt: answeredAt,
  }
  db.prepare(
    `INSERT INTO messages (id, session_id, role, content, sources, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(assistantMsg.id, sessionId, 'assistant', text, JSON.stringify(sources), answeredAt)
  db.prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(answeredAt, sessionId)

  return { userMessage: userMsg, assistantMessage: assistantMsg, title }
})
