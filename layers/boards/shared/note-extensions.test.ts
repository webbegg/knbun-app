import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { noteExtensions, noteExtraExtensions, noteStarterKitOptions } from './note-extensions'

const typesOf = (schema: ReturnType<typeof getSchema>) => ({
  nodes: Object.keys(schema.nodes),
  marks: Object.keys(schema.marks)
})

describe('note editor extensions and the codec schema', () => {
  it('every node and mark type the editor produces is in the codec schema', () => {
    // What UEditor assembles with `:image="false"` and `:mention="false"`: its own StarterKit
    // built from the shared options (it turns `code` and `horizontalRule` off and adds extended
    // copies with the same type names; StarterKit's own stand in for them here), then the extras.
    const editor = getSchema([
      StarterKit.configure({ ...noteStarterKitOptions, dropcursor: { color: 'red', width: 2 } }),
      ...noteExtraExtensions()
    ])
    const codec = typesOf(getSchema(noteExtensions()))
    const produced = typesOf(editor)

    expect(produced.nodes.length).toBeGreaterThan(5)
    for (const node of produced.nodes) {
      expect(codec.nodes, `node ${node}`).toContain(node)
    }
    for (const mark of produced.marks) {
      expect(codec.marks, `mark ${mark}`).toContain(mark)
    }
  })

  it('has the types a note needs, and none for the left-out media and tables', () => {
    const { nodes, marks } = typesOf(getSchema(noteExtensions()))

    expect(nodes).toEqual(expect.arrayContaining(['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'taskItem', 'blockquote', 'codeBlock', 'horizontalRule']))
    expect(marks).toEqual(expect.arrayContaining(['bold', 'italic', 'strike', 'code', 'link', 'underline']))
    for (const left of ['image', 'table', 'tableRow', 'tableCell', 'mention']) {
      expect(nodes).not.toContain(left)
    }
    expect(marks).not.toContain('highlight')
  })
})
