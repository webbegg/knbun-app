import type { ComputedRef, InjectionKey } from 'vue'
import type { UpdateIssueInput } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'
import type { Member, TeamWithStates } from '#layers/workspace/shared/types'

/** What every issue component needs: the team's states and members, and one way to update. */
export interface IssueContext {
  slug: ComputedRef<string>
  team: ComputedRef<TeamWithStates>
  members: ComputedRef<Member[]>
  memberById: ComputedRef<Map<string, Member>>
  update: (issues: readonly Issue[], patch: UpdateIssueInput) => void
}

const KEY: InjectionKey<IssueContext> = Symbol('issue-context')

/** Provides the context for a team view. `team` must be resolved before this runs. */
export function provideIssueContext(team: ComputedRef<TeamWithStates>) {
  const { slug, data: shell } = useCurrentWorkspace()
  const members = computed(() => shell.value?.members ?? [])
  const memberById = computed(() => new Map(members.value.map(m => [m.id, m])))
  const { mutate } = useUpdateIssueMutation(slug)

  const context: IssueContext = {
    slug,
    team,
    members,
    memberById,
    update: (issues, patch) => {
      // Drafts (number 0) are still being created and have no identifier to patch yet.
      for (const issue of issues.filter(i => i.number > 0)) {
        mutate({ issue, patch })
      }
    }
  }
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
