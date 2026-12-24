import { generateText } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { noteExtensions } from './note-extensions'

/** TipTap JSON to markdown and plain text, and markdown back, over the shared note extensions. */
export interface ContentCodecShape {
  readonly toMarkdown: (doc: unknown) => string
  readonly toText: (doc: unknown) => string
  readonly fromMarkdown: (markdown: string) => unknown
}

const EMPTY: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] }

const asDoc = (doc: unknown): JSONContent =>
  doc && typeof doc === 'object' && (doc as JSONContent).type === 'doc' ? (doc as JSONContent) : EMPTY

export const makeContentCodec = (): ContentCodecShape => {
  const extensions = noteExtensions()
  const markdown = new MarkdownManager({ extensions })
  return {
    toMarkdown: doc => markdown.serialize(asDoc(doc)).trim(),
    toText: doc => generateText(asDoc(doc), extensions, { blockSeparator: '\n' }).trim(),
    fromMarkdown: (md) => {
      const parsed = markdown.parse(md)
      return parsed.content && parsed.content.length > 0 ? parsed : EMPTY
    }
  }
}
