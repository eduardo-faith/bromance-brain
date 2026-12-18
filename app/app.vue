<script setup lang="ts">
import logoUrl from '~/assets/logo.png'

interface Source {
  episodeNumber: number
  episodeTitle: string
  startTime: string
  endTime: string
}
interface RelatedEpisode {
  episodeNumber: number
  episodeTitle: string
  reason: string
}
interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: Source[]
  relatedEpisodes: RelatedEpisode[]
  createdAt: string
}
interface Session {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}
type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'source-url'; sourceId: string; url: string; title: string }
  | { type: 'related'; relatedId: string; episodeNumber: number; episodeTitle: string; reason: string }
interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  parts: ChatPart[]
}

const toast = useToast()

const sessions = ref<Session[]>([])
const activeId = ref<string | null>(null)
const messages = ref<Message[]>([])
const input = ref('')
const sending = ref(false)

const status = computed<'submitted' | 'ready'>(() => (sending.value ? 'submitted' : 'ready'))

const chatMessages = computed<ChatMessage[]>(() =>
  messages.value.map((m) => ({
    id: m.id,
    role: m.role,
    parts: [
      { type: 'text', text: m.content },
      ...m.sources.map((s, i) => ({
        type: 'source-url' as const,
        sourceId: `${m.id}-${i}`,
        url: '#',
        // Shownote-Quellen haben keinen Zeitstempel → keine leeren Klammern.
        title: s.startTime
          ? `Folge ${s.episodeNumber} – ${s.episodeTitle} (${s.startTime})`
          : `Folge ${s.episodeNumber} – ${s.episodeTitle}`,
      })),
      ...(m.relatedEpisodes ?? []).map((r, i) => ({
        type: 'related' as const,
        relatedId: `${m.id}-rel-${i}`,
        episodeNumber: r.episodeNumber,
        episodeTitle: r.episodeTitle,
        reason: r.reason,
      })),
    ],
  })),
)

function isFirstSource(message: ChatMessage, part: ChatPart) {
  return message.parts.find((p) => p.type === 'source-url') === part
}

function isFirstRelated(message: ChatMessage, part: ChatPart) {
  return message.parts.find((p) => p.type === 'related') === part
}
function relatedParts(message: ChatMessage) {
  return message.parts.filter((p) => p.type === 'related') as Extract<ChatPart, { type: 'related' }>[]
}

async function loadSessions() {
  sessions.value = await $fetch<Session[]>('/api/sessions')
}

async function openSession(id: string) {
  activeId.value = id
  messages.value = await $fetch<Message[]>(`/api/sessions/${id}/messages`)
}

async function newChat() {
  const s = await $fetch<Session>('/api/sessions', { method: 'POST' })
  sessions.value.unshift(s)
  activeId.value = s.id
  messages.value = []
}

const deleteModalOpen = ref(false)
const sessionPendingDelete = ref<Session | null>(null)

function askDelete(session: Session) {
  sessionPendingDelete.value = session
  deleteModalOpen.value = true
}

async function confirmDelete() {
  const session = sessionPendingDelete.value
  if (!session) return
  await $fetch(`/api/sessions/${session.id}`, { method: 'DELETE' })
  sessions.value = sessions.value.filter((s) => s.id !== session.id)
  if (activeId.value === session.id) {
    activeId.value = null
    messages.value = []
  }
  deleteModalOpen.value = false
  sessionPendingDelete.value = null
}

// --- "Diese Folgen könnten auch interessant sein": Modal mit vollen Shownotes,
// bei Klick aus der App-DB nachgeladen (nicht in jeder Nachricht mitgeschleppt).
interface EpisodeDetail {
  episodeNumber: number
  title: string
  shownotes: string
  publishedAt: string | null
  duration: string | null
  audioUrl: string | null
}
const relatedModalOpen = ref(false)
const relatedLoading = ref(false)
const relatedDetail = ref<EpisodeDetail | null>(null)

async function openRelated(episodeNumber: number) {
  relatedModalOpen.value = true
  relatedDetail.value = null
  relatedLoading.value = true
  try {
    relatedDetail.value = await $fetch<EpisodeDetail>(`/api/episodes/${episodeNumber}`)
  } catch {
    toast.add({
      title: 'Folge nicht gefunden',
      description: 'Die Shownotes konnten nicht geladen werden.',
      color: 'error',
      icon: 'i-lucide-alert-triangle',
    })
    relatedModalOpen.value = false
  } finally {
    relatedLoading.value = false
  }
}

async function onSubmit() {
  const text = input.value.trim()
  if (!text || sending.value) return

  if (!activeId.value) {
    const s = await $fetch<Session>('/api/sessions', { method: 'POST' })
    sessions.value.unshift(s)
    activeId.value = s.id
  }
  const sessionId = activeId.value!

  input.value = ''
  sending.value = true
  messages.value.push({
    id: 'tmp-' + Date.now(),
    role: 'user',
    content: text,
    sources: [],
    relatedEpisodes: [],
    createdAt: new Date().toISOString(),
  })

  try {
    const res = await $fetch<{ userMessage: Message; assistantMessage: Message; title: string }>(
      `/api/sessions/${sessionId}/messages`,
      { method: 'POST', body: { chatInput: text } },
    )
    messages.value = messages.value.filter((m) => !m.id.startsWith('tmp-'))
    messages.value.push(res.userMessage, res.assistantMessage)
    const s = sessions.value.find((x) => x.id === sessionId)
    if (s) s.title = res.title
  } catch {
    messages.value = messages.value.filter((m) => !m.id.startsWith('tmp-'))
    toast.add({
      title: 'Chat-Backend nicht erreichbar',
      description: 'Bitte später erneut versuchen.',
      color: 'error',
      icon: 'i-lucide-wifi-off',
    })
  } finally {
    sending.value = false
  }
}

function formatDate(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) return 'heute'
  const diff = Math.floor((today.getTime() - d.getTime()) / 86_400_000)
  if (diff <= 1) return 'gestern'
  return `vor ${diff} Tagen`
}

// --- Folgen/Shownotes synchronisieren (scrapt den Acast-Feed, speichert in
// SQLite und stößt ggf. die n8n-Neuindizierung an) ---
const syncing = ref(false)
const episodeCount = ref<number | null>(null)
const lastSync = ref<string | null>(null)

async function loadEpisodeStatus() {
  const s = await $fetch<{ total: number; lastSync: string | null }>('/api/episodes/status')
  episodeCount.value = s.total
  lastSync.value = s.lastSync
}

async function syncEpisodes() {
  if (syncing.value) return
  syncing.value = true
  try {
    const res = await $fetch<{
      synced: number
      total: number
      changed: boolean
      reindexTriggered: boolean
      lastSync: string
    }>('/api/episodes/sync', { method: 'POST' })
    episodeCount.value = res.total
    lastSync.value = res.lastSync
    toast.add({
      title: res.changed ? `${res.total} Folgen aktualisiert` : `Bereits aktuell (${res.total} Folgen)`,
      description: res.reindexTriggered ? 'Neuindizierung angestoßen.' : undefined,
      color: 'success',
      icon: 'i-lucide-check',
    })
  } catch {
    toast.add({
      title: 'Synchronisieren fehlgeschlagen',
      description: 'Acast-Feed nicht erreichbar.',
      color: 'error',
      icon: 'i-lucide-wifi-off',
    })
  } finally {
    syncing.value = false
  }
}

onMounted(() => {
  loadSessions()
  loadEpisodeStatus()
})
</script>

<template>
  <UApp>
    <UDashboardGroup>
      <UDashboardSidebar resizable :min-size="18" :default-size="22" :max-size="32">
        <template #header>
          <img src="~/assets/logo.png" alt="" class="h-6 w-6 shrink-0" width="24" height="24" />
          <span class="font-semibold">Bromance Brain</span>
        </template>

        <UButton label="Neue Unterhaltung" icon="i-lucide-plus" block @click="newChat" />

        <div class="flex flex-col gap-0.5 flex-1 overflow-y-auto">
          <div v-for="s in sessions" :key="s.id" class="flex items-center gap-1">
            <UButton
              :label="s.title"
              :color="s.id === activeId ? 'primary' : 'neutral'"
              :variant="s.id === activeId ? 'soft' : 'ghost'"
              block
              class="flex-1 min-w-0 justify-start"
              @click="openSession(s.id)"
            >
              <template #trailing>
                <span class="text-xs text-muted ms-auto shrink-0">{{ formatDate(s.updatedAt) }}</span>
              </template>
            </UButton>
            <UButton
              icon="i-lucide-trash-2"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Unterhaltung löschen"
              @click="askDelete(s)"
            />
          </div>
          <p v-if="!sessions.length" class="text-muted text-sm px-2.5">Noch keine Unterhaltungen.</p>
        </div>

        <template #footer>
          <div class="flex flex-col gap-1.5 w-full">
            <UButton
              label="Folgen synchronisieren"
              icon="i-lucide-refresh-cw"
              color="neutral"
              variant="ghost"
              size="xs"
              block
              :loading="syncing"
              @click="syncEpisodes"
            />
            <span class="text-xs text-muted text-center">
              <template v-if="episodeCount !== null">
                {{ episodeCount }} Folgen ·
                {{ lastSync ? `zuletzt ${formatDate(lastSync)}` : 'noch nicht synchronisiert' }}
              </template>
              <template v-else>Fragen zu den indexierten Folgen</template>
            </span>
          </div>
        </template>
      </UDashboardSidebar>

      <UDashboardPanel>
        <template #header>
          <UDashboardNavbar title="Chat" icon="i-lucide-mic" />
        </template>

        <template #body>
          <UChatMessages
            v-if="chatMessages.length"
            :messages="chatMessages"
            :status="status"
            :assistant="{ side: 'left', variant: 'soft', avatar: { icon: 'i-lucide-mic' } }"
          >
            <template #part="{ part, message }">
              <div
                v-if="part.type === 'source-url' && isFirstSource(message, part)"
                class="flex flex-wrap gap-1.5 mt-2"
              >
                <UBadge
                  v-for="src in message.parts.filter((p) => p.type === 'source-url')"
                  :key="src.sourceId"
                  :label="src.title"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </div>
              <div
                v-else-if="part.type === 'related' && isFirstRelated(message, part)"
                class="mt-3 border-t border-default pt-2"
              >
                <p class="text-xs font-semibold text-muted mb-1.5">
                  Diese Folgen könnten auch interessant sein
                </p>
                <div class="flex flex-col gap-1">
                  <button
                    v-for="rel in relatedParts(message)"
                    :key="rel.relatedId"
                    type="button"
                    class="block w-full text-left rounded-md px-2 py-1.5 hover:bg-elevated transition-colors cursor-pointer"
                    @click="openRelated(rel.episodeNumber)"
                  >
                    <span class="text-sm font-medium text-highlighted">
                      Folge {{ rel.episodeNumber }} – {{ rel.episodeTitle }}
                    </span>
                    <span v-if="rel.reason" class="block text-xs text-muted mt-0.5">{{ rel.reason }}</span>
                  </button>
                </div>
              </div>
            </template>

            <template #footer>
              <UChatPrompt
                v-model="input"
                :status="status"
                placeholder="z. B. Welche Tipps geben sie zum Thema Spielplatz?"
                @submit="onSubmit"
              >
                <UChatPromptSubmit :status="status" />
              </UChatPrompt>
            </template>
          </UChatMessages>

          <UEmpty
            v-else
            :avatar="{ src: logoUrl, alt: '', size: '2xl' }"
            title="Frag mich etwas zu den Folgen"
            description="z. B. „Welche Tipps geben sie zum Thema Spielplatz?“"
            :ui="{ footer: 'max-w-full w-full' }"
          >
            <template #footer>
              <UChatPrompt v-model="input" :status="status" class="w-full" @submit="onSubmit">
                <UChatPromptSubmit :status="status" />
              </UChatPrompt>
            </template>
          </UEmpty>
        </template>
      </UDashboardPanel>

      <UModal
        v-model:open="deleteModalOpen"
        title="Unterhaltung löschen?"
        :description="sessionPendingDelete?.title"
      >
        <template #footer="{ close }">
          <UButton label="Abbrechen" color="neutral" variant="outline" @click="close" />
          <UButton label="Löschen" color="error" @click="confirmDelete" />
        </template>
      </UModal>

      <UModal
        v-model:open="relatedModalOpen"
        :title="relatedDetail ? `Folge ${relatedDetail.episodeNumber} – ${relatedDetail.title}` : 'Shownotes'"
      >
        <template #body>
          <div v-if="relatedLoading" class="text-muted text-sm">Lade Shownotes…</div>
          <div v-else-if="relatedDetail" class="space-y-3">
            <p v-if="relatedDetail.duration" class="text-xs text-muted">
              Dauer: {{ relatedDetail.duration }}
            </p>
            <p class="text-sm whitespace-pre-wrap leading-relaxed">{{ relatedDetail.shownotes }}</p>
          </div>
        </template>
      </UModal>
    </UDashboardGroup>
  </UApp>
</template>
