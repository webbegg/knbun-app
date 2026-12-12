import { Context, Layer } from 'effect'

export interface SessionSettings {
  /** Seals the session cookie: NUXT_SESSION_PASSWORD, 32+ characters. */
  readonly password: string
  /** Send the cookie over HTTPS only; off in dev, where the app runs on http://localhost. */
  readonly secure: boolean
}

export const MIN_PASSWORD_LENGTH = 32

/** Validated session settings. Throws when the password is missing or too short: there is no default. */
export function sessionSettings({ password, secure }: { password: string | undefined, secure: boolean }): SessionSettings {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`NUXT_SESSION_PASSWORD must be set to at least ${MIN_PASSWORD_LENGTH} characters (it seals the session cookie)`)
  }
  return { password, secure }
}

export class SessionConfig extends Context.Service<SessionConfig, SessionSettings>()('knbun/auth/SessionConfig') {
  static layer(settings: { password: string | undefined, secure: boolean }) {
    return Layer.sync(SessionConfig, () => sessionSettings(settings))
  }
}
