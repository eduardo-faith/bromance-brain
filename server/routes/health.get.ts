/**
 * Für Monitoring und Release-Argus' deployed_version (`json: version`).
 * Analog zum transcriber-/health-Endpoint.
 */
export default defineEventHandler(() => {
  const { public: pub, n8nChatWebhookUrl, updateWebhookSecret } = useRuntimeConfig()
  return {
    status: 'ok',
    version: pub.appVersion,
    n8nConfigured: Boolean(n8nChatWebhookUrl) && !n8nChatWebhookUrl.includes('YOUR-WEBHOOK-ID'),
    updateWebhookConfigured: Boolean(updateWebhookSecret),
  }
})
