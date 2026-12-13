import { describe, expect, it } from 'vitest'
import { Schema } from 'effect'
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

  // The accepted set of zod's `z.email()` that the old routes used, recorded from zod 4 when
  // it was removed (T10).
  it.each([
    ['a@b.co', true], ['ana+tag@example.com', true], ['o\'brien@example.ie', true], ['first.last@mail.sub.example.org', true],
    ['x_y-z@ex-ample.co.uk', true], ['a@b.c', false], ['user@123.example', true], ['a@b.verylongtld', true], ['a"b@c.co', false],
    ['a@b..co', false], ['a.@b.co', false], ['a@b_c.co', false], ['a@[127.0.0.1]', false], ['a b@c.co', false], ['ü@example.com', false],
    ['a@exämple.com', false], ['a@b.co.', false], ['a@.b.co', false], ['a@b-.co', true], ['a!#$%&*=?^`{|}~@b.co', false]
  ] as const)('accepts %s as zod did: %s', (email, accepted) => {
    expect(decodes(LoginPayload, { email, password: 'x' })).toBe(accepted)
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
