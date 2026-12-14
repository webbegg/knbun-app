import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { ExtractedReference } from '../../shared/references'
import type { IdeaDetail, IdeaFilter, IdeaSummary } from '../../shared/domain'

export interface NewIdea {
  id: string
  workspaceId: string
  createdBy: string
  clientKey: string
  title: string
  note: string
  /** When the retry job should start it if the background start was lost (D10). */
  retryAt: number | null
  /** Epoch ms, from the use-case's clock. */
  at: number
}

/** The capture limit: at most `max` ideas created in the workspace since `since` (epoch ms). */
export interface CaptureLimit {
  max: number
  since: number
}

/** Ideas with their references, proposals and evaluation (M4 S2). */
export interface IdeaRepository {
  /** The idea a device already stored under `clientKey`, if any. */
  findByClientKey(workspaceId: string, clientKey: string): Promise<string | undefined>
  /**
   * Adds the idea and its references unless the workspace is at the capture limit (checked
   * in the same statement): `limit`; or the `clientKey` is taken meanwhile: `duplicate`.
   */
  capture(idea: NewIdea, references: readonly ExtractedReference[], limit: CaptureLimit): Promise<'created' | 'limit' | 'duplicate'>
  /** When the oldest capture of the workspace since `since` happened (epoch ms). */
  oldestCaptureSince(workspaceId: string, since: number): Promise<number | undefined>
  /** Newest first, at most `limit`. */
  list(workspaceId: string, filter: IdeaFilter, limit: number): Promise<IdeaSummary[]>
  find(workspaceId: string, id: string): Promise<IdeaDetail | undefined>
  /** Who captured it, for the delete check; undefined if it is not in the workspace. */
  capturer(workspaceId: string, id: string): Promise<{ createdBy: string | null } | undefined>
  /** Deletes it, nulling the links that have no foreign key (sessions, revisions). False if it was gone. */
  delete(id: string): Promise<boolean>
}

// The same port for Effect use-cases. A database failure is a defect.
export class Ideas extends Context.Service<Ideas, Effectful<IdeaRepository>>()('knbun/ideas/Ideas') {}
