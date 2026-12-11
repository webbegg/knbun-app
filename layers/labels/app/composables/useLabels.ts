import type { MaybeRefOrGetter } from 'vue'
import type { CreateLabelInput, LabelSummary, UpdateLabelInput } from '#layers/labels/shared/labels'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const labelKeys = {
  list: (slug: string) => ['labels', slug] as const
}

const api = (slug: string) => `/api/workspaces/${encodeURIComponent(slug)}/labels`

/**
 * The workspace's labels and the actions on them. Changes refresh the shell, where
 * issue views read labels from, and the issue lists (deleting takes a label off issues).
 */
export function useLabels(slug: MaybeRefOrGetter<string>) {
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: labelKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const url = (id: string) => `${api(toValue(slug))}/${encodeURIComponent(id)}`

  const query = useQuery({
    key: () => labelKeys.list(toValue(slug)),
    query: () => $fetch<LabelSummary[]>(api(toValue(slug)))
  })

  const create = useMutation({
    mutation: (input: CreateLabelInput) => $fetch<LabelSummary>(api(toValue(slug)), { method: 'POST', body: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateLabelInput }) => $fetch<LabelSummary>(url(id), { method: 'PATCH', body: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => $fetch(url(id), { method: 'DELETE' }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: ['issues', toValue(slug)] })])
  })

  return { query, create, update, remove }
}
