import { DIFF_FILES_MAX } from '#layers/coding/shared/api'
import type { CodingDiffFile } from '#layers/coding/shared/api'

/**
 * The note above Changes when files past `DIFF_FILES_MAX` are listed without their patch: Open PR
 * commits them too, so the person is told before pressing it. Null when every patch is read.
 */
export function unseenFilesNote(fileCount: number): string | null {
  if (fileCount <= DIFF_FILES_MAX) return null
  const unseen = fileCount - DIFF_FILES_MAX
  return `${unseen} file${unseen === 1 ? '' : 's'} past the first ${DIFF_FILES_MAX} ${unseen === 1 ? 'is' : 'are'} listed without ${unseen === 1 ? 'its' : 'their'} changes, and Open PR commits ${unseen === 1 ? 'it' : 'them'} too. A missing .gitignore entry (such as node_modules/) often explains this.`
}

/** One line of a file's patch as shown in Changes (M6 S6). */
export interface PatchLine {
  kind: 'hunk' | 'add' | 'del' | 'context' | 'meta'
  text: string
}

/** A unified patch's lines from its first hunk on: git's file header (diff, index, ---, +++) is left out. */
export function patchLines(patch: string): PatchLine[] {
  const lines: PatchLine[] = []
  let inHunk = false
  for (const text of patch.split('\n')) {
    if (text.startsWith('@@')) {
      inHunk = true
      lines.push({ kind: 'hunk', text })
    } else if (!inHunk || text === '') {
      continue
    } else if (text.startsWith('+')) {
      lines.push({ kind: 'add', text })
    } else if (text.startsWith('-')) {
      lines.push({ kind: 'del', text })
    } else if (text.startsWith('\\')) {
      lines.push({ kind: 'meta', text })
    } else {
      lines.push({ kind: 'context', text })
    }
  }
  return lines
}

/** Full class names, so Tailwind sees them. */
export const FILE_STATUS_DISPLAY: Record<CodingDiffFile['status'], { label: string, icon: string, iconClass: string }> = {
  added: { label: 'Added', icon: 'i-lucide-file-plus', iconClass: 'text-success' },
  modified: { label: 'Modified', icon: 'i-lucide-file-pen', iconClass: 'text-warning' },
  deleted: { label: 'Deleted', icon: 'i-lucide-file-minus', iconClass: 'text-error' },
  renamed: { label: 'Renamed', icon: 'i-lucide-file-symlink', iconClass: 'text-info' }
}

/**
 * Whether "Start coding" shows on an issue (M6 S6, D3): owners and admins, on an issue whose
 * project has a repository; and whether it asks first because the issue isn't Ready.
 */
export function codingStart(input: {
  role: 'owner' | 'admin' | 'member' | undefined
  projectId: string | null
  verdict: string | null
  projects: readonly { id: string, repoUrl: string | null }[]
}): { visible: boolean, confirm: boolean } {
  const manager = input.role === 'owner' || input.role === 'admin'
  const repo = input.projectId !== null && !!input.projects.find(p => p.id === input.projectId)?.repoUrl
  return { visible: manager && repo, confirm: input.verdict !== 'ready' }
}
