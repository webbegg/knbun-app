import { describe, expect, it } from 'vitest'
import { makeContentCodec } from './codec'

const codec = makeContentCodec()
const roundTrip = (md: string) => codec.toMarkdown(codec.fromMarkdown(md))

describe('content codec', () => {
  it('serializes JSON to markdown and plain text', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Some ' },
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' text' }
          ]
        }
      ]
    }
    expect(codec.toMarkdown(doc)).toBe('# Title\n\nSome **bold** text')
    expect(codec.toText(doc)).toBe('Title\nSome bold text')
  })

  it.each([
    ['headings', '# One\n\n## Two'],
    ['bullet list', '- a\n- b'],
    ['ordered list', '1. a\n2. b'],
    ['task list', '- [ ] todo\n- [x] done'],
    ['quote', '> quoted'],
    ['code block', '```js\nconst x = 1\n```'],
    ['inline code', 'use `x` here'],
    ['link', 'see [docs](https://example.com)'],
    ['bold, italic, strike', '**b** *i* ~~s~~']
  ])('markdown -> JSON -> markdown is stable for %s', (_name, md) => {
    const once = roundTrip(md)
    expect(roundTrip(once)).toBe(once)
    expect(once).toBe(md)
  })

  it('parses markdown into a TipTap doc', () => {
    const doc = codec.fromMarkdown('# Hi') as { type: string, content: Array<{ type: string }> }
    expect(doc.type).toBe('doc')
    expect(doc.content[0]!.type).toBe('heading')
  })

  it('treats garbage and empty input as an empty doc', () => {
    expect(codec.toMarkdown(null)).toBe('')
    expect(codec.toText({ nope: 1 })).toBe('')
    expect((codec.fromMarkdown('') as { type: string }).type).toBe('doc')
  })
})
