import type { ComputedRef, InjectionKey } from 'vue'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Label, Member, Milestone, Project, TeamWithStates } from '#layers/workspace/shared/types'
import type { IssueOptionKind, PropertyOption } from '../utils/properties'

/** One patch for every issue, or one per issue (null: leave that issue alone). */
export type IssuePatch = UpdateIssueInput | ((issue: Issue) => UpdateIssueInput | null)

/** What every issue component needs: the team's states, members and labels, and one way to update. */
export interface IssueContext {
  slug: ComputedRef<string>
  team: ComputedRef<TeamWithStates>
  /** The team is archived: its issues can be read, not changed (the server refuses too). */
  readOnly: ComputedRef<boolean>
  members: ComputedRef<Member[]>
  memberById: ComputedRef<Map<string, Member>>
  /** The workspace's labels, by name. */
  labels: ComputedRef<Label[]>
  labelById: ComputedRef<Map<string, Label>>
  /** The workspace's projects, by name. */
  projects: ComputedRef<Project[]>
  projectById: ComputedRef<Map<string, Project>>
  /** Every project's milestones, each project's in order. */
  milestones: ComputedRef<Milestone[]>
  milestoneById: ComputedRef<Map<string, Milestone>>
  /** The options a property can take for this team, e.g. for a picker or filter. */
  optionsFor: (kind: IssueOptionKind) => PropertyOption[]
  /**
   * Optimistic update. Property changes (status, priority, assignee, labels, project) can be undone
   * from a toast or ⌘/Ctrl Z; `title` overrides the toast's wording.
   */
  update: (issues: readonly Issue[], patch: IssuePatch, options?: { title?: string }) => void
  /** Moves issues to the trash, with Undo (restore) on the toast and ⌘/Ctrl Z. */
  remove: (issues: readonly Issue[]) => void
  restore: (issue: Issue) => Promise<unknown>
}

const KEY: InjectionKey<IssueContext> = Symbol('issue-context')

const UNDO_MS = 6_000

// The most recent undoable change. Module scope: one per tab (client-only app).
const lastUndo = shallowRef<{ run: () => void } | null>(null)

/** Provides the context for a team view. `team` must be resolved before this runs. */
export function provideIssueContext(team: ComputedRef<TeamWithStates>) {
  const { slug, data: shell } = useCurrentWorkspace()
  const members = computed(() => shell.value?.members ?? [])
  const memberById = computed(() => new Map(members.value.map(m => [m.id, m])))
  const labels = computed(() => shell.value?.labels ?? [])
  const labelById = computed(() => new Map(labels.value.map(l => [l.id, l])))
  const projects = computed(() => shell.value?.projects ?? [])
  const projectById = computed(() => new Map(projects.value.map(p => [p.id, p])))
  const milestones = computed(() => shell.value?.milestones ?? [])
  const milestoneById = computed(() => new Map(milestones.value.map(m => [m.id, m])))
  const optionsFor = (kind: IssueOptionKind) => propertyOptions(kind, team.value, members.value, labels.value, projects.value)
  const { mutate, mutateAsync } = useUpdateIssueMutation(slug)
  const trash = useTrashMutations(slug)
  const toast = useToast()
  const readOnly = computed(() => team.value.archived)

  /** True, with a toast saying why, when the team is archived. */
  function refuseArchived() {
    if (readOnly.value) {
      toast.add({ title: `${team.value.key} is archived`, description: 'Unarchive it in the team\'s settings to make changes.', icon: 'i-lucide-archive', color: 'warning' })
    }
    return readOnly.value
  }

  function offerUndo(title: string, revert: () => void, icon?: string) {
    let toastId: string | number = ''
    const entry = {
      run: () => {
        lastUndo.value = null
        toast.remove(toastId)
        revert()
      }
    }
    // The toast can also leave without update:open (e.g. pushed out by newer toasts), so expire on time too.
    setTimeout(() => {
      if (lastUndo.value === entry) {
        lastUndo.value = null
      }
    }, UNDO_MS)
    toastId = toast.add({
      title,
      icon,
      'duration': UNDO_MS,
      'actions': [{ label: 'Undo', color: 'neutral', variant: 'outline', onClick: entry.run }],
      'onUpdate:open': (open: boolean) => {
        if (!open && lastUndo.value === entry) {
          lastUndo.value = null
        }
      }
    }).id
    lastUndo.value = entry
  }

  function update(issues: readonly Issue[], patch: IssuePatch, options: { title?: string } = {}) {
    if (refuseArchived()) {
      return
    }
    // Drafts (number 0) are still being created and have no identifier to patch yet.
    const changes = issues
      .filter(i => i.number > 0)
      .map(issue => ({ issue, patch: typeof patch === 'function' ? patch(issue) : patch }))
      .filter((change): change is { issue: Issue, patch: UpdateIssueInput } => change.patch !== null)
      .map(change => ({ ...change, patch: withMilestoneCleared(change.issue, change.patch) }))
    if (changes.length === 0) {
      return
    }
    if (!changes.every(change => isUndoablePatch(change.patch))) {
      changes.forEach(change => mutate(change))
      return
    }
    // Snapshot before the change: undo puts back exactly these values.
    const reverts = changes.map(({ issue, patch }) => ({ issue: { ...issue, ...patch } as Issue, patch: inversePatch(issue, patch) }))
    void Promise.allSettled(changes.map(change => mutateAsync(change))).then((results) => {
      // Failed ones already rolled back (with an error toast); only offer to undo what landed.
      const landed = reverts.filter((_, index) => results[index]!.status === 'fulfilled')
      if (landed.length > 0) {
        offerUndo(
          options.title ?? describeUpdate(landed.map(r => r.issue), changes[0]!.patch, team.value, members.value, projects.value, milestones.value),
          () => landed.forEach(revert => mutate(revert))
        )
      }
    })
  }

  function remove(issues: readonly Issue[]) {
    if (refuseArchived()) {
      return
    }
    // Drafts (number 0) are not saved yet; trashed ones are already gone.
    const targets = issues.filter(i => i.number > 0 && i.deletedAt === null)
    if (targets.length === 0) {
      return
    }
    void Promise.allSettled(targets.map(issue => trash.remove(issue))).then((results) => {
      const landed = targets.filter((_, index) => results[index]!.status === 'fulfilled')
      if (landed.length > 0) {
        const title = landed.length === 1 ? `Deleted ${landed[0]!.identifier}` : `Deleted ${landed.length} issues`
        // A failed restore already shows an error toast.
        offerUndo(title, () => landed.forEach(issue => trash.restore(issue).catch(() => {})), 'i-lucide-trash-2')
      }
    })
  }

  registerCommands('issues:undo', () => ({
    id: 'issues:undo',
    label: 'Edit',
    order: 40,
    items: [{
      id: 'issues:undo-last',
      label: 'Undo last change',
      icon: 'i-lucide-undo-2',
      shortcut: 'meta_z',
      disabled: !lastUndo.value,
      disabledReason: 'Nothing to undo',
      onSelect: () => lastUndo.value?.run()
    }]
  }))

  function restore(issue: Issue) {
    return refuseArchived() ? Promise.resolve() : trash.restore(issue)
  }

  const context: IssueContext = { slug, team, readOnly, members, memberById, labels, labelById, projects, projectById, milestones, milestoneById, optionsFor, update, remove, restore }
  provide(KEY, context)
  return context
}

export function useIssueContext(): IssueContext {
  const context = inject(KEY)
  if (!context) {
    throw new Error('useIssueContext() needs provideIssueContext() in a parent')
  }
  return context
}
