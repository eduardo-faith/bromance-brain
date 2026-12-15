import { createHmac, timingSafeEqual } from 'node:crypto'
import { openSync } from 'node:fs'
import { spawn } from 'node:child_process'

/**
 * Von einem externen Release-Monitor (z.B. Release-Argus) aufgerufen, wenn eine
 * neue Version erkannt wird. Signatur im GitHub-Webhook-Stil (HMAC-SHA256 über
 * den rohen Body mit UPDATE_WEBHOOK_SECRET), damit der öffentlich erreichbare
 * Chat nicht durch diesen Nebenkanal von jedem ausgelöst werden kann.
 */
export default defineEventHandler(async (event) => {
  const { updateWebhookSecret, updateLogFile } = useRuntimeConfig()
  if (!updateWebhookSecret) {
    throw createError({ statusCode: 503, statusMessage: 'UPDATE_WEBHOOK_SECRET ist nicht konfiguriert.' })
  }

  const rawBody = (await readRawBody(event, false)) ?? Buffer.alloc(0)
  const signature = getHeader(event, 'x-hub-signature-256') ?? ''
  const expected =
    'sha256=' + createHmac('sha256', updateWebhookSecret).update(rawBody).digest('hex')

  const sigBuf = Buffer.from(signature)
  const expBuf = Buffer.from(expected)
  const valid = sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf)
  if (!valid) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Ungültige oder fehlende Signatur (X-Hub-Signature-256).',
    })
  }

  const logFd = openSync(updateLogFile, 'a')
  const child = spawn('sudo', ['-n', '/usr/local/bin/update'], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
  })
  child.unref()

  setResponseStatus(event, 202)
  return { triggered: true }
})
