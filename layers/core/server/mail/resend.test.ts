import { describe, expect, it } from 'vitest'
import { createResendMailer } from './resend'

const message = { to: 'ana@example.com', subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' }

describe('Resend mailer', () => {
  it('posts the message to the Resend API with the key as a bearer token', async () => {
    const calls: { url: string, init: RequestInit }[] = []
    const mailer = createResendMailer({
      apiKey: 're_secret',
      from: 'knbun <hello@knbun.test>',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! })
        return new Response('{"id":"1"}', { status: 200 })
      }
    })

    await mailer.send(message)

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.resend.com/emails')
    expect(calls[0]!.init.method).toBe('POST')
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer re_secret')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      from: 'knbun <hello@knbun.test>', to: ['ana@example.com'], subject: 'Hi', text: 'Hello', html: '<p>Hello</p>'
    })
  })

  it('fails on an error response without revealing the key', async () => {
    const mailer = createResendMailer({
      apiKey: 're_secret',
      from: 'knbun <hello@knbun.test>',
      fetch: async () => new Response('{"message":"The from domain is not verified"}', { status: 403 })
    })

    const error = await mailer.send(message).then(() => undefined, (e: unknown) => e as Error)

    expect(error).toBeInstanceOf(Error)
    expect(error?.message).toContain('403')
    expect(error?.message).toContain('The from domain is not verified')
    expect(error?.message).not.toContain('re_secret')
  })
})
