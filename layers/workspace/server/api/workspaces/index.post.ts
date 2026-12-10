import { createWorkspaceSchema } from '#layers/workspace/shared/domain'
import { createWorkspace } from '#layers/workspace/server/usecases/workspace'

export default defineApiHandler(async (event) => {
  const userId = await requireUserId(event)
  const input = await readValidated(event, createWorkspaceSchema)
  setResponseStatus(event, 201)
  return createWorkspace(useWorkspaceDeps(), userId, input)
})
