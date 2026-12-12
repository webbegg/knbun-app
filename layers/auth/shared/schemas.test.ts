import { describe, expect, it } from 'vitest'
import { Schema } from 'effect'
import { z } from 'zod'
import { ChangeEmailPayload, LoginPayload, SignupPayload, changeEmailFormSchema, loginFormSchema, signupFormSchema } from './schemas'
import { VerifyEmailPayload } from './verification'

const decodes = (schema: Schema.Decoder<unknown>, input: unknown) =>
  Schema.decodeUnknownExit(schema)(input)._tag === 'Success'

describe('SignupPayload', () => {
  it('normalizes the email', () => {
    const parsed = Schema.decodeUnknownSync(SignupPayload)({ email: '  Ana@Example.COM ', name: 'Ana', password: 'correct horse' })
    expect(parsed.email).toBe('ana@example.com')
  })

  it('trims the name and requires one', () => {
    expect(Schema.decodeUnknownSync(SignupPayload)({ email: 'a@b.co', name: '  Ana ', password: 'password1' }).name).toBe('Ana')
    expect(decodes(SignupPayload, { email: 'a@b.co', name: '   ', password: 'password1' })).toBe(false)
    expect(decodes(SignupPayload, { email: 'a@b.co', name: 'a'.repeat(81), password: 'password1' })).toBe(false)
  })

  it('rejects emails longer than 254 characters', () => {
    expect(decodes(SignupPayload, { email: 'a'.repeat(250) + '@x.io', name: 'A', password: 'password1' })).toBe(false)
  })

  it.each(['not-an-email', 'a@b', '.a@b.co', 'a..b@c.co', 'a@-b.co'])('rejects the malformed email %s', (email) => {
    expect(decodes(SignupPayload, { email, name: 'A', password: 'password1' })).toBe(false)
  })

  // Same accepted set as the zod `z.email()` the old routes used (drop this when zod goes, T10).
  it.each([
    'a@b.co', 'ana+tag@example.com', 'o\'brien@example.ie', 'first.last@mail.sub.example.org', 'x_y-z@ex-ample.co.uk',
    'a@b.c', 'user@123.example', 'a@b.verylongtld', 'a"b@c.co', 'a@b..co', 'a.@b.co', 'a@b_c.co', 'a@[127.0.0.1]',
    'a b@c.co', 'ü@example.com', 'a@exämple.com', 'a@b.co.', 'a@.b.co', 'a@b-.co', 'a!#$%&*=?^`{|}~@b.co'
  ])('agrees with z.email() on %s', (email) => {
    expect(decodes(LoginPayload, { email, password: 'x' })).toBe(z.email().safeParse(email).success)
  })

  it('requires passwords of 8 to 128 characters', () => {
    expect(decodes(SignupPayload, { email: 'a@b.co', name: 'A', password: 'short' })).toBe(false)
    expect(decodes(SignupPayload, { email: 'a@b.co', name: 'A', password: 'x'.repeat(129) })).toBe(false)
  })
})

describe('LoginPayload', () => {
  it('normalizes the email', () => {
    expect(Schema.decodeUnknownSync(LoginPayload)({ email: 'A@B.CO', password: 'x' }).email).toBe('a@b.co')
  })

  it('requires a password', () => {
    expect(decodes(LoginPayload, { email: 'a@b.co', password: '' })).toBe(false)
  })
})

describe('ChangeEmailPayload', () => {
  it('normalizes the email and requires the password', () => {
    expect(Schema.decodeUnknownSync(ChangeEmailPayload)({ email: ' New@B.CO', password: 'pw' })).toEqual({ email: 'new@b.co', password: 'pw' })
    expect(decodes(ChangeEmailPayload, { email: 'new@b.co', password: '' })).toBe(false)
  })
})

describe('VerifyEmailPayload', () => {
  it('takes a token of at most 200 characters', () => {
    expect(decodes(VerifyEmailPayload, { token: 'knbun_ver_x' })).toBe(true)
    expect(decodes(VerifyEmailPayload, { token: 'x'.repeat(201) })).toBe(false)
  })
})

describe('form schemas', () => {
  it('report a field message where the form shows it', async () => {
    const result = await changeEmailFormSchema['~standard'].validate({ email: 'new@b.co', password: '' })
    expect(result.issues).toEqual([expect.objectContaining({ path: ['password'], message: 'Enter your password' })])
  })

  // As zod did: UForm shows every field's message at once, not only the first field's.
  it('report every invalid field, not only the first', async () => {
    const result = await signupFormSchema['~standard'].validate({ email: 'nope', name: ' ', password: 'short' })
    expect(result.issues?.map(issue => issue.path?.[0]).sort()).toEqual(['email', 'name', 'password'])
  })

  it('accept what the API accepts', async () => {
    expect((await signupFormSchema['~standard'].validate({ email: 'a@b.co', name: 'Ana', password: 'password1' })).issues).toBeUndefined()
    expect((await loginFormSchema['~standard'].validate({ email: 'a@b.co', password: 'x' })).issues).toBeUndefined()
  })
})
