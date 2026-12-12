import { describe, expect, it } from 'vitest'
import { generateSecret, hashSecret, secretPattern } from './secrets'

describe('secrets', () => {
  it('generates prefixed 43-character base64url secrets that match their pattern', () => {
    const secret = generateSecret('knbun_inv_')

    expect(secret).toMatch(/^knbun_inv_[\w-]{43}$/)
    expect(secretPattern('knbun_inv_').test(secret)).toBe(true)
    expect(secretPattern('knbun_').test(secret)).toBe(false)
  })

  it('treats the prefix literally, even with regex characters', () => {
    expect(secretPattern('a.b').test('aXb' + 'a'.repeat(43))).toBe(false)
    expect(secretPattern('a.b').test('a.b' + 'a'.repeat(43))).toBe(true)
  })

  it('hashes to stable hex SHA-256', async () => {
    expect(await hashSecret('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
