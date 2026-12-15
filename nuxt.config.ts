/**
 * Nuxt configuration for the Bromance Daddys Chat website.
 *
 * Deployment: Nitro node-server preset, run as a systemd service inside a
 * dedicated Proxmox LXC (see PLAN.md). NOT a static build — the server owns
 * the SQLite conversation store and proxies chat requests to n8n.
 *
 * @see https://nuxt.com/docs/api/configuration/nuxt-config
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = dirname(fileURLToPath(import.meta.url))
// Baked in at build time so /health reports the right version regardless of
// the process's cwd at runtime. See CLAUDE.md for the VERSION bump policy
// (no trailing newline — Argus reads the file content directly as SemVer).
const appVersion = readFileSync(resolve(projectRoot, 'VERSION'), 'utf-8').trim()

export default defineNuxtConfig({
  modules: ['@nuxt/ui'],

  // Node server output so Nitro API routes (SQLite, n8n proxy) can run in the LXC.
  nitro: {
    preset: 'node-server',
  },

  css: ['~/assets/css/main.css'],

  // Fest dunkel (kein Light/Dark-Umschalter im UI) für das warme Podcast-Branding.
  colorMode: {
    preference: 'dark',
    fallback: 'dark',
  },

  runtimeConfig: {
    // Server-only. Override in production via NUXT_N8N_CHAT_WEBHOOK_URL / NUXT_DB_PATH.
    n8nChatWebhookUrl:
      'https://n8n.mesch.tech/webhook/YOUR-WEBHOOK-ID/chat',
    dbPath: './data/chat.db',
    // Acast RSS feed scraped by POST /api/episodes/sync (title + shownotes).
    acastFeedUrl: 'https://feeds.acast.com/public/shows/686e4bafe52066772f7f1cb4',
    // n8n shownotes-index webhook, pinged after a sync that changed the feed.
    // Empty = reindex is never triggered (sync still updates SQLite).
    shownotesIndexWebhookUrl: '',
    // POST /api/system/update (Release-Argus o.ä.). Empty = route answers 503.
    updateWebhookSecret: '',
    updateLogFile: '/var/log/bromance-chat-update.log',
    public: {
      appVersion,
    },
  },

  app: {
    head: {
      title: 'Bromance Daddys Chat',
      htmlAttrs: { lang: 'de' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'theme-color', content: '#0F5964' },
      ],
      link: [
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
        { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32x32.png' },
        { rel: 'icon', type: 'image/png', sizes: '16x16', href: '/favicon-16x16.png' },
        { rel: 'apple-touch-icon', sizes: '180x180', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/manifest.webmanifest' },
      ],
    },
  },

  devtools: { enabled: true },

  compatibilityDate: '2026-12-13',
})
