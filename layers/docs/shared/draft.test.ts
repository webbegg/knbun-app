import { describe, expect, it } from 'vitest'
import { savedDraft, syncDraft } from './draft'

const server = (body: string, version: number) => ({ body, version })

describe('syncDraft', () => {
  it('follows the server while the local text is unchanged', () => {
    const clean = { text: 'one', base: server('one', 1) }

    expect(syncDraft(clean, server('two', 2))).toEqual({ text: 'two', base: server('two', 2) })
  })

  it('keeps edited text on its old version when someone else saves, so the next save is refused', () => {
    const edited = { text: 'mine', base: server('one', 1) }

    expect(syncDraft(edited, server('theirs', 2))).toEqual(edited)
  })

  it('adopts the server version when the server text already equals the local text', () => {
    const edited = { text: 'same', base: server('one', 1) }

    expect(syncDraft(edited, server('same', 2))).toEqual({ text: 'same', base: server('same', 2) })
  })
})

describe('savedDraft', () => {
  it('bases the draft on what was sent and the version that came back, keeping text typed meanwhile', () => {
    expect(savedDraft({ text: 'sent and more', base: server('old', 1) }, 'sent', 2)).toEqual({ text: 'sent and more', base: server('sent', 2) })
  })
})
