import { Effect } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { canDeleteLabels } from '../../shared/labels'
import type { LabelPatch, NewLabelInput } from '../../shared/labels'
import { Labels } from '../domain/ports'

/** The actor's membership. Outsiders get not_found so slugs can't be probed. */
const requireMember = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

const requireLabel = Effect.fn(function* (workspaceId: string, id: string) {
  const label = yield* (yield* Labels).find(workspaceId, id)
  if (!label) {
    return yield* new NotFound({ message: 'Label not found' })
  }
  return label
})

const taken = (name: string) => new Conflict({ message: `There is already a label called "${name}"` })

export const listLabels = Effect.fn('labels.list')(function* (actorId: string, slug: string) {
  const { workspace } = yield* requireMember(actorId, slug)
  return yield* (yield* Labels).list(workspace.id)
})

/** Any member may. `max` caps the workspace's labels: every member's app loads them all. */
export const createLabel = Effect.fn('labels.create')(function* (actorId: string, slug: string, input: NewLabelInput, max: number) {
  const { workspace } = yield* requireMember(actorId, slug)
  const label = { id: crypto.randomUUID(), ...input }
  const result = yield* (yield* Labels).create(workspace.id, label, max)
  if (result === 'full') {
    return yield* new Invalid({ message: `A workspace can have up to ${max} labels. Delete some you no longer use first.` })
  }
  if (result === 'taken') {
    return yield* taken(label.name)
  }
  yield* (yield* LiveUpdates).workspaceChanged(workspace.id, { issues: false })
  return yield* requireLabel(workspace.id, label.id)
})

export const updateLabel = Effect.fn('labels.update')(function* (actorId: string, slug: string, id: string, patch: LabelPatch) {
  const { workspace } = yield* requireMember(actorId, slug)
  const label = yield* requireLabel(workspace.id, id)
  if (!(yield* (yield* Labels).update(label.id, patch))) {
    return yield* taken(patch.name ?? label.name)
  }
  yield* (yield* LiveUpdates).workspaceChanged(workspace.id, { issues: false })
  return yield* requireLabel(workspace.id, label.id)
})

/** Takes the label off every issue too, so only owners and admins may. */
export const deleteLabel = Effect.fn('labels.delete')(function* (actorId: string, slug: string, id: string) {
  const { workspace, role } = yield* requireMember(actorId, slug)
  const label = yield* requireLabel(workspace.id, id)
  if (!canDeleteLabels(role)) {
    return yield* new Forbidden({ message: 'Only owners and admins can delete labels' })
  }
  yield* (yield* Labels).delete(label.id)
  yield* (yield* LiveUpdates).workspaceChanged(workspace.id, { issues: true })
})
