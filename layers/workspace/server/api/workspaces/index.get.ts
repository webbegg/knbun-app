import { listMyWorkspaces } from '#layers/workspace/server/usecases/workspace'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  return listMyWorkspaces(useWorkspaceDeps(), userId)
})
