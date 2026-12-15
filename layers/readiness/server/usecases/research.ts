import { Clock, Effect, Schema, SchemaIssue } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound } from '#layers/core/shared/errors'
import { teamTopic } from '#layers/core/shared/realtime'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { getDoc } from '#layers/docs/server/usecases/docs'
import { IssueEvents } from '#layers/issues/server/domain/ports'
import { getIssue, updateIssue } from '#layers/issues/server/usecases/issues'
import { issueIdentifier } from '#layers/issues/shared/domain'
import { AgentSessions } from '#layers/agents/server/domain/ports'
import { createServerSession } from '#layers/agents/server/usecases/runner'
import { fence } from '#layers/agents/server/agent/fence'
import { READINESS_FIELD_LABELS, READINESS_FIELDS, readinessVerdict } from '../../shared/readiness'
import type { ReadinessScores } from '../../shared/readiness'
import { ProposeDescriptionPayload } from '../../shared/api'
import type { DescriptionProposalView } from '../../shared/api'
import { Readiness } from '../domain/ports'
import type { DescriptionProposalRecord, IssueForScoring } from '../domain/ports'
import { inBackground, scoreReadiness } from './scoring'

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()
const refuse = (message: string) => new Invalid({ message })
const proposalNotFound = () => new NotFound({ message: 'Proposal not found' })

/** Owners and admins of the workspace (M5 S5, as M4 D5); outsiders get 404. */
const requireManager = Effect.fn(function* (actorId: string, slug: string, what: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: `Only workspace owners and admins can ${what}` })
  }
  return membership
})

const changed = (info: Pick<IssueForScoring, 'teamId' | 'teamKey' | 'number'>) => Effect.flatMap(Effect.service(IssueEvents), events =>
  events.publish(teamTopic(info.teamId), { scope: 'issue', teamKey: info.teamKey, identifier: issueIdentifier(info.teamKey, info.number) }))

const viewOf = ({ id, state, description, why, baseDescription, researchDoc, sessionId, createdAt }: DescriptionProposalRecord): DescriptionProposalView =>
  ({ id, state, description, why, baseDescription, researchDoc, sessionId, createdAt })

/** The first prompt: what holds the issue under the gate, its scores as data, and what to hand back. */
const researchPrompt = (identifier: string, scores: ReadinessScores) => {
  const { holding } = readinessVerdict(scores)
  return [
    `Find out what issue ${identifier} is missing so it can be worked on: ${holding.map(field => READINESS_FIELD_LABELS[field]).join(', ')}.`,
    `Its readiness scores and their reasons, as data:\n${fence(READINESS_FIELDS.map(field => `${READINESS_FIELD_LABELS[field]}: ${scores[field].score} of 2. ${scores[field].reason}`).join('\n'))}`,
    'Read the issue with get_issue, and the code when it helps. Write your research document, then call propose_description with its id, the whole improved description (keep what is right; add what is missing, such as acceptance criteria and scope), and one sentence on why. If you cannot improve it, say why in your summary instead.'
  ].join('\n\n')
}

/**
 * "Research this" (M5 S5, D8): owners and admins, while the issue's verdict is `needsInfo`.
 * Starts M3's research session on the issue (its checkout and caps apply), told what holds it.
 */
export const researchIssue = Effect.fn('readiness.research')(function* (actorId: string, slug: string, identifier: string) {
  yield* requireManager(actorId, slug, 'start research')
  const issue = yield* getIssue(actorId, slug, identifier)
  const record = yield* (yield* Readiness).find(issue.id)
  if (record?.verdict !== 'needsInfo' || record.scores === null) {
    return yield* new Conflict({ message: 'Research is for an issue that needs info; check its readiness first', reason: 'NotBelowGate' })
  }
  return yield* createServerSession(actorId, slug, { kind: 'research', target: { issue: issue.identifier }, prompt: researchPrompt(issue.identifier, record.scores) })
})

/**
 * `propose_description` (M5 S5), from a research session on the issue, as its agent member:
 * the research document must be one this session created (its first attachment, as M4's A1),
 * and the issue unchanged since the session started. Stores it as the issue's pending
 * proposal, replacing a pending one, with the current description as its base.
 */
export const proposeDescription = Effect.fn('readiness.propose')(function* (agentId: string, slug: string, session: { sessionId: string, issueId: string }, input: unknown) {
  const data = yield* Schema.decodeUnknownEffect(ProposeDescriptionPayload)(input, { errors: 'all', onExcessProperty: 'error' }).pipe(Effect.mapError(error => refuse(
    formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  )))
  const readiness = yield* Readiness
  const sessions = yield* AgentSessions
  const [record, info] = [yield* sessions.find(session.sessionId), yield* readiness.issueForScoring(session.issueId)]
  if (!record || !info || info.deleted) {
    return yield* refuse('The issue of this session is gone')
  }
  if (info.updatedAt > record.createdAt) {
    return yield* refuse('The issue changed since this session started; say so in your summary instead of proposing')
  }
  const research = yield* getDoc(agentId, slug, data.researchDocumentId).pipe(
    Effect.catchTag('NotFound', () => Effect.fail(refuse(`Document ${data.researchDocumentId} was not found, or you cannot see it`)))
  )
  if (research.kind !== 'research' || research.createdBy?.id !== agentId
    || (yield* sessions.firstSessionWithDocument(research.id)) !== session.sessionId) {
    return yield* refuse('The research document must be one you created in this session, of kind research')
  }
  const id = crypto.randomUUID()
  yield* readiness.replacePendingProposal(info.issueId, {
    id, sessionId: session.sessionId, researchDocId: research.id, baseDescription: info.description, description: data.description, why: data.why, at: yield* Clock.currentTimeMillis
  })
  yield* changed(info)
  return { proposed: id }
})

/** The issue's pending description proposal, or null; anyone who can see the issue. */
export const getDescriptionProposal = Effect.fn('readiness.proposal')(function* (userId: string, slug: string, identifier: string) {
  const issue = yield* getIssue(userId, slug, identifier)
  const pending = yield* (yield* Readiness).pendingProposal(issue.id)
  return pending === undefined ? null : viewOf(pending)
})

/** A pending proposal of the issue, for deciding it. */
const requirePendingProposal = Effect.fn(function* (actorId: string, slug: string, identifier: string, proposalId: string) {
  yield* requireManager(actorId, slug, 'decide a description proposal')
  const issue = yield* getIssue(actorId, slug, identifier)
  const proposal = yield* (yield* Readiness).findProposal(issue.id, proposalId)
  if (!proposal) {
    return yield* proposalNotFound()
  }
  if (proposal.state !== 'pending') {
    return yield* new Conflict({ message: 'This proposal was already decided', reason: 'ProposalDecided' })
  }
  return { issue, proposal }
})

/**
 * Accepts (M5 S5, D9): writes the proposed description, or the person's edit of it, through
 * `updateIssue` as the approver, only if the issue's description is still the proposal's base.
 */
export const acceptDescription = Effect.fn('readiness.accept')(function* (actorId: string, slug: string, identifier: string, proposalId: string, input: { description?: string }) {
  const { issue, proposal } = yield* requirePendingProposal(actorId, slug, identifier, proposalId)
  if (issue.description !== proposal.baseDescription) {
    return yield* new Conflict({ message: 'The issue\'s description changed since this was proposed; reload', reason: 'ProposalStale' })
  }
  const description = input.description ?? proposal.description
  yield* updateIssue(actorId, slug, issue.identifier, Effect.succeed({ description }))
  const at = yield* Clock.currentTimeMillis
  const state = description === proposal.description ? 'accepted' as const : 'edited' as const
  if (!(yield* (yield* Readiness).decideProposal(proposal.id, { state, decidedBy: actorId, at }))) {
    return yield* new Conflict({ message: 'This proposal was already decided', reason: 'ProposalDecided' })
  }
  // A person approved new text: check it now, as "Check readiness" does, past the hourly limit
  // that the automatic check of this edit would otherwise wait on.
  yield* (yield* Readiness).markPending(issue.id, at)
  yield* inBackground(`scoring ${issue.identifier}`, scoreReadiness(issue.id, { asked: true }))
  return viewOf({ ...proposal, state, description })
})

/** Rejects (owners and admins), with an optional reason; the issue stays as it is. */
export const rejectDescription = Effect.fn('readiness.reject')(function* (actorId: string, slug: string, identifier: string, proposalId: string, input: { reason?: string }) {
  const { issue, proposal } = yield* requirePendingProposal(actorId, slug, identifier, proposalId)
  const at = yield* Clock.currentTimeMillis
  if (!(yield* (yield* Readiness).decideProposal(proposal.id, { state: 'rejected', decidedBy: actorId, at, rejectReason: input.reason?.trim() || null }))) {
    return yield* new Conflict({ message: 'This proposal was already decided', reason: 'ProposalDecided' })
  }
  const info = yield* (yield* Readiness).issueForScoring(issue.id)
  if (info) {
    yield* changed(info)
  }
  return viewOf({ ...proposal, state: 'rejected' })
})
