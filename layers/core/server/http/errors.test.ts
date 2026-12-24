import { afterAll, describe, expect, it, vi } from 'vitest'
import { Effect, Layer, Schema } from 'effect'
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from 'effect/http-api'
import { Conflict, Forbidden, Invalid, MailUnavailable, NotFound, RateLimited, Unauthorized, UnsupportedMediaType } from '#layers/core/shared/errors'
import { finishApi } from '#layers/core/shared/http'
import { makeApiHandler } from './handler'
import { respondErrors } from './errors'
import { handleForTest } from './testing'
import { DatabaseUnavailable } from '../db/service'

const failures = {
  not_found: () => new NotFound({ message: 'No such issue' }),
  conflict: () => new Conflict({ message: 'Already exists' }),
  forbidden: () => new Forbidden({ message: 'Not yours' }),
  unauthorized: () => new Unauthorized({ message: 'Unauthorized' }),
  invalid: () => new Invalid({ message: 'Bad value' }),
  unsupported_media_type: () => new UnsupportedMediaType({ message: 'Expected JSON' }),
  rate_limited: () => RateLimited.fromMs('Slow down', 1500),
  conflict_reason: () => new Conflict({ message: 'Set it up first', reason: 'agent_not_configured' }),
  conflict_ids: () => new Conflict({ message: 'Changed meanwhile', reason: 'revision_conflict', ids: ['a', 'b'] }),
  conflict_ids_only: () => new Conflict({ message: 'Changed meanwhile', ids: ['a'] }),
  rate_limited_reason: () => new RateLimited({ message: 'Busy', retryAfterSeconds: 30, reason: 'agent_busy' }),
  mail: () => new MailUnavailable()
}

class Probe extends HttpApiGroup.make('probe').add(
  HttpApiEndpoint.get('fail', '/api/probe/fail/:code', { params: { code: Schema.String }, success: Schema.String }),
  HttpApiEndpoint.post('echo', '/api/probe/echo', { payload: Schema.Struct({ name: Schema.NonEmptyString, size: Schema.Number }), success: Schema.Struct({ name: Schema.String }) }),
  HttpApiEndpoint.post('secret', '/api/probe/secret', { payload: Schema.Struct({ password: Schema.String.check(Schema.isMaxLength(4)), pin: Schema.Number }), success: Schema.String }),
  HttpApiEndpoint.get('defect', '/api/probe/defect', { success: Schema.String }),
  HttpApiEndpoint.get('database', '/api/probe/database', { success: Schema.String }),
  HttpApiEndpoint.get('databaseSoon', '/api/probe/database-soon', { success: Schema.String }),
  HttpApiEndpoint.get('escaped', '/api/probe/escaped', { success: Schema.String }),
  HttpApiEndpoint.get('lookalike', '/api/probe/lookalike', { success: Schema.String })
) {}

const ProbeApi = finishApi(HttpApi.make('probe').add(Probe))

const ProbeHandlers = HttpApiBuilder.group(ProbeApi, 'probe', handlers => handlers
  .handle('fail', ({ params }) => respondErrors(Effect.fail((failures[params.code as keyof typeof failures] ?? failures.not_found)())))
  .handle('echo', ({ payload }) => Effect.succeed({ name: payload.name }))
  .handle('secret', () => Effect.succeed('ok'))
  .handle('defect', () => Effect.die(new Error('secret internal detail')))
  .handle('database', () => Effect.die(new DatabaseUnavailable(2.2, new Error('secret: libsql://token@host'))))
  .handle('databaseSoon', () => Effect.die(new DatabaseUnavailable(0.1)))
  // A handler that forgot respondErrors and let a domain failure through as a defect.
  .handle('escaped', () => Effect.die(new NotFound({ message: 'No such team' })))
  .handle('lookalike', () => Effect.die(Object.assign(new Error('internal'), { _tag: 'NotFound' }))))

const handle = makeApiHandler(HttpApiBuilder.layer(ProbeApi).pipe(Layer.provide(ProbeHandlers)))
afterAll(() => handle.dispose())

const call = (path: string, init?: RequestInit) => handleForTest(handle, new Request(`http://localhost${path}`, init))

describe('API error responses', () => {
  it.each([
    ['not_found', 404, 'No such issue'],
    ['conflict', 409, 'Already exists'],
    ['forbidden', 403, 'Not yours'],
    ['unauthorized', 401, 'Unauthorized'],
    ['invalid', 400, 'Bad value'],
    ['unsupported_media_type', 415, 'Expected JSON'],
    ['rate_limited', 429, 'Slow down']
  ])('maps %s to %i with the h3 body', async (code, status, message) => {
    const response = await call(`/api/probe/fail/${code}`)
    expect(response.status).toBe(status)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual({
      error: true,
      url: `http://localhost/api/probe/fail/${code}`,
      statusCode: status,
      statusMessage: message,
      message,
      data: { code }
    })
  })

  it('adds data.reason to a 409 or 429 that has one', async () => {
    const conflict = await call('/api/probe/fail/conflict_reason')
    expect(conflict.status).toBe(409)
    expect((await conflict.json()).data).toEqual({ code: 'conflict', reason: 'agent_not_configured' })
    const limited = await call('/api/probe/fail/rate_limited_reason')
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('30')
    expect((await limited.json()).data).toEqual({ code: 'rate_limited', reason: 'agent_busy' })
  })

  it('adds data.ids to a 409 that names what conflicted', async () => {
    const withReason = await call('/api/probe/fail/conflict_ids')
    expect(withReason.status).toBe(409)
    expect((await withReason.json()).data).toEqual({ code: 'conflict', reason: 'revision_conflict', ids: ['a', 'b'] })
    expect((await (await call('/api/probe/fail/conflict_ids_only')).json()).data).toEqual({ code: 'conflict', ids: ['a'] })
    // A conflict without ids keeps today's body.
    expect((await (await call('/api/probe/fail/conflict')).json()).data).toEqual({ code: 'conflict' })
  })

  it('sends retry-after in whole seconds with a 429', async () => {
    const response = await call('/api/probe/fail/rate_limited')
    expect(response.headers.get('retry-after')).toBe('2')
  })

  it('answers a mail failure with 503 and no code', async () => {
    const response = await call('/api/probe/fail/mail')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({
      error: true,
      url: 'http://localhost/api/probe/fail/mail',
      statusCode: 503,
      statusMessage: 'We couldn\'t send the email. Try again in a minute.',
      message: 'We couldn\'t send the email. Try again in a minute.'
    })
  })

  it('answers a decode failure with 400 invalid and the issues', async () => {
    const response = await call('/api/probe/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '', size: 'big' }) })
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body).toMatchObject({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid' } })
    expect(body.data.issues).toEqual(expect.arrayContaining([
      { path: ['name'], message: expect.any(String) },
      { path: ['size'], message: expect.any(String) }
    ]))
  })

  // A 400 body ends up in proxy and error-tracker logs: it must never echo what was sent (a password).
  it('names a decode failure without repeating the value sent', async () => {
    const response = await call('/api/probe/secret', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'hunter2-too-long', pin: 'hunter2-pin' }) })
    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).not.toContain('hunter2')
    expect(JSON.parse(text).data.issues).toEqual(expect.arrayContaining([
      { path: ['password'], message: 'Expected a value with a length of at most 4' },
      { path: ['pin'], message: expect.any(String) }
    ]))
  })

  it('answers a defect with a 500 that leaks nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call('/api/probe/defect')
    expect(response.status).toBe(500)
    const text = await response.text()
    expect(text).not.toContain('secret')
    expect(JSON.parse(text)).toEqual({ error: true, url: 'http://localhost/api/probe/defect', statusCode: 500, statusMessage: 'Server Error', message: 'Server Error' })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })

  it('answers an unavailable database with 503 and retry-after, leaking nothing', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call('/api/probe/database')
    expect(response.status).toBe(503)
    expect(response.headers.get('retry-after')).toBe('3')
    const text = await response.text()
    expect(text).not.toContain('secret')
    expect(JSON.parse(text)).toEqual({
      error: true,
      url: 'http://localhost/api/probe/database',
      statusCode: 503,
      statusMessage: 'Service Unavailable',
      message: 'Service Unavailable'
    })
    log.mockRestore()
  })

  it('never sends a retry-after under one second', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call('/api/probe/database-soon')
    expect(response.headers.get('retry-after')).toBe('1')
    log.mockRestore()
  })

  it('answers malformed JSON with 400 invalid', async () => {
    const response = await call('/api/probe/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ statusCode: 400, statusMessage: 'Invalid request', data: { code: 'invalid' } })
  })

  it('still answers a domain failure that escaped respondErrors with its own status, and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const response = await call('/api/probe/escaped')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ statusMessage: 'No such team', data: { code: 'not_found' } })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('NotFound'))
    warn.mockRestore()
  })

  it('does not take a lookalike error for a domain failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await call('/api/probe/lookalike')
    expect(response.status).toBe(500)
    log.mockRestore()
  })

  it('answers an unknown path with 404', async () => {
    const response = await call('/api/probe/nowhere')
    expect(response.status).toBe(404)
    expect(await response.json()).toMatchObject({ statusCode: 404 })
  })

  it('still serves successes', async () => {
    const response = await call('/api/probe/echo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Ada', size: 1 }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ name: 'Ada' })
  })
})
