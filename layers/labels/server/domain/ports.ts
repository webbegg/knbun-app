import type { Label } from '#layers/workspace/shared/types'
import type { LabelSummary } from '../../shared/labels'

export interface LabelRepository {
  /** The workspace's labels by name, with how many live issues have each. */
  list(workspaceId: string): Promise<LabelSummary[]>
  find(workspaceId: string, id: string): Promise<LabelSummary | undefined>
  count(workspaceId: string): Promise<number>
  /** False if the workspace already has a label of that name (in any case). */
  create(workspaceId: string, label: Label): Promise<boolean>
  /** False if the new name is taken. */
  update(id: string, patch: { name?: string, color?: string }): Promise<boolean>
  /** Also takes it off every issue. */
  delete(id: string): Promise<void>
}
