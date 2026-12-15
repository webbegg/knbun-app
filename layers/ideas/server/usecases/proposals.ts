import { Clock, Effect, Schema, SchemaIssue } from 'effect'
import { Conflict, Invalid } from '#layers/core/shared/errors'
import { getProject } from '#layers/projects/server/usecases/projects'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { getDoc } from '#layers/docs/server/usecases/docs'
import { AgentSessions } from '#layers/agents/server/domain/ports'
import { attachSessionArtifact } from '#layers/agents/server/usecases/sessions'
import { IDEA_SEARCH_MAX } from '../../shared/domain'
import { enrichTargetProblem, ReviseProposalPayload, SettleProposalPayload, SubmitProposalsPayload } from '../../shared/proposals'
import type { ProposalInput, ProposalPayload } from '../../shared/proposals'
import { Ideas } from '../domain/ports'
import type { IdeaStart, NewMessage, NewProposal } from '../domain/ports'
import { announceIdea, requireMember } from './common'

/** How many ideas `search_ideas` returns, at most. */
export const IDEA_SEARCH_RESULTS_MAX = 20

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** The tool's arguments under S5's schema: unknown fields (a score) are refused, every problem listed as `path: message`. */
const decodeSubmission = (input: unknown) =>
  Schema.decodeUnknownEffect(SubmitProposalsPayload)(input, { errors: 'all', onExcessProperty: 'error' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

const refuse = (message: string) => new Invalid({ message })

/** A project in the workspace that the acting agent member sees. */
const requireProject = Effect.fn(function* (agentId: string, slug: string, projectId: string) {
  return yield* getProject(agentId, slug, projectId).pipe(
    Effect.catchTag('NotFound', () => Effect.fail(refuse(`Project ${projectId} was not found, or you cannot see it`)))
  )
})

/**
 * Checks one proposal against the workspace as the agent member sees it (S5): its projects,
 * teams and documents exist and are visible, an enriched document belongs to its project; and
 * returns what is stored: an enriched existing document's current `version` as its base.
 */
const validate = Effect.fn('ideas.validateProposal')(function* (agentId: string, slug: string, proposal: ProposalInput) {
  const stored = (payload: ProposalPayload): NewProposal => ({
    id: crypto.randomUUID(), kind: proposal.kind, why: proposal.why, changes: proposal.changes, axes: proposal.axes, payload
  })
  switch (proposal.kind) {
    case 'enrich_project': {
      const { projectId, documents } = proposal.payload
      yield* requireProject(agentId, slug, projectId)
      const withBases = []
      for (const document of documents) {
        if (document.documentId === null) {
          withBases.push({ ...document, baseVersion: null })
          continue
        }
        const existing = yield* getDoc(agentId, slug, document.documentId).pipe(
          Effect.catchTag('NotFound', () => Effect.fail(refuse(`Document ${document.documentId} was not found, or you cannot see it`)))
        )
        if (existing.projectId !== projectId) {
          return yield* refuse(`Document ${document.documentId} does not belong to project ${projectId}`)
        }
        const problem = enrichTargetProblem(existing, document.kind)
        if (problem !== null) {
          return yield* refuse(problem)
        }
        withBases.push({ ...document, baseVersion: existing.version })
      }
      return stored({ projectId, documents: withBases })
    }
    case 'create_issues': {
      yield* requireProject(agentId, slug, proposal.payload.projectId)
      const team = (yield* getWorkspaceShell(agentId, slug)).teams.find(t => t.key.toLowerCase() === proposal.payload.teamKey.toLowerCase())
      if (!team) {
        return yield* refuse(`Team ${proposal.payload.teamKey} was not found, or you are not in it`)
      }
      return stored({ ...proposal.payload, teamKey: team.key })
    }
    case 'new_project':
    case 'discard':
      return stored(proposal.payload)
  }
})

/**
 * `submit_proposals` (M4 S5, D12), called by an idea's evaluation session acting as `agentId`:
 * validates the arguments, the research document (a workspace-level `research` document the
 * agent created after the session started, attached to the session if it is not yet) and each
 * proposal; then stores them as `pending` with the idea's current round, sets the idea's
 * `answer` and `research_doc_id` and moves it to `proposed`. Refused unless the idea is still
 * `evaluating`, so a second submission is.
 */
export const submitProposals = Effect.fn('ideas.submitProposals')(function* (agentId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) {
  const data = yield* decodeSubmission(input)
  const { workspace } = yield* requireMember(agentId, slug)
  const ideas = yield* Ideas
  const sessions = yield* AgentSessions
  const record = yield* sessions.find(session.sessionId)
  const idea = yield* ideas.startInfo(session.ideaId)
  if (!record || record.kind !== 'evaluation' || record.targetIdeaId !== session.ideaId || !idea || idea.workspaceId !== workspace.id) {
    return yield* refuse('submit_proposals is only available inside an idea\'s evaluation session')
  }
  if (idea.state !== 'evaluating') {
    return yield* new Conflict({ message: 'This idea already has proposals, or its evaluation is not running; nothing was stored', reason: 'ProposalsSubmitted' })
  }

  const research = yield* getDoc(agentId, slug, data.researchDocumentId).pipe(
    Effect.catchTag('NotFound', () => Effect.fail(refuse(`Document ${data.researchDocumentId} was not found, or you cannot see it`)))
  )
  if (research.kind !== 'research' || research.projectId !== null) {
    return yield* refuse('The research document must be a workspace-level document of kind research')
  }
  if (research.createdBy?.id !== agentId || research.createdAt < record.createdAt) {
    return yield* refuse('The research document must be one you created in this evaluation')
  }
  const proposals: NewProposal[] = []
  for (const proposal of data.proposals) {
    proposals.push(yield* validate(agentId, slug, proposal))
  }

  if (!(yield* sessions.artifacts(session.sessionId)).some(a => a.documentId === research.id)) {
    yield* attachSessionArtifact(session.sessionId, agentId, slug, { kind: 'document', document: research.id, title: research.title })
  }
  const at = yield* Clock.currentTimeMillis
  if (!(yield* ideas.submitProposals(session.ideaId, { sessionId: session.sessionId, answer: data.answer, researchDocId: research.id, proposals, at }))) {
    return yield* new Conflict({ message: 'This idea already has proposals, or its evaluation is not running; nothing was stored', reason: 'ProposalsSubmitted' })
  }
  yield* announceIdea(workspace.id, session.ideaId)
  return { submitted: proposals.length, state: 'proposed' }
})

/** The tool's arguments under a schema: unknown fields refused, every problem listed as `path: message`. */
const decodeWith = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input, { errors: 'all', onExcessProperty: 'error' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

/** The idea of the calling evaluation session, as `agentId` (the idea tools' scope: own idea, S9). */
const requireEvaluationIdea = Effect.fn(function* (agentId: string, slug: string, session: { sessionId: string, ideaId: string }, tool: string) {
  const { workspace } = yield* requireMember(agentId, slug)
  const record = yield* (yield* AgentSessions).find(session.sessionId)
  const idea = yield* (yield* Ideas).startInfo(session.ideaId)
  if (!record || record.kind !== 'evaluation' || record.targetIdeaId !== session.ideaId || !idea || idea.workspaceId !== workspace.id) {
    return yield* refuse(`${tool} is only available inside an idea's evaluation session`)
  }
  return { workspace, idea }
})

/**
 * A proposal of the idea that the reply tools may touch: in its current round and pending, and
 * the one a person's reply is being answered on (S9, D18: a reply revises or settles only the
 * proposal it was written on, so a run with no reply behind it changes nothing).
 */
const requireRevisable = Effect.fn(function* (idea: IdeaStart, proposalId: string) {
  const proposal = yield* (yield* Ideas).findProposal(idea.id, proposalId)
  if (!proposal) {
    return yield* refuse(`Proposal ${proposalId} was not found in this idea`)
  }
  if (proposal.round !== idea.round) {
    return yield* refuse(`Proposal ${proposalId} is not in the idea's current round`)
  }
  if (proposal.state !== 'pending') {
    return yield* refuse(`Proposal ${proposalId} is not pending: it was already decided`)
  }
  if (idea.replyingProposalId !== proposal.id) {
    return yield* refuse(`Proposal ${proposalId} can only be revised or settled while a person's reply about it is being answered`)
  }
  return proposal
})

const agentMessage = (agentId: string, body: string, at: number): NewMessage => ({ id: crypto.randomUUID(), authorKind: 'agent', authorId: agentId, body, at })

/**
 * `revise_proposal` (M4 S9), called by an idea's evaluation session as `agentId`: replaces a
 * pending proposal of the idea's current round, in place, with the revised one (S5's schema,
 * the same kind, checked as a submission is), keeps the previous version, brings it back from
 * aside, and adds the agent's note to its thread. A tool error for anything else.
 */
export const reviseProposal = Effect.fn('ideas.reviseProposal')(function* (agentId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) {
  const data = yield* decodeWith(ReviseProposalPayload, input)
  const { workspace, idea } = yield* requireEvaluationIdea(agentId, slug, session, 'revise_proposal')
  const proposal = yield* requireRevisable(idea, data.proposalId)
  if (data.proposal.kind !== proposal.kind) {
    return yield* refuse(`A revision keeps the proposal's kind (${proposal.kind}); a new direction is a new evaluation, so settle this one with a note instead`)
  }
  const revised = yield* validate(agentId, slug, data.proposal)
  const note = agentMessage(agentId, data.note, yield* Clock.currentTimeMillis)
  if (!(yield* (yield* Ideas).reviseProposal(idea.id, proposal.id, { why: revised.why, changes: revised.changes, axes: revised.axes, payload: revised.payload, at: note.at, note }))) {
    return yield* refuse(`Proposal ${proposal.id} is not pending any more`)
  }
  yield* announceIdea(workspace.id, idea.id)
  return { revised: proposal.id }
})

/**
 * `settle_proposal` (M4 S9): answers a reply without changing the proposal. The note joins its
 * thread. Refused for a proposal that is not pending or not in the idea's current round.
 */
export const settleProposal = Effect.fn('ideas.settleProposal')(function* (agentId: string, slug: string, session: { sessionId: string, ideaId: string }, input: unknown) {
  const data = yield* decodeWith(SettleProposalPayload, input)
  const { workspace, idea } = yield* requireEvaluationIdea(agentId, slug, session, 'settle_proposal')
  const proposal = yield* requireRevisable(idea, data.proposalId)
  if (!(yield* (yield* Ideas).settleProposal(idea.id, proposal.id, agentMessage(agentId, data.note, yield* Clock.currentTimeMillis)))) {
    return yield* refuse(`Proposal ${proposal.id} is not pending any more`)
  }
  yield* announceIdea(workspace.id, idea.id)
  return { settled: proposal.id, result: 'settled by your reply' }
})

/** `search_ideas`: titles, states and answers of the workspace's ideas matching `query`, newest first, at most 20. */
export const searchIdeas = Effect.fn('ideas.search')(function* (userId: string, slug: string, query: string) {
  const { workspace } = yield* requireMember(userId, slug)
  const q = query.trim()
  if (q.length > IDEA_SEARCH_MAX) {
    return yield* refuse(`Search for at most ${IDEA_SEARCH_MAX} characters`)
  }
  const found = yield* (yield* Ideas).list(workspace.id, q === '' ? {} : { q }, IDEA_SEARCH_RESULTS_MAX)
  return found.map(({ id, title, state, answer }) => ({ id, title, state, answer }))
})
