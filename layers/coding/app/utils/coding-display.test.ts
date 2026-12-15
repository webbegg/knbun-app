import { describe, expect, it } from 'vitest'
import { DIFF_FILES_MAX } from '#layers/coding/shared/api'
import { FILE_STATUS_DISPLAY, codingStart, patchLines, unseenFilesNote } from './coding-display'

describe('the unseen files note', () => {
  it('says nothing while every patch is shown, and warns that Open PR commits the files listed without one (review follow-up)', () => {
    expect(unseenFilesNote(0)).toBeNull()
    expect(unseenFilesNote(DIFF_FILES_MAX)).toBeNull()
    expect(unseenFilesNote(DIFF_FILES_MAX + 1)).toBe(`1 file past the first ${DIFF_FILES_MAX} is listed without its changes, and Open PR commits it too. A missing .gitignore entry (such as node_modules/) often explains this.`)
    expect(unseenFilesNote(DIFF_FILES_MAX + 40)).toMatch(/^40 files past the first \d+ are listed without their changes, and Open PR commits them too\./)
  })
})

describe('patchLines', () => {
  it('shows hunks, added, removed and context lines, without git\'s file header', () => {
    const patch = [
      'diff --git a/README.md b/README.md',
      'index 1111111..2222222 100644',
      '--- a/README.md',
      '+++ b/README.md',
      '@@ -1,2 +1,3 @@',
      ' # app',
      '-old',
      '+new',
      '+more',
      '\\ No newline at end of file',
      ''
    ].join('\n')
    expect(patchLines(patch)).toEqual([
      { kind: 'hunk', text: '@@ -1,2 +1,3 @@' },
      { kind: 'context', text: ' # app' },
      { kind: 'del', text: '-old' },
      { kind: 'add', text: '+new' },
      { kind: 'add', text: '+more' },
      { kind: 'meta', text: '\\ No newline at end of file' }
    ])
  })

  it('keeps a removed line that looks like a header once inside a hunk, and shows nothing for an empty patch', () => {
    expect(patchLines('@@ -1 +1 @@\n---- a heading\n+++ plus\n')).toEqual([
      { kind: 'hunk', text: '@@ -1 +1 @@' },
      { kind: 'del', text: '---- a heading' },
      { kind: 'add', text: '+++ plus' }
    ])
    expect(patchLines('')).toEqual([])
  })
})

describe('codingStart', () => {
  const projects = [{ id: 'p1', repoUrl: 'https://github.com/acme/app.git' }, { id: 'p2', repoUrl: null }]

  it('offers coding to owners and admins on an issue whose project has a repository', () => {
    expect(codingStart({ role: 'admin', projectId: 'p1', verdict: 'ready', projects })).toEqual({ visible: true, confirm: false })
    expect(codingStart({ role: 'owner', projectId: 'p1', verdict: 'ready', projects }).visible).toBe(true)
    expect(codingStart({ role: 'member', projectId: 'p1', verdict: 'ready', projects }).visible).toBe(false)
    expect(codingStart({ role: 'admin', projectId: 'p2', verdict: 'ready', projects }).visible).toBe(false)
    expect(codingStart({ role: 'admin', projectId: null, verdict: 'ready', projects }).visible).toBe(false)
    expect(codingStart({ role: undefined, projectId: 'p1', verdict: 'ready', projects }).visible).toBe(false)
  })

  it('asks for confirmation unless the issue is Ready', () => {
    expect(codingStart({ role: 'admin', projectId: 'p1', verdict: 'needsInfo', projects }).confirm).toBe(true)
    expect(codingStart({ role: 'admin', projectId: 'p1', verdict: null, projects }).confirm).toBe(true)
  })
})

describe('FILE_STATUS_DISPLAY', () => {
  it('has a label and icon for each status', () => {
    for (const status of ['added', 'modified', 'deleted', 'renamed'] as const) {
      expect(FILE_STATUS_DISPLAY[status].label).toBeTruthy()
      expect(FILE_STATUS_DISPLAY[status].icon).toMatch(/^i-lucide-/)
    }
  })
})
