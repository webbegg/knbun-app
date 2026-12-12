import { Context } from 'effect'
import type { Effectful } from '#layers/core/server/db/port'
import type { Label } from '#layers/workspace/shared/types'
import type { LabelSummary } from '../../shared/labels'

export interface LabelRepository {
  /** The workspace's labels by name, with how many live issues have each. */
  list(workspaceId: string): Promise<LabelSummary[]>
  find(workspaceId: string, id: string): Promise<LabelSummary | undefined>
  /**
   * Adds the label unless the workspace already has `max` labels (`full`) or one of that
   * name in any case (`taken`). The cap is checked in the same statement as the insert.
   */
  create(workspaceId: string, label: Label, max: number): Promise<'created' | 'taken' | 'full'>
  /** False if the new name is taken. */
  update(id: string, patch: { name?: string, color?: string }): Promise<boolean>
  /** Also takes it off every issue. */
  delete(id: string): Promise<void>
}

/** The same port for Effect use-cases. A database failure is a defect. */
export class Labels extends Context.Service<Labels, Effectful<LabelRepository>>()('knbun/labels/Labels') {}
