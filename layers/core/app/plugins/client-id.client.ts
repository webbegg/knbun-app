import { CLIENT_ID_HEADER } from '#layers/core/shared/realtime'

/** Every same-origin API request says which tab sent it (see tabClientId). */
export default defineNuxtPlugin(() => {
  globalThis.$fetch = $fetch.create({
    onRequest({ request, options }) {
      if (typeof request === 'string' && request.startsWith('/api/')) {
        const headers = new Headers(options.headers)
        headers.set(CLIENT_ID_HEADER, tabClientId)
        options.headers = headers
      }
    }
  }) as typeof globalThis.$fetch
})
