import type { AnyExtension } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import StarterKit from '@tiptap/starter-kit'

/**
 * The note editor's extensions, one list for the browser editor and the server codec, so a
 * note written in the browser parses and serializes the same on the server.
 *
 * UEditor always adds its own StarterKit, so the editor passes `noteStarterKitOptions`
 * through its `starterKit` prop and only `noteExtraExtensions()` through `extensions`
 * (with `:image="false"` and `:mention="false"`). The codec builds its schema from the same
 * options plus the extras (`noteExtensions()`).
 */
export const noteStarterKitOptions = {
  link: { openOnClick: false, autolink: true, defaultProtocol: 'https' }
} satisfies NonNullable<Parameters<typeof StarterKit.configure>[0]>

/** What StarterKit does not have: checklists (a Milanote note can hold one). */
export const noteExtraExtensions = (): AnyExtension[] => [
  TaskList,
  TaskItem.configure({ nested: true })
]

/** StarterKit with the note options, then the extras: the codec's extension list. */
export const noteExtensions = (): AnyExtension[] => [
  StarterKit.configure(noteStarterKitOptions),
  ...noteExtraExtensions()
]
