/**
 * Nuxt configuration for the Bromance Daddys Chat website.
 *
 * Deployment: Nitro node-server preset, run as a systemd service inside a
 * dedicated Proxmox LXC (see PLAN.md). NOT a static build — the server owns
 * the SQLite conversation store and proxies chat requests to n8n.
 *
 * @see https://nuxt.com/docs/api/configuration/nuxt-config
 */
export default defineNuxtConfig({
  modules: ['@nuxt/ui'],

  // Node server output so Nitro API routes + better-sqlite3 can run in the LXC.
  nitro: {
    preset: 'node-server',
  },

  css: ['~/assets/css/main.css'],

  runtimeConfig: {
    // Server-only. Override in production via NUXT_N8N_CHAT_WEBHOOK_URL / NUXT_DB_PATH.
    n8nChatWebhookUrl:
      'https://n8n.mesch.tech/webhook/YOUR-WEBHOOK-ID/chat',
    dbPath: './data/chat.db',
    // POST /api/system/update (Release-Argus o.ä.). Empty = route answers 503.
    updateWebhookSecret: '',
    updateLogFile: '/var/log/bromance-chat-update.log',
  },

  app: {
    head: {
      title: 'Bromance Daddys Chat',
      htmlAttrs: { lang: 'de' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
    },
  },

  devtools: { enabled: true },

  compatibilityDate: '2026-12-13',
})
