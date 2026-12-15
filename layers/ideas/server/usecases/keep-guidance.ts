import { Effect } from 'effect'
import { Conflict, Invalid, NotFound } from '#layers/core/shared/errors'
import { createDoc, getDoc, listDocs, updateDoc } from '#layers/docs/server/usecases/docs'
import type { KeepGuidanceInput } from '../../shared/domain'
import { Ideas } from '../domain/ports'
import { IdeaWork } from '../infrastructure/idea-work'
import { notFound, requireManager } from './common'
import { DISCARDED_REASON } from './decide'

// Corrections become guidance, by consent (M4 S10, D20): the person writes the line, and
// nothing is kept without this call.

/** The title of a guidance document this creates. */
export const GUIDANCE_TITLE = 'Guidance'
/** How many times a keep reads again and retries after a version conflict. */
const KEEP_RETRIES = 3
/** `reason` of the 409 for a proposal that has nothing to keep. */
export const NOT_KEEPABLE_REASON = 'NotKeepable'

/**
 * Keeps `text` as guidance for the project or the workspace (owners and admins): appends
 * `- <text>` to the oldest (by creation) guidance document at that scope, or creates "Guidance",
 * as the person, the revision citing the idea. Only for an `edited` proposal or a `rejected`
 * one with a reason a person gave (409 `NotKeepable`; the reason an accepted discard gives the
 * others is not one); `project` scope needs a proposal with a project (400). Keeping is
 * idempotent: a line already in the document is not added again. Keeps of one workspace run
 * one at a time (an in-process lock), and a version conflict from a concurrent edit by a
 * person is retried up to 3 times, reading again each time.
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
  const reason = (proposal.rejectReason ?? '').trim()
  const kept = proposal.state === 'edited' || (proposal.state === 'rejected' && reason !== '' && reason !== DISCARDED_REASON)
  if (!kept) {
    return yield* new Conflict({ message: 'Only an edited proposal, or one rejected with a reason, can be kept as guidance', reason: NOT_KEEPABLE_REASON })
  }
  const proposalProject = 'projectId' in proposal.payload ? proposal.payload.projectId : null
  if (input.scope === 'project' && proposalProject === null) {
    return yield* new Invalid({ message: 'This proposal has no project; keep it for the workspace' })
  }
  const projectId = input.scope === 'project' ? proposalProject : null
  const line = `- ${input.text.trim()}`

  type Guidance = Effect.Success<ReturnType<typeof getDoc>>
  // The oldest guidance document of the scope (summaries carry no creation time, so each is read).
  const oldestGuidance = Effect.gen(function* () {
    const docs = yield* Effect.forEach(yield* listDocs(actorId, slug, { projectId, kind: 'guidance' }), doc => getDoc(actorId, slug, doc.id))
    return docs.toSorted((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0]
  })
  const append = Effect.fn(function* (target: Guidance) {
    const body = target.body.trimEnd()
    if (body.split('\n').some(existing => existing.trimEnd() === line)) {
      return { documentId: target.id, created: false }
    }
    yield* updateDoc(actorId, slug, target.id, { body: body === '' ? line : `${body}\n${line}`, version: target.version }, { ideaId })
    return { documentId: target.id, created: false }
  })
  const attempt = Effect.gen(function* () {
    const oldest = yield* oldestGuidance
    if (oldest !== undefined) {
      return yield* append(oldest)
    }
    const created = yield* createDoc(actorId, slug, { title: GUIDANCE_TITLE, kind: 'guidance', body: line, ...projectId !== null && { projectId } }, { ideaId })
    return { documentId: created.id, created: true }
  })
  // Keeps of one workspace run one at a time, so two never both create "Guidance" or race on
  // its version. A person editing the document meanwhile moves its version on: read again and
  // retry, up to 3 times.
  const { keeping } = yield* IdeaWork
  return yield* keeping(workspace.id, attempt.pipe(
    Effect.retry({ times: KEEP_RETRIES, while: error => error._tag === 'Conflict' })
  ))
})
