import type { CreateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { IssuePropertyKind } from '../utils/properties'
import type { IssueContext } from './useIssueContext'

/** Properties a new issue starts with, e.g. those of the group it was created from. */
export type IssueCreateDefaults = Pick<CreateIssueInput, 'stateId' | 'priority' | 'assigneeId' | 'labelIds' | 'projectId'>

/**
 * Issue commands for the palette and keyboard (C, S, P, A, ⇧P, L, I, ⌘⌫). They act on
 * whatever `targets` returns: the selection or focused row in a list, or the open issue.
 * Takes the context explicitly because the caller is usually the component that provides it.
 * An archived team gets none of them.
 */
export function useIssueActions({ update, remove, readOnly }: IssueContext, targets: () => Issue[]) {
  const { user } = useUserSession()

  const picker = reactive({ open: false, kind: 'state' as IssuePropertyKind, targets: [] as Issue[] })
  const labeler = reactive({ open: false, targets: [] as Issue[] })
  const creator = reactive({ open: false, initial: {} as IssueCreateDefaults, parent: undefined as Issue | undefined })

  function openPicker(kind: IssuePropertyKind) {
    const issues = targets()
    if (issues.length === 0 || readOnly.value) {
      return
    }
    Object.assign(picker, { kind, targets: issues, open: true })
  }

  function openLabels() {
    const issues = targets()
    if (issues.length > 0 && !readOnly.value) {
      Object.assign(labeler, { targets: issues, open: true })
    }
  }

  /** Opens the create modal, optionally prefilled (a group's status, priority…) or as a sub-issue of `parent`. */
  function openCreate(initial: IssueCreateDefaults = {}, parent?: Issue) {
    if (readOnly.value) {
      return
    }
    Object.assign(creator, { initial, parent, open: true })
  }

  function assignToMe() {
    const me = user.value?.id
    if (me) {
      update(targets().filter(issue => issue.assigneeId !== me), { assigneeId: me })
    }
  }

  registerCommands('issues:actions', () => {
    const none = targets().length === 0
    const disabledReason = 'Focus or select an issue first'
    return {
      id: 'issue',
      label: 'Issues',
      order: 5,
      items: readOnly.value
        ? []
        : [
            { id: 'issue-create', label: 'Create new issue', icon: 'i-lucide-square-pen', shortcut: 'c', onSelect: () => openCreate() },
            ...(['state', 'priority', 'assignee', 'project'] as const).map(kind => ({
              id: `issue-${kind}`,
              label: `${PROPERTY_META[kind].label}…`,
              icon: { state: 'i-lucide-circle-dot', priority: 'i-lucide-signal-high', assignee: 'i-lucide-user-round', project: 'i-lucide-box' }[kind],
              shortcut: PROPERTY_META[kind].shortcut,
              disabled: none,
              disabledReason,
              onSelect: () => openPicker(kind)
            })),
            { id: 'issue-labels', label: `${LABEL_META.label}…`, icon: 'i-lucide-tag', shortcut: LABEL_META.shortcut, disabled: none, disabledReason, onSelect: openLabels },
            { id: 'issue-assign-me', label: 'Assign to me', icon: 'i-lucide-user-round-check', shortcut: 'i', disabled: none, disabledReason, onSelect: assignToMe },
            { id: 'issue-delete', label: 'Delete issue', icon: 'i-lucide-trash-2', shortcut: 'meta_backspace', disabled: none, disabledReason, onSelect: () => remove(targets()) }
          ]
    }
  })

  return { picker, labeler, creator, openPicker, openLabels, openCreate }
}
