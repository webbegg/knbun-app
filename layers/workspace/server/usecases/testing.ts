import { Effect, Schema } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { runUseCase } from '#layers/core/server/use-case-testing'
import { CreateWorkspacePayload } from '../../shared/domain'
import type { CreateWorkspaceInput } from '../../shared/domain'
import type { CreatedWorkspace, Workspace, WorkspaceShell } from '../../shared/types'
import type { WorkspaceRepository, Workspaces } from '../domain/ports'
import { workspacesLayer } from '../infrastructure/workspaces-layer'
import * as UseCases from './workspace'

// The workspace use-cases as Promises over a test repository, with `(deps, ...args)`
// signatures, for the use-case tests of every domain. Failures reject as the tagged error.

export interface WorkspaceDeps {
  workspaces: WorkspaceRepository
}

const run = <A, E>({ workspaces }: WorkspaceDeps, effect: Effect.Effect<A, E, Workspaces>) =>
  runUseCase(Effect.provide(effect, workspacesLayer(workspaces)))

/** Validates `input` as the API does (an invalid one rejects with `invalid`), then creates. */
export function createWorkspace(deps: WorkspaceDeps, ownerId: string, input: CreateWorkspaceInput): Promise<CreatedWorkspace> {
  return run(deps, Schema.decodeUnknownEffect(CreateWorkspacePayload)(input).pipe(
    Effect.mapError(error => new Invalid({ message: error.message })),
    Effect.flatMap(decoded => UseCases.createWorkspace(ownerId, decoded))
  ))
}

export function listMyWorkspaces(deps: WorkspaceDeps, userId: string): Promise<Workspace[]> {
  return run(deps, UseCases.listMyWorkspaces(userId))
}

export function getWorkspaceShell(deps: WorkspaceDeps, userId: string, slug: string): Promise<WorkspaceShell> {
  return run(deps, UseCases.getWorkspaceShell(userId, slug))
}
