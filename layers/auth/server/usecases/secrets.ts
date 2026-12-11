/**
 * Long random secrets (API tokens, invite links). Only their hash is stored, and
 * because they carry 256 bits of entropy a fast hash is enough: no salt or KDF.
 */

/** `prefix` + 32 random bytes in base64url (43 characters). */
export function generateSecret(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return prefix + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Matches exactly what `generateSecret(prefix)` produces. */
export function secretPattern(prefix: string): RegExp {
  const literal = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^${literal}[\\w-]{43}$`)
}

export async function hashSecret(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}
