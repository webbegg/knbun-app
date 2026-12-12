import { Context, Effect, Layer } from 'effect'
import { MailUnavailable } from '#layers/core/shared/errors'
import type { MailMessage, Mailer } from './mailer'

/** Sends email; fails with `MailUnavailable` when the provider would not take it. */
export class Mail extends Context.Service<Mail, {
  readonly send: (message: MailMessage) => Effect.Effect<void, MailUnavailable>
}>()('knbun/core/Mail') {
  /** Over a `Mailer` port, e.g. `useMailer()` (the provider's cause is logged, not exposed). */
  static layerFrom(mailer: Mailer) {
    return Layer.succeed(Mail, Mail.of({
      send: message => Effect.tryPromise({
        try: () => mailer.send(message),
        catch: (cause) => {
          console.error('[knbun] could not send an email', cause)
          return new MailUnavailable()
        }
      })
    }))
  }
}
