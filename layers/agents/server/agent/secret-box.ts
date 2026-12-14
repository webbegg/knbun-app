import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/** `NUXT_AGENT_SECRET` must be at least this long to encrypt anything (S3). */
export const AGENT_SECRET_MIN = 32

const VERSION = 'v1'
const INFO = 'knbun agent api key v1'

/** Whether `secret` can encrypt API keys. */
export const isUsableSecret = (secret: string | undefined): secret is string =>
  typeof secret === 'string' && secret.length >= AGENT_SECRET_MIN

/** A per-workspace AES-256 key: HKDF-SHA256 of the secret, salted with the workspace id. */
function keyFor(secret: string, workspaceId: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, workspaceId, INFO, 32))
}

/**
 * Encrypts `plaintext` with AES-256-GCM under a fresh 12-byte IV. The workspace id is also
 * the additional data, so a value copied to another workspace's row does not decrypt.
 */
export function seal(secret: string, workspaceId: string, plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret, workspaceId), iv)
  cipher.setAAD(Buffer.from(workspaceId))
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return [VERSION, iv, cipher.getAuthTag(), ciphertext].map(part => typeof part === 'string' ? part : part.toString('base64url')).join('.')
}

/** The plaintext, or undefined when the value is malformed, tampered with or under another secret. */
export function open(secret: string, workspaceId: string, sealed: string): string | undefined {
  const [version, iv, tag, ciphertext, ...rest] = sealed.split('.')
  if (version !== VERSION || !iv || !tag || ciphertext === undefined || rest.length > 0) return undefined
  try {
    // A full 16-byte tag only: GCM would otherwise accept a truncated, guessable one.
    const authTag = Buffer.from(tag, 'base64url')
    if (authTag.length !== 16) return undefined
    const decipher = createDecipheriv('aes-256-gcm', keyFor(secret, workspaceId), Buffer.from(iv, 'base64url'), { authTagLength: 16 })
    decipher.setAAD(Buffer.from(workspaceId))
    decipher.setAuthTag(authTag)
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64url')), decipher.final()]).toString('utf8')
  } catch {
    return undefined
  }
}
