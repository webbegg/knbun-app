import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { ScryptOptions } from 'node:crypto'
import { promisify } from 'node:util'
import { Context, Effect, Layer } from 'effect'

/**
 * Password hashes in the PHC string format of @adonisjs/hash's scrypt driver, which
 * nuxt-auth-utils used: `$scrypt$n=16384,r=8,p=1$<salt>$<hash>`, salt and hash in
 * unpadded standard base64. Same defaults, so existing accounts keep logging in.
 */
const COST = 16384
const BLOCK_SIZE = 8
const PARALLELIZATION = 1
const SALT_BYTES = 16
const KEY_BYTES = 64
const MAX_MEMORY = 32 * 1024 * 1024
const MAX_UINT32 = 2 ** 32 - 1

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: ScryptOptions) => Promise<Buffer>

const toBase64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '')
const fromBase64 = (text: string) => /^[A-Za-z0-9+/]+$/.test(text) ? Buffer.from(text, 'base64') : undefined

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const hash = await scryptAsync(plain, salt, KEY_BYTES, { N: COST, r: BLOCK_SIZE, p: PARALLELIZATION, maxmem: MAX_MEMORY })
  return `$scrypt$n=${COST},r=${BLOCK_SIZE},p=${PARALLELIZATION}$${toBase64(salt)}$${toBase64(hash)}`
}

/** Whether `plain` matches `hash`. Malformed or foreign hashes never match. */
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  const parsed = parse(hash)
  if (!parsed) {
    return false
  }
  try {
    const candidate = await scryptAsync(plain, parsed.salt, parsed.hash.byteLength, { N: parsed.n, r: parsed.r, p: parsed.p, maxmem: MAX_MEMORY })
    return timingSafeEqual(candidate, parsed.hash)
  } catch {
    return false
  }
}

function parse(phc: string) {
  const [empty, id, params, salt, hash, ...rest] = phc.split('$')
  if (empty !== '' || id !== 'scrypt' || !params || !salt || !hash || rest.length > 0) {
    return undefined
  }
  const values = new Map(params.split(',').map(pair => pair.split('=') as [string, string]))
  const [n, r, p] = ['n', 'r', 'p'].map(key => Number(values.get(key)))
  const saltBytes = fromBase64(salt)
  const hashBytes = fromBase64(hash)
  const inRange = (value: number | undefined, max: number): value is number => Number.isInteger(value) && value! >= 1 && value! <= max
  if (!inRange(n, MAX_UINT32) || !inRange(r, MAX_UINT32) || !inRange(p, Math.floor(MAX_UINT32 * 32 / (128 * r)))) {
    return undefined
  }
  if (!saltBytes || saltBytes.byteLength < 8 || saltBytes.byteLength > 1024 || !hashBytes || hashBytes.byteLength < 64 || hashBytes.byteLength > 128) {
    return undefined
  }
  return { n, r, p, salt: saltBytes, hash: hashBytes }
}

/** Hashes and checks passwords; the Effect face of `hashPassword` / `verifyPassword`. */
export class PasswordHasher extends Context.Service<PasswordHasher, {
  readonly hash: (plain: string) => Effect.Effect<string>
  readonly verify: (hash: string, plain: string) => Effect.Effect<boolean>
}>()('knbun/auth/PasswordHasher') {
  static readonly layer = Layer.succeed(PasswordHasher, PasswordHasher.of({
    hash: plain => Effect.promise(() => hashPassword(plain)),
    verify: (hash, plain) => Effect.promise(() => verifyPassword(hash, plain))
  }))
}
