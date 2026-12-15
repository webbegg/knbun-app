import { Effect } from 'effect'
import { Conflict, Invalid, NotFound } from '#layers/core/shared/errors'
import { createDoc, getDoc, listDocs, updateDoc } from '#layers/docs/server/usecases/docs'
import type { KeepGuidanceInput } from '../../shared/domain'
import { Ideas } from '../domain/ports'
import { notFound, requireManager } from './common'

// Corrections become guidance, by consent (M4 S10, D20): the person writes the line, and
// nothing is kept without this call.

/** The title of a guidance document this creates. */
export const GUIDANCE_TITLE = 'Guidance'
/** `reason` of the 409 for a proposal that has nothing to keep. */
export const NOT_KEEPABLE_REASON = 'NotKeepable'

/**
 * Keeps `text` as guidance for the project or the workspace (owners and admins): appends
 * `- <text>` to the oldest (by creation) guidance document at that scope, or creates "Guidance",
 * as the person, the revision citing the idea. Only for an `edited` proposal or a `rejected`
 * one with a reason (409 `NotKeepable`); `project` scope needs a proposal with a project (400).
 */
export const keepGuidance = Effect.fn('ideas.keepGuidance')(function* (actorId: string, slug: string, ideaId: string, proposalId: string, input: KeepGuidanceInput) {
  const { workspace } = yield* requireManager(actorId, slug, 'keep guidance')
  const ideas = yield* Ideas
  const idea = yield* ideas.startInfo(ideaId)
  if (!idea || idea.workspaceId !== workspace.id) {
    return yield* notFound()
  }
  const proposal = yield* ideas.findProposal(ideaId, proposalId)
  if (!proposal) {
    return yield* new NotFound({ message: 'Proposal not found' })
  }
  const kept = proposal.state === 'edited' || (proposal.state === 'rejected' && (proposal.rejectReason ?? '').trim() !== '')
  if (!kept) {
    return yield* new Conflict({ message: 'Only an edited proposal, or one rejected with a reason, can be kept as guidance', reason: NOT_KEEPABLE_REASON })
  }
  const proposalProject = 'projectId' in proposal.payload ? proposal.payload.projectId : null
  if (input.scope === 'project' && proposalProject === null) {
    return yield* new Invalid({ message: 'This proposal has no project; keep it for the workspace' })
  }
  const projectId = input.scope === 'project' ? proposalProject : null
  const line = `- ${input.text.trim()}`

  // The oldest guidance document of the scope (summaries carry no creation time, so each is read).
  const candidates = yield* listDocs(actorId, slug, { projectId, kind: 'guidance' })
  const docs = yield* Effect.forEach(candidates, doc => getDoc(actorId, slug, doc.id))
  const oldest = docs.toSorted((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]
  if (oldest !== undefined) {
    const body = oldest.body.trimEnd()
    yield* updateDoc(actorId, slug, oldest.id, { body: body === '' ? line : `${body}\n${line}`, version: oldest.version }, { ideaId })
    return { documentId: oldest.id, created: false }
  }
  const created = yield* createDoc(actorId, slug, { title: GUIDANCE_TITLE, kind: 'guidance', body: line, ...projectId !== null && { projectId } }, { ideaId })
  return { documentId: created.id, created: true }
})
