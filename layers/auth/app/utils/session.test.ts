import { describe, expect, it } from 'vitest'
import { loadSession } from './session'
import type { SessionState } from './session'

const ada = { id: 'u1', email: 'ada@example.com', name: 'Ada', emailVerified: true }

describe('loadSession', () => {
  it('stores the signed-in user', async () => {
    const state: { value: SessionState } = { value: null }
    await loadSession(async () => ({ user: ada }), state)
    expect(state.value).toEqual({ user: ada })
  })

  it('stores an empty session when signed out', async () => {
    const state: { value: SessionState } = { value: { user: ada } }
    await loadSession(async () => ({}), state)
    expect(state.value).toEqual({})
  })

  it('counts a failed request as signed out', async () => {
    const state: { value: SessionState } = { value: null }
    await loadSession(async () => {
      throw new Error('offline')
    }, state)
    expect(state.value).toEqual({})
  })
})
