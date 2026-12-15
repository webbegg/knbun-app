import type { CodingDiffFile } from '#layers/coding/shared/api'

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
