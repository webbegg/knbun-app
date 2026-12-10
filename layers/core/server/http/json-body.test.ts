import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseJsonBody } from './json-body'

const schema = z.object({ email: z.string() })

describe('parseJsonBody', () => {
  it('parses a JSON body with the schema', () => {
    expect(parseJsonBody('application/json; charset=utf-8', { email: 'a@b.co', extra: 1 }, schema)).toEqual({ email: 'a@b.co' })
  })

  // Browsers can send cross-site form posts without CORS preflight; JSON cannot be.
  it.each([
    'application/x-www-form-urlencoded',
    'multipart/form-data; boundary=x',
    'text/plain',
    undefined
  ])('rejects %s with a domain "unsupported" error', (contentType) => {
    expect(() => parseJsonBody(contentType, { email: 'a@b.co' }, schema)).toThrow(expect.objectContaining({ code: 'unsupported_media_type' }))
  })

  it('lets schema failures surface as ZodError', () => {
    expect(() => parseJsonBody('application/json', { email: 1 }, schema)).toThrow(z.ZodError)
  })
})
