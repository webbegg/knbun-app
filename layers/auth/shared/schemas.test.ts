import { describe, expect, it } from 'vitest'
import { loginSchema, signupSchema } from './schemas'

describe('signupSchema', () => {
  it('normalizes the email', () => {
    const parsed = signupSchema.parse({ email: '  Ana@Example.COM ', name: 'Ana', password: 'correct horse' })
    expect(parsed.email).toBe('ana@example.com')
  })

  it('rejects emails longer than 254 characters', () => {
    expect(signupSchema.safeParse({ email: 'a'.repeat(250) + '@x.io', name: 'A', password: 'password1' }).success).toBe(false)
  })

  it('requires passwords of at least 8 characters', () => {
    expect(signupSchema.safeParse({ email: 'a@b.co', name: 'A', password: 'short' }).success).toBe(false)
  })
})

describe('loginSchema', () => {
  it('normalizes the email', () => {
    expect(loginSchema.parse({ email: 'A@B.CO', password: 'x' }).email).toBe('a@b.co')
  })
})
