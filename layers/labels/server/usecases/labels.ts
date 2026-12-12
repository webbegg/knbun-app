import { conflict, forbidden, invalid, notFound } from '#layers/core/shared/errors'
import type { WorkspaceEvents } from '#layers/core/shared/realtime'
import type { WorkspaceRepository } from '#layers/workspace/server/domain/ports'
import { canDeleteLabels, createLabelSchema, LABELS_PER_WORKSPACE_MAX, updateLabelSchema } from '../../shared/labels'
import type { CreateLabelInput, LabelSummary, UpdateLabelInput } from '../../shared/labels'
import type { LabelRepository } from '../domain/ports'

export interface LabelDeps {
  labels: LabelRepository
  workspaces: Pick<WorkspaceRepository, 'findMembership'>
  /** Tells members' open apps that the labels changed. */
  events: WorkspaceEvents
  /** Defaults to LABELS_PER_WORKSPACE_MAX. */
  maxLabels?: number
}

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
async function requireMember({ workspaces }: LabelDeps, actorId: string, slug: string) {
  const membership = await workspaces.findMembership(slug, actorId)
  if (!membership) {
    throw notFound('Workspace not found')
  }
  return membership
}

async function requireLabel({ labels }: LabelDeps, workspaceId: string, id: string) {
  const label = await labels.find(workspaceId, id)
  if (!label) {
    throw notFound('Label not found')
  }
  return label
}

const taken = (name: string) => conflict(`There is already a label called "${name}"`)

export async function listLabels(deps: LabelDeps, actorId: string, slug: string): Promise<LabelSummary[]> {
  const { workspace } = await requireMember(deps, actorId, slug)
  return deps.labels.list(workspace.id)
}

export async function createLabel(deps: LabelDeps, actorId: string, slug: string, input: CreateLabelInput): Promise<LabelSummary> {
  const label = { id: crypto.randomUUID(), ...createLabelSchema.parse(input) }
  const { workspace } = await requireMember(deps, actorId, slug)
  // Every member's app loads them all, so keep the list bounded.
  const max = deps.maxLabels ?? LABELS_PER_WORKSPACE_MAX
  const result = await deps.labels.create(workspace.id, label, max)
  if (result === 'full') {
    throw invalid(`A workspace can have up to ${max} labels. Delete some you no longer use first.`)
  }
  if (result === 'taken') {
    throw taken(label.name)
  }
  deps.events.publish(workspace.id, { issues: false })
  return requireLabel(deps, workspace.id, label.id)
}

export async function updateLabel(deps: LabelDeps, actorId: string, slug: string, id: string, input: UpdateLabelInput): Promise<LabelSummary> {
  const patch = updateLabelSchema.parse(input)
  const { workspace } = await requireMember(deps, actorId, slug)
  const label = await requireLabel(deps, workspace.id, id)
  if (!await deps.labels.update(label.id, patch)) {
    throw taken(patch.name ?? label.name)
  }
  deps.events.publish(workspace.id, { issues: false })
  return requireLabel(deps, workspace.id, label.id)
}

/** Takes the label off every issue too, so only owners and admins may. */
export async function deleteLabel(deps: LabelDeps, actorId: string, slug: string, id: string): Promise<void> {
  const { workspace, role } = await requireMember(deps, actorId, slug)
  const label = await requireLabel(deps, workspace.id, id)
  if (!canDeleteLabels(role)) {
    throw forbidden('Only owners and admins can delete labels')
  }
  await deps.labels.delete(label.id)
  deps.events.publish(workspace.id, { issues: true })
}
