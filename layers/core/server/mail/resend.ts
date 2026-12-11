import type { Mailer } from './mailer'

export interface ResendOptions {
  apiKey: string
  /** A sender on a domain verified with Resend, e.g. `knbun <hello@example.com>`. */
  from: string
  fetch?: typeof globalThis.fetch
}

/** Sends through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email). */
export function createResendMailer({ apiKey, from, fetch = globalThis.fetch }: ResendOptions): Mailer {
  return {
    async send({ to, subject, text, html }) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'authorization': `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text, html }),
        signal: AbortSignal.timeout(10_000)
      })
      if (!response.ok) {
        // Resend explains the problem in the body (an unverified domain, a bad key...).
        const detail = (await response.text().catch(() => '')).slice(0, 300)
        throw new Error(`Resend refused the email (${response.status}): ${detail}`)
      }
    }
  }
}
