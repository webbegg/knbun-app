import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const slug = getRouterParam(event, 'slug') ?? ''
  return getWorkspaceShell(useWorkspaceDeps(), userId, slug)
})
