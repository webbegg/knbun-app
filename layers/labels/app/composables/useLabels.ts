import type { MaybeRefOrGetter } from 'vue'
import type { CreateLabelInput, UpdateLabelInput } from '#layers/labels/shared/labels'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

export const labelKeys = {
  list: (slug: string) => ['labels', slug] as const
}

/**
 * The workspace's labels and the actions on them. Changes refresh the shell, where
 * issue views read labels from, and the issue lists (deleting takes a label off issues).
 */
export function useLabels(slug: MaybeRefOrGetter<string>) {
  const api = useApiClient()
  const queryCache = useQueryCache()
  const refresh = () => Promise.all([
    queryCache.invalidateQueries({ key: labelKeys.list(toValue(slug)) }),
    queryCache.invalidateQueries({ key: workspaceKeys.shell(toValue(slug)) })
  ])
  const label = (labelId: string) => ({ slug: toValue(slug), labelId })

  const query = useQuery({
    key: () => labelKeys.list(toValue(slug)),
    query: () => api.labels.list({ params: { slug: toValue(slug) } })
  })

  const create = useMutation({
    mutation: (input: CreateLabelInput) => api.labels.create({ params: { slug: toValue(slug) }, payload: input }),
    onSettled: refresh
  })

  const update = useMutation({
    mutation: ({ id, patch }: { id: string, patch: UpdateLabelInput }) => api.labels.update({ params: label(id), payload: patch }),
    onSettled: refresh
  })

  const remove = useMutation({
    mutation: (id: string) => api.labels.delete({ params: label(id) }),
    onSettled: () => Promise.all([refresh(), queryCache.invalidateQueries({ key: ['issues', toValue(slug)] })])
  })

  return { query, create, update, remove }
}
