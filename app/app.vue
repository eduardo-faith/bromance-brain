<script setup lang="ts">
interface Source {
  episodeNumber: number
  episodeTitle: string
  startTime: string
  endTime: string
}
interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: Source[]
  createdAt: string
}
interface Session {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

const sessions = ref<Session[]>([])
const activeId = ref<string | null>(null)
const messages = ref<Message[]>([])
const input = ref('')
const sending = ref(false)
const sidebarOpen = ref(false)

async function loadSessions() {
  sessions.value = await $fetch<Session[]>('/api/sessions')
}

async function openSession(id: string) {
  activeId.value = id
  sidebarOpen.value = false
  messages.value = await $fetch<Message[]>(`/api/sessions/${id}/messages`)
}

async function newChat() {
  const s = await $fetch<Session>('/api/sessions', { method: 'POST' })
  sessions.value.unshift(s)
  activeId.value = s.id
  messages.value = []
  sidebarOpen.value = false
}

async function deleteSession(id: string, ev: Event) {
  ev.stopPropagation()
  if (!confirm('Diese Unterhaltung wirklich löschen?')) return
  await $fetch(`/api/sessions/${id}`, { method: 'DELETE' })
  sessions.value = sessions.value.filter((s) => s.id !== id)
  if (activeId.value === id) {
    activeId.value = null
    messages.value = []
  }
}

async function send() {
  const text = input.value.trim()
  if (!text || sending.value) return

  // Ensure there is a conversation to send into.
  if (!activeId.value) {
    const s = await $fetch<Session>('/api/sessions', { method: 'POST' })
    sessions.value.unshift(s)
    activeId.value = s.id
  }
  const sessionId = activeId.value!

  input.value = ''
  sending.value = true
  // Optimistic user bubble.
  messages.value.push({
    id: 'tmp-' + Date.now(),
    role: 'user',
    content: text,
    sources: [],
    createdAt: new Date().toISOString(),
  })
  await nextTick(scrollToBottom)

  try {
    const res = await $fetch<{
      userMessage: Message
      assistantMessage: Message
      title: string
    }>(`/api/sessions/${sessionId}/messages`, {
      method: 'POST',
      body: { chatInput: text },
    })
    // Replace optimistic message + append answer.
    messages.value = messages.value.filter((m) => !m.id.startsWith('tmp-'))
    messages.value.push(res.userMessage, res.assistantMessage)
    const s = sessions.value.find((x) => x.id === sessionId)
    if (s) s.title = res.title
  } catch {
    messages.value.push({
      id: 'err-' + Date.now(),
      role: 'assistant',
      content: '⚠️ Das Chat-Backend ist gerade nicht erreichbar. Bitte später erneut versuchen.',
      sources: [],
      createdAt: new Date().toISOString(),
    })
  } finally {
    sending.value = false
    await nextTick(scrollToBottom)
  }
}

const messagesEl = ref<HTMLElement | null>(null)
function scrollToBottom() {
  const el = messagesEl.value
  if (el) el.scrollTop = el.scrollHeight
}

function formatDate(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  if (sameDay) return 'heute'
  const diff = Math.floor((today.getTime() - d.getTime()) / 86_400_000)
  if (diff <= 1) return 'gestern'
  return `vor ${diff} Tagen`
}

onMounted(loadSessions)
</script>

<template>
  <div class="app">
    <aside class="sidebar" :class="{ open: sidebarOpen }">
      <div class="brand">🎙️ Bromance Daddys <span>Chat</span></div>
      <button class="new-chat" @click="newChat">+ Neue Unterhaltung</button>
      <div class="conv-list">
        <div
          v-for="s in sessions"
          :key="s.id"
          class="conv-item"
          :class="{ active: s.id === activeId }"
          @click="openSession(s.id)"
        >
          <span class="conv-main">
            <span class="conv-title">{{ s.title }}</span>
            <span class="conv-date">{{ formatDate(s.updatedAt) }}</span>
          </span>
          <button class="conv-del" title="Löschen" @click="deleteSession(s.id, $event)">✕</button>
        </div>
        <p v-if="!sessions.length" class="empty-hint">Noch keine Unterhaltungen.</p>
      </div>
      <div class="sidebar-footer">Fragen zu den indexierten Folgen</div>
    </aside>

    <main class="chat">
      <header class="chat-header">
        <div>
          <h1>Bromance Daddys Chat</h1>
          <p>Frag mich etwas zu den Folgen</p>
        </div>
        <button class="icon-btn" @click="sidebarOpen = !sidebarOpen">☰</button>
      </header>

      <div ref="messagesEl" class="messages">
        <div v-if="!messages.length" class="placeholder">
          Stell eine Frage zu den Bromance-Daddys-Folgen – z.&nbsp;B.
          „Welche Tipps geben sie zum Thema Spielplatz?“
        </div>

        <div v-for="m in messages" :key="m.id" class="msg" :class="m.role">
          <div v-if="m.role === 'assistant'" class="avatar">🎙️</div>
          <div class="bubble-col">
            <div class="bubble">{{ m.content }}</div>
            <div v-if="m.sources.length" class="sources">
              <span class="source-label">Quellen:</span>
              <button v-for="(src, i) in m.sources" :key="i" class="source-badge">
                Folge {{ src.episodeNumber }} – {{ src.episodeTitle }} ({{ src.startTime }})
              </button>
            </div>
          </div>
        </div>

        <div v-if="sending" class="msg assistant">
          <div class="avatar">🎙️</div>
          <div class="bubble-col">
            <div class="bubble typing"><span /><span /><span /></div>
          </div>
        </div>
      </div>

      <form class="composer" @submit.prevent="send">
        <input
          v-model="input"
          type="text"
          placeholder="z.B. Welche Tipps geben sie zum Thema Spielplatz?"
          autocomplete="off"
        />
        <button type="submit" :disabled="sending">Senden</button>
      </form>
    </main>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  height: 100vh;
  max-width: 1100px;
  margin: 0 auto;
}
.sidebar {
  width: 260px;
  flex-shrink: 0;
  background: var(--bd-elevated);
  border-right: 1px solid var(--bd-border);
  display: flex;
  flex-direction: column;
  padding: 16px 12px;
  transition: margin-left 0.2s ease;
}
.brand {
  font-weight: 700;
  font-size: 15px;
  padding: 4px 8px 16px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.brand span {
  color: var(--bd-muted);
  font-weight: 500;
}
.new-chat {
  background: var(--bd-primary);
  color: var(--bd-primary-fg);
  border: none;
  border-radius: 10px;
  padding: 10px 12px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  margin-bottom: 14px;
}
.new-chat:hover {
  filter: brightness(1.05);
}
.conv-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.empty-hint {
  color: var(--bd-muted);
  font-size: 12px;
  padding: 8px;
}
.conv-item {
  cursor: pointer;
  padding: 9px 10px;
  border-radius: 8px;
  font-size: 13px;
  color: var(--bd-muted);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.conv-item:hover,
.conv-item.active {
  background: var(--bd-elevated-2);
  color: var(--bd-text);
}
.conv-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.conv-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conv-date {
  font-size: 11px;
  color: var(--bd-muted);
}
.conv-del {
  opacity: 0;
  border: none;
  background: transparent;
  color: var(--bd-muted);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 4px;
  border-radius: 6px;
  flex-shrink: 0;
}
.conv-item:hover .conv-del {
  opacity: 1;
}
.conv-del:hover {
  background: rgba(255, 120, 120, 0.15);
  color: #ff8a8a;
}
.sidebar-footer {
  font-size: 11px;
  color: var(--bd-muted);
  padding: 10px 8px 2px;
  border-top: 1px solid var(--bd-border);
  margin-top: 8px;
}
.chat {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  background: var(--bd-surface);
}
.chat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  border-bottom: 1px solid var(--bd-border);
}
.chat-header h1 {
  font-size: 16px;
  margin: 0;
}
.chat-header p {
  font-size: 12px;
  margin: 2px 0 0;
  color: var(--bd-muted);
}
.icon-btn {
  border: none;
  background: transparent;
  cursor: pointer;
  display: none;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  color: var(--bd-muted);
  font-size: 18px;
}
.messages {
  flex: 1;
  overflow-y: auto;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.placeholder {
  color: var(--bd-muted);
  font-size: 14px;
  margin: auto;
  max-width: 420px;
  text-align: center;
  line-height: 1.6;
}
.msg {
  display: flex;
  gap: 10px;
  max-width: 80%;
}
.msg.user {
  align-self: flex-end;
  flex-direction: row-reverse;
}
.msg.assistant {
  align-self: flex-start;
}
.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  background: var(--bd-elevated-2);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  flex-shrink: 0;
}
.bubble-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.bubble {
  padding: 10px 14px;
  border-radius: 14px;
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
}
.msg.user .bubble {
  background: var(--bd-user-bubble);
  border-bottom-right-radius: 4px;
}
.msg.assistant .bubble {
  background: var(--bd-assistant-bubble);
  border: 1px solid var(--bd-border);
  border-bottom-left-radius: 4px;
}
.sources {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-left: 2px;
}
.source-label {
  font-size: 11px;
  color: var(--bd-muted);
}
.source-badge {
  cursor: default;
  font-size: 11px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--bd-border);
  color: var(--bd-primary);
  background: rgba(240, 167, 66, 0.08);
}
.typing {
  display: flex;
  gap: 3px;
  padding: 12px 14px;
}
.typing span {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--bd-muted);
  animation: blink 1.2s infinite ease-in-out;
}
.typing span:nth-child(2) {
  animation-delay: 0.2s;
}
.typing span:nth-child(3) {
  animation-delay: 0.4s;
}
@keyframes blink {
  0%,
  80%,
  100% {
    opacity: 0.25;
  }
  40% {
    opacity: 1;
  }
}
.composer {
  display: flex;
  gap: 8px;
  padding: 14px 16px;
  border-top: 1px solid var(--bd-border);
}
.composer input {
  flex: 1;
  background: var(--bd-elevated);
  border: 1px solid var(--bd-border);
  border-radius: 10px;
  padding: 11px 14px;
  color: var(--bd-text);
  font-size: 14px;
}
.composer input::placeholder {
  color: var(--bd-muted);
}
.composer input:focus {
  outline: 2px solid var(--bd-primary);
  outline-offset: -1px;
}
.composer button {
  background: var(--bd-primary);
  color: var(--bd-primary-fg);
  border: none;
  border-radius: 10px;
  padding: 0 18px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
}
.composer button:disabled {
  opacity: 0.5;
  cursor: default;
}
@media (max-width: 640px) {
  .sidebar {
    position: absolute;
    z-index: 10;
    height: 100vh;
    margin-left: -260px;
  }
  .sidebar.open {
    margin-left: 0;
    box-shadow: 10px 0 30px rgba(0, 0, 0, 0.4);
  }
  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .msg {
    max-width: 92%;
  }
}
</style>
