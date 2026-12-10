import type { Issue } from '#layers/issues/shared/types'
import type { IssuePropertyKind } from '../utils/properties'
import type { IssueContext } from './useIssueContext'

/**
 * Issue commands for the palette and keyboard (C, S, P, A, I). They act on
 * whatever `targets` returns: the selection or focused row in a list, or the open issue.
 * Takes the context explicitly because the caller is usually the component that provides it.
 */
export function useIssueActions({ update }: IssueContext, targets: () => Issue[]) {
  const { user } = useUserSession()

  const picker = reactive({ open: false, kind: 'state' as IssuePropertyKind, targets: [] as Issue[] })
  const creator = reactive({ open: false, stateId: undefined as string | undefined, parent: undefined as Issue | undefined })

  function openPicker(kind: IssuePropertyKind) {
    const issues = targets()
    if (issues.length === 0) {
      return
    }
    Object.assign(picker, { kind, targets: issues, open: true })
  }

  /** Opens the create modal, optionally in a status column or as a sub-issue of `parent`. */
  function openCreate(stateId?: string, parent?: Issue) {
    Object.assign(creator, { stateId, parent, open: true })
  }

  function assignToMe() {
    const me = user.value?.id
    if (me) {
      update(targets().filter(issue => issue.assigneeId !== me), { assigneeId: me })
    }
  }

  registerCommands('issues:actions', () => {
    const none = targets().length === 0
    return {
      id: 'issue',
      label: 'Issues',
      order: 5,
      items: [
        { id: 'issue-create', label: 'Create new issue', icon: 'i-lucide-square-pen', shortcut: 'c', onSelect: () => openCreate() },
        ...(['state', 'priority', 'assignee'] as const).map(kind => ({
          id: `issue-${kind}`,
          label: `${PROPERTY_META[kind].label}…`,
          icon: { state: 'i-lucide-circle-dot', priority: 'i-lucide-signal-high', assignee: 'i-lucide-user-round' }[kind],
          shortcut: PROPERTY_META[kind].shortcut,
          disabled: none,
          onSelect: () => openPicker(kind)
        })),
        { id: 'issue-assign-me', label: 'Assign to me', icon: 'i-lucide-user-round-check', shortcut: 'i', disabled: none, onSelect: assignToMe }
      ]
    }
  })

  return { picker, creator, openPicker, openCreate }
}
