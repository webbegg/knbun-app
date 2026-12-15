import { Cause, Clock, Effect, Schema, SchemaIssue } from 'effect'
import { Conflict, Invalid, isDomainFailure, NotFound } from '#layers/core/shared/errors'
import { createIssue } from '#layers/issues/server/usecases/issues'
import { createProject, getProject } from '#layers/projects/server/usecases/projects'
import { PROJECTS_PER_WORKSPACE_MAX } from '#layers/projects/shared/projects'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { createDoc, getDoc, updateDoc } from '#layers/docs/server/usecases/docs'
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import { DESCRIPTION_MAX } from '#layers/issues/shared/domain'
import { enrichTargetProblem, PAYLOAD_INPUTS } from '../../shared/proposals'
import type { AppliedItem, ProposalPayload } from '../../shared/proposals'
import { nextIdeaState } from '../../shared/ideas'
import type { IdeaStart, StoredProposal } from '../domain/ports'
import { Ideas } from '../domain/ports'
import { IdeaWork } from '../infrastructure/idea-work'
import { announceIdea, notFound, requireIdea, requireManager } from './common'
import { applyEvaluationEvent } from './evaluation-lifecycle'

// Deciding an idea's proposals (M4 S6, D13, D14), for owners and admins. Accepting applies
// the change as the approving person, through the existing use-cases, after every check; a
// failure partway is recorded on the proposal, never rolled back.

/** The reason an idea gets when every proposal of its round was rejected. */
export const ALL_REJECTED_REASON = 'All proposals rejected'
/** The reason of the other proposals when a discard is accepted. */
export const DISCARDED_REASON = 'The idea was discarded'

export const conflict = (message: string, reason: string) => new Conflict({ message, reason })
const stale = (message: string) => conflict(message, 'ProposalStale')

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

type Payload<K extends ProposalPayload = ProposalPayload> = K
type EnrichPayload = Extract<ProposalPayload, { documents: unknown }>
type IssuesPayload = Extract<ProposalPayload, { issues: unknown }>
type ProjectPayload = Extract<ProposalPayload, { pitch: unknown }>
type DiscardPayload = Extract<ProposalPayload, { reason: unknown }>

/** The proposal's payload with `edits` over it, checked under S5's schema for its kind; stored bases are kept per document. */
const edited = Effect.fn(function* (proposal: StoredProposal, edits: Record<string, unknown>) {
  const stored = proposal.payload
  const plain = proposal.kind === 'enrich_project'
    ? { ...stored, documents: (stored as EnrichPayload).documents.map(({ baseVersion: _base, ...document }) => document) }
    : stored
  const decoded = yield* Schema.decodeUnknownEffect(PAYLOAD_INPUTS[proposal.kind] as Schema.Decoder<unknown>)({ ...plain, ...edits }, { errors: 'all', onExcessProperty: 'error' }).pipe(
    Effect.mapError(error => new Invalid({
      message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
    }))
  )
  if (proposal.kind !== 'enrich_project') {
    return decoded as Payload
  }
  const bases = new Map((stored as EnrichPayload).documents.flatMap(d => d.documentId === null || d.baseVersion === null ? [] : [[d.documentId, d.baseVersion] as const]))
  const { projectId, documents } = decoded as { projectId: string, documents: Omit<EnrichPayload['documents'][number], 'baseVersion'>[] }
  return { projectId, documents: documents.map(d => ({ ...d, baseVersion: d.documentId === null ? null : bases.get(d.documentId) ?? null })) } satisfies EnrichPayload
})

/** The version a document must still be at: the one the person saw, else the one stored with the proposal. */
const baseOf = (document: EnrichPayload['documents'][number], baseVersions: Readonly<Record<string, number>> | undefined) =>
  document.documentId === null ? null : baseVersions?.[document.documentId] ?? document.baseVersion

const appliedAt = (applied: readonly AppliedItem[], item: number) => applied.some(a => a.item === item)

/** A project of the workspace as the approver sees it; gone or hidden is a stale proposal. */
const requireProject = (userId: string, slug: string, projectId: string) => getProject(userId, slug, projectId).pipe(
  Effect.catchTag('NotFound', () => Effect.fail(stale('The project no longer exists; reload')))
)

/**
 * Everything accepting needs, checked before anything is applied (D14): a missing project,
 * team or document, a document that moved on since it was read, a discard after an accepted
 * proposal. Items already applied (a retry) are not checked again: applying changed them.
 */
const check = Effect.fn('ideas.checkProposal')(function* (
  userId: string, slug: string, proposal: StoredProposal, payload: ProposalPayload, applied: readonly AppliedItem[],
  baseVersions: Readonly<Record<string, number>> | undefined
) {
  switch (proposal.kind) {
    case 'enrich_project': {
      const { projectId, documents } = payload as EnrichPayload
      yield* requireProject(userId, slug, projectId)
      for (const [index, document] of documents.entries()) {
        if (document.documentId === null || appliedAt(applied, index)) {
          continue
        }
        const current = yield* getDoc(userId, slug, document.documentId).pipe(
          Effect.catchTag('NotFound', () => Effect.fail(stale('A document no longer exists; reload')))
        )
        const base = baseOf(document, baseVersions)
        if (current.projectId !== projectId || (base !== null && current.version !== base)) {
          return yield* stale('The document changed since you read it; reload')
        }
        const problem = enrichTargetProblem(current, document.kind)
        if (problem !== null) {
          return yield* new Invalid({ message: problem })
        }
      }
      return
    }
    case 'create_issues': {
      const { projectId, teamKey } = payload as IssuesPayload
      yield* requireProject(userId, slug, projectId)
      const team = (yield* getWorkspaceShell(userId, slug)).teams.find(t => t.key.toLowerCase() === teamKey.toLowerCase())
      if (!team) {
        return yield* stale('The team no longer exists; reload')
      }
      return
    }
    case 'new_project': {
      const project = applied.find((a): a is Extract<AppliedItem, { projectId: string }> => 'projectId' in a)
      if (project !== undefined) {
        yield* requireProject(userId, slug, project.projectId)
      }
      return
    }
    case 'discard': {
      const used = (yield* (yield* Ideas).roundProposals(proposal.ideaId, proposal.round)).some(p => p.state === 'accepted' || p.state === 'edited')
      if (used) {
        return yield* conflict('Another proposal of this idea was already accepted, so it can no longer be discarded', 'IdeaAlreadyUsed')
      }
    }
  }
})

const fromIdeaLine = (slug: string, idea: IdeaStart) =>
  `From idea: [${idea.title.replace(/[[\]]/g, '\\$&')}](/${slug}/ideas/${idea.id})`

/** Applies one payload item as the approver and says what it created. */
const applyItem = Effect.fn('ideas.applyItem')(function* (
  userId: string, slug: string, idea: IdeaStart, proposal: StoredProposal, payload: ProposalPayload, applied: readonly AppliedItem[], item: number,
  baseVersions: Readonly<Record<string, number>> | undefined
) {
  switch (proposal.kind) {
    case 'enrich_project': {
      const { projectId, documents } = payload as EnrichPayload
      const document = documents[item]!
      if (document.documentId === null) {
        const created = yield* createDoc(userId, slug, { title: document.title, kind: document.kind, body: document.body, projectId }, { ideaId: idea.id })
        return { item, documentId: created.id }
      }
      const base = baseOf(document, baseVersions)
      yield* updateDoc(userId, slug, document.documentId, { title: document.title, body: document.body, ...base !== null && { version: base } }, { ideaId: idea.id })
      return { item, documentId: document.documentId }
    }
    case 'create_issues': {
      const { projectId, teamKey, issues } = payload as IssuesPayload
      const line = fromIdeaLine(slug, idea)
      const issue = issues[item]!
      const room = DESCRIPTION_MAX - line.length - 2
      const body = issue.description.trim().slice(0, room)
      const created = yield* createIssue(userId, slug, teamKey, Effect.succeed({
        title: issue.title, description: body === '' ? line : `${body}\n\n${line}`, priority: 0, projectId
      }))
      return { item, issueKey: created.identifier }
    }
    case 'new_project': {
      const { name, description, pitch } = payload as ProjectPayload
      if (item === 0) {
        // `planned` on purpose: a person has not started it yet.
        const project = yield* createProject(userId, slug, { name, description, status: 'planned' }, PROJECTS_PER_WORKSPACE_MAX)
        return { item, projectId: project.id }
      }
      const project = applied.find((a): a is Extract<AppliedItem, { projectId: string }> => 'projectId' in a)!
      // Kind `spec` on purpose: the pitch becomes the project's spec (S6).
      const created = yield* createDoc(userId, slug, { title: 'Pitch', kind: 'spec', body: pitch, projectId: project.projectId }, { ideaId: idea.id })
      return { item, documentId: created.id }
    }
    case 'discard':
      return yield* Effect.die('a discard has no item to apply')
  }
})

/** Whether an apply failure is a document moving on after the checks (a version conflict, or gone): stale, not a failure. */
const movedOn = (kind: StoredProposal['kind'], error: unknown) =>
  kind === 'enrich_project' && (error instanceof Conflict || error instanceof NotFound)

/** How many items accepting has to apply, in order. */
const itemCount = (kind: StoredProposal['kind'], payload: ProposalPayload) => {
  switch (kind) {
    case 'enrich_project': return (payload as EnrichPayload).documents.length
    case 'create_issues': return (payload as IssuesPayload).issues.length
    case 'new_project': return 2
    case 'discard': return 0
  }
}

/**
 * The idea and the proposal in the workspace, and whether the proposal may be acted on now:
 * the idea is `proposed`, the proposal is pending and of its current round (S6). Decisions
 * also wait while a reply run may be revising a proposal (409 `ProposalRevising`, S9); the
 * reply and put-aside paths pass `ignoreRevising` and decide for themselves.
 */
export const requirePending = Effect.fn(function* (workspaceId: string, ideaId: string, proposalId: string, options: { ignoreRevising?: boolean } = {}) {
  const ideas = yield* Ideas
  const idea = yield* ideas.startInfo(ideaId)
  if (!idea || idea.workspaceId !== workspaceId) {
    return yield* notFound()
  }
  const proposal = yield* ideas.findProposal(ideaId, proposalId)
  if (!proposal) {
    return yield* new NotFound({ message: 'Proposal not found' })
  }
  // A reply run may be revising this very proposal: its session runs. A marker with no run behind
  // it (the run's end could not be recorded, the process died) is stale: cleared here, never a lock.
  let current: IdeaStart = idea
  if (options.ignoreRevising !== true) {
    if ((yield* ideas.sessionsOf(ideaId)).some(s => !isFinalSessionState(s.state) && s.runningSince !== null)) {
      return yield* conflict('The agent is revising this idea\'s proposals; wait for it to finish', 'ProposalRevising')
    }
    if (idea.replyingProposalId !== null) {
      // Compare and clear: a live run's marker, set after the read above, survives (and then the decision still waits).
      if (!(yield* ideas.clearStaleReply(ideaId, idea.replyingProposalId)) && (yield* ideas.startInfo(ideaId))?.replyingProposalId !== null) {
        return yield* conflict('The agent is revising this idea\'s proposals; wait for it to finish', 'ProposalRevising')
      }
      current = { ...idea, replyingProposalId: null }
    }
  }
  if (idea.state !== 'proposed') {
    return yield* conflict('This idea has no proposals to decide', 'IdeaNotProposed')
  }
  if (proposal.round !== idea.round) {
    return yield* conflict('This proposal belongs to an earlier evaluation', 'ProposalNotCurrent')
  }
  if (proposal.state !== 'pending') {
    return yield* conflict('This proposal was already decided', 'ProposalDecided')
  }
  return { idea: current, proposal }
})

const requireDecidable = (workspaceId: string, ideaId: string, proposalId: string) => requirePending(workspaceId, ideaId, proposalId)

/**
 * One decision per idea at a time: a second one while one is being applied is refused, even on
 * another proposal (a discard's `IdeaAlreadyUsed` check must not pass while an accept applies).
 */
export const exclusively = <A, E, R>(ideaId: string, effect: Effect.Effect<A, E, R>) => Effect.gen(function* () {
  const { deciding } = yield* IdeaWork
  if (deciding.has(ideaId)) {
    return yield* conflict('A proposal of this idea is being decided', 'ProposalDeciding')
  }
  deciding.add(ideaId)
  return yield* Effect.ensuring(effect, Effect.sync(() => deciding.delete(ideaId)))
})

/**
 * After a decision: once no proposal of the round is pending, the idea becomes `resolved` if
 * an accepted or edited one was not a discard, else `archived` (an accepted discard archives
 * it with its own reason, else "All proposals rejected"). Its evaluation session completes
 * first, through the lifecycle (skipped for a final one), while the idea is still `proposed`.
 */
const resolve = Effect.fn('ideas.resolve')(function* (idea: IdeaStart, discard: string | null) {
  const ideas = yield* Ideas
  const proposals = yield* ideas.roundProposals(idea.id, idea.round)
  if (proposals.some(p => p.state === 'pending')) {
    return
  }
  const used = proposals.some(p => (p.state === 'accepted' || p.state === 'edited') && p.kind !== 'discard')
  const event = discard !== null ? { type: 'discarded' } as const : { type: 'allDecided', used } as const
  const to = nextIdeaState('proposed', event)
  if (to === null) {
    return
  }
  const session = (yield* ideas.sessionsOf(idea.id)).find(s => !isFinalSessionState(s.state)) ?? null
  yield* applyEvaluationEvent(idea.id, { type: 'ideaClosed' }, session)
  const at = yield* Clock.currentTimeMillis
  yield* ideas.transition(idea.id, 'proposed', to, to === 'archived' ? { at, archivedReason: discard ?? ALL_REJECTED_REASON } : { at })
})

/**
 * Finishes a resolution a decision started but did not complete (the process died, or
 * `resolve` failed, after the decision committed): the same `resolve` path, derived from the
 * stored proposals, so the idea is never left `proposed` with nothing to decide. Idempotent;
 * an idea with a decision being applied right now is left to that decision.
 */
export const resolveSettled = Effect.fn('ideas.resolveSettled')(function* (ideaId: string) {
  const ideas = yield* Ideas
  if ((yield* IdeaWork).deciding.has(ideaId)) {
    return
  }
  const idea = yield* ideas.startInfo(ideaId)
  if (!idea || idea.state !== 'proposed') {
    return
  }
  const discarded = (yield* ideas.roundProposals(idea.id, idea.round)).find(p => p.kind === 'discard' && (p.state === 'accepted' || p.state === 'edited'))
  const reason = discarded === undefined ? null : ((yield* ideas.findProposal(idea.id, discarded.id))?.payload as DiscardPayload | undefined)?.reason ?? null
  yield* resolve(idea, reason)
  yield* announceIdea(idea.workspaceId, idea.id)
})

const plainReason = (error: unknown) => isDomainFailure(error) ? error.message : 'an unexpected error'

/**
 * Accepts a current-round proposal (S6), as the approving person. `edits` replace payload
 * fields (state `edited`); `baseVersions` are the document versions the person saw. All
 * checks run first (409 `ProposalStale`, `IdeaAlreadyUsed`); then each item missing from
 * `applied` is applied in turn, recording what was created. A failure keeps the proposal
 * `pending` with `apply_error` (and the edited payload) and answers 409 `ApplyFailed`; a
 * later accept applies only what is missing.
 */
export const acceptProposal = Effect.fn('ideas.accept')(function* (
  actorId: string, slug: string, ideaId: string, proposalId: string,
  input: { edits?: Record<string, unknown>, baseVersions?: Record<string, number> }
) {
  const { workspace } = yield* requireManager(actorId, slug, 'decide proposals')
  yield* exclusively(ideaId, Effect.gen(function* () {
    const ideas = yield* Ideas
    const { idea, proposal } = yield* requireDecidable(workspace.id, ideaId, proposalId)
    const hasEdits = input.edits !== undefined && Object.keys(input.edits).length > 0
    // A retry without edits of a failed edited accept: the stored payload is the edit (L68(a)).
    const wasEdited = hasEdits || proposal.edited
    const payload = hasEdits ? yield* edited(proposal, input.edits!) : proposal.payload
    let applied: readonly AppliedItem[] = proposal.applied

    yield* check(actorId, slug, proposal, payload, applied, input.baseVersions)

    for (let item = 0; item < itemCount(proposal.kind, payload); item++) {
      if (appliedAt(applied, item)) {
        continue
      }
      const result = yield* Effect.exit(applyItem(actorId, slug, idea, proposal, payload, applied, item, input.baseVersions))
      if (result._tag === 'Failure') {
        if (Cause.hasInterruptsOnly(result.cause)) {
          return yield* Effect.failCause(result.cause)
        }
        const error = Cause.squash(result.cause)
        yield* ideas.recordProgress(proposalId, { applied, applyError: plainReason(error), edited: wasEdited, ...wasEdited && { payload } })
        yield* announceIdea(workspace.id, ideaId)
        if (movedOn(proposal.kind, error)) {
          // A document changed or went away after the checks passed (L68(c)): the same answer
          // the checks give, with what was already written kept for the retry.
          const what = error instanceof NotFound ? 'A document or its project no longer exists' : 'The document changed since you read it'
          return yield* stale(`${what}; reload${applied.length === 0 ? '' : ` (${applied.length} of ${itemCount(proposal.kind, payload)} already applied)`}`)
        }
        return yield* conflict(
          `${applied.length === 0 ? 'Nothing could be applied' : `Only part of it was applied (${applied.length} of ${itemCount(proposal.kind, payload)})`}: ${plainReason(error)}. Accept again to retry what is missing.`,
          'ApplyFailed'
        )
      }
      applied = [...applied, result.value]
      yield* ideas.recordProgress(proposalId, { applied, applyError: null, edited: wasEdited, ...wasEdited && { payload } })
    }

    const discard = proposal.kind === 'discard' ? (payload as DiscardPayload).reason : null
    const at = yield* Clock.currentTimeMillis
    const decided = yield* ideas.decideProposal(ideaId, proposalId, {
      state: wasEdited ? 'edited' : 'accepted',
      decidedBy: actorId,
      at,
      ...wasEdited && { payload },
      applied,
      ...discard !== null && { rejectOthers: DISCARDED_REASON }
    })
    if (!decided) {
      return yield* conflict('This proposal was already decided', 'ProposalDecided')
    }
    yield* resolve(idea, discard)
    yield* announceIdea(workspace.id, ideaId)
  }))
  return yield* requireIdea(workspace.id, ideaId)
})

/** Rejects a current-round proposal (S6), with an optional reason. The last one pending settles the idea. */
export const rejectProposal = Effect.fn('ideas.reject')(function* (actorId: string, slug: string, ideaId: string, proposalId: string, input: { reason?: string }) {
  const { workspace } = yield* requireManager(actorId, slug, 'decide proposals')
  yield* exclusively(ideaId, Effect.gen(function* () {
    const ideas = yield* Ideas
    const { idea } = yield* requireDecidable(workspace.id, ideaId, proposalId)
    const at = yield* Clock.currentTimeMillis
    const reason = input.reason?.trim()
    if (!(yield* ideas.decideProposal(ideaId, proposalId, { state: 'rejected', decidedBy: actorId, at, rejectReason: reason === undefined || reason === '' ? null : reason }))) {
      return yield* conflict('This proposal was already decided', 'ProposalDecided')
    }
    yield* resolve(idea, null)
    yield* announceIdea(workspace.id, ideaId)
  }))
  return yield* requireIdea(workspace.id, ideaId)
})
