import { getHTMLFromFragment, getSchema } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { noteExtensions } from '#layers/boards/shared/note-extensions'

/** Built once: `generateHTML` rebuilds the schema on every call (~1ms per note). */
let schema: ReturnType<typeof getSchema> | null = null

/** Static HTML for a note (no editor instance while idle). */
export const renderDoc = (doc: unknown): string => {
  try {
    schema ??= getSchema(noteExtensions())
    return getHTMLFromFragment(schema.nodeFromJSON(doc as JSONContent).content, schema)
  } catch {
    return ''
  }
}

/** True when the doc has no text and no non-paragraph content. */
export const isEmptyDoc = (doc: unknown): boolean => {
  const d = doc as JSONContent | null
  if (!d?.content?.length) return true
  return d.content.every(n => n.type === 'paragraph' && !n.content?.length)
}
