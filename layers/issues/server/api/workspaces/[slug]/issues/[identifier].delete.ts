import { deleteIssue } from '#layers/issues/server/usecases/issues'

/** Moves the issue to the trash (restorable); see restore.post.ts. */
export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return deleteIssue(useIssueDeps(event), userId, getRouterParam(event, 'slug') ?? '', getRouterParam(event, 'identifier') ?? '')
})
