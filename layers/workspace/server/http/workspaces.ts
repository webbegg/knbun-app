import { Effect } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { respondErrors } from '#layers/core/server/http/errors'
import { CurrentUser } from '#layers/auth/shared/session'
import { createWorkspace, getWorkspaceShell, listMyWorkspaces } from '../usecases/workspace'

export const WorkspacesHandlers = HttpApiBuilder.group(Api, 'workspaces', handlers => Effect.succeed(handlers
  .handle('list', () => Effect.flatMap(CurrentUser, user => listMyWorkspaces(user.id)))
  .handle('create', ({ payload }) => respondErrors(Effect.flatMap(CurrentUser, user => createWorkspace(user.id, payload))))
  .handle('shell', ({ params }) => respondErrors(Effect.flatMap(CurrentUser, user => getWorkspaceShell(user.id, params.slug))))
))
