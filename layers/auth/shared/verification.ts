import { z } from 'zod'

/** Prefix of the secret in a verification link, so it can't be mistaken for other secrets. */
export const VERIFY_PREFIX = 'knbun_ver_'
/** Verification links last a day. */
export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000
/** At most one verification email a minute per account. */
export const RESEND_COOLDOWN_MS = 60 * 1000

export const verifyEmailSchema = z.object({
  token: z.string().max(200)
})
