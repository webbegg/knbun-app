import type { H3Event } from 'h3'
import type { Mailer } from '#layers/core/server/mail/mailer'
import { createResendMailer } from '#layers/core/server/mail/resend'

/**
 * Resend when NUXT_MAIL_RESEND_API_KEY is set. Without it, dev prints each email to the
 * server log, and production refuses to send rather than log secrets.
 */
export function useMailer(): Mailer {
  const { mail } = useRuntimeConfig()
  if (mail.resendApiKey) {
    return createResendMailer({ apiKey: mail.resendApiKey, from: mail.from })
  }
  if (import.meta.dev) {
    return {
      async send({ to, subject, text }) {
        console.info(`[knbun] email to ${to} (dev: not sent, set NUXT_MAIL_RESEND_API_KEY to send)\nSubject: ${subject}\n\n${text}\n`)
      }
    }
  }
  return {
    async send() {
      throw new Error('Email is not configured: set NUXT_MAIL_RESEND_API_KEY and NUXT_MAIL_FROM')
    }
  }
}

/**
 * The origin that links in emails point at. Production must set NUXT_APP_URL: the
 * request's Host header is attacker-controlled, and would let someone aim a victim's
 * link at their own server.
 */
export function useAppUrl(event: H3Event): string {
  const { appUrl } = useRuntimeConfig()
  if (appUrl) {
    return appUrl.replace(/\/+$/, '')
  }
  if (import.meta.dev) {
    return getRequestURL(event).origin
  }
  throw new Error('NUXT_APP_URL is not set')
}
