import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from './hasher'

// Made by nuxt-auth-utils 0.6.3's hashPassword (@adonisjs/hash@9.1.1 Scrypt, default options)
// before that package was removed, so accounts created with it keep logging in.
const LEGACY = {
  plain: 'correct horse battery staple',
  hash: '$scrypt$n=16384,r=8,p=1$H9S5VHpEzGBQnYb6eC/43g$s8HvmQpG4Y23dtyn/b9A0VN2EgGJPhhxRg/+N6fty2N5vi3+JVyyyeSPPZRKV0MWeVp3kD9BgSoK4+NqdCcREw'
}
const LEGACY_UNICODE = {
  plain: 'pässwörd ✓',
  hash: '$scrypt$n=16384,r=8,p=1$ibjA08yF5yk0ai7/FXPJMw$Yq3oEh3BAxwylj5fDtxtGJf2YPrF9y8qOl7ZmPbrwAz5Z5aH1v5ZMK+aylJaPy3/DdOJIgCZXM4BbTkVLkyY/g'
}

describe('password hashing', () => {
  it('verifies hashes made by nuxt-auth-utils', async () => {
    expect(await verifyPassword(LEGACY.hash, LEGACY.plain)).toBe(true)
    expect(await verifyPassword(LEGACY_UNICODE.hash, LEGACY_UNICODE.plain)).toBe(true)
    expect(await verifyPassword(LEGACY.hash, 'wrong')).toBe(false)
  })

  it('writes the same PHC format, with a fresh salt each time', async () => {
    const first = await hashPassword('s3cret-pass')
    const second = await hashPassword('s3cret-pass')
    expect(first).toMatch(/^\$scrypt\$n=16384,r=8,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{86}$/)
    expect(first).not.toBe(second)
    expect(await verifyPassword(first, 's3cret-pass')).toBe(true)
    expect(await verifyPassword(first, 's3cret-pasS')).toBe(false)
  })

  it('treats anything malformed as a mismatch', async () => {
    for (const hash of ['', 'plain', '$bcrypt$x$y$z', '$scrypt$n=16384,r=8$c2FsdA$aGFzaA', '$scrypt$n=16384,r=8,p=1$c2FsdA$aGFzaA']) {
      expect(await verifyPassword(hash, 'anything')).toBe(false)
    }
  })
})
