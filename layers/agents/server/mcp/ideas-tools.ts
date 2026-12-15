import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { Invalid } from '#layers/core/shared/errors'
import { AgentSessions, IdeaTools } from '../domain/ports'
import { answer, load, McpUser, optional, text, tool } from './tooling'
import type { McpToolServices } from './server'

// The idea tools (M4 S2, D2). Their use-cases live in the ideas layer, behind the
// `IdeaTools` port, so the agents layer never imports ideas.

/** The lines of the server instructions about ideas. */
export const IDEAS_INSTRUCTIONS = `capture_idea stores a short note with links as an idea; knbun then evaluates it on its own. Use it only when the person asks you to keep an idea. search_ideas, submit_proposals, revise_proposal and settle_proposal work only inside an idea's evaluation session.`

export const IdeasTools = Toolkit.make(
  tool('capture_idea', {
    title: 'Capture an idea',
    description: 'Stores an idea: a short note (its first line is the title) plus up to 10 links (videos, podcasts, articles, repos). URLs in the note become links too. knbun evaluates it against the active projects and proposes what to do. Not available inside a knbun session.',
    parameters: Schema.Struct({
      note: text('Plain text, at most 4000 characters; the first line is the title'),
      references: optional(Schema.Array(Schema.Struct({
        url: text('An http or https URL'),
        title: optional(text('A short title'))
      })).annotate({ description: 'Links the idea is about, at most 10' }))
    })
  }),
  tool('search_ideas', {
    title: 'Search ideas',
    description: 'Ideas of the workspace whose title, note or links contain the query (at most 100 characters; empty lists the newest), archived ones included: each with its id, title, state and the research\'s one-sentence answer, at most 20. Only inside an idea\'s evaluation session.',
    parameters: Schema.Struct({ query: text('Words to look for') }),
    readOnly: true
  }),
  tool('submit_proposals', {
    title: 'Submit the evaluation\'s proposals',
    description: [
      'Ends your evaluation: stores 1 to 5 proposals for the person to decide (at most one discard) and the research\'s answer. Only inside an idea\'s evaluation session, once.',
      'researchDocumentId: the research document you wrote with create_doc in this evaluation (workspace level, kind research); create_doc attached it to your session. answer: one sentence, at most 300 characters.',
      'Each proposal: { kind, why (one sentence, 1-300 characters), changes (1-6 strings of at most 200 characters), axes: { fit, evidence, effort, reversibility }, payload }. Each axis is { level: "low" | "medium" | "high", reason (1-200 characters) }. Give no score or total, and no other field.',
      'kind and payload: enrich_project { projectId, documents: 1-3 x { documentId (an existing document of that project, never a guidance one, or null for a new one), title, kind (spec | decision | note | research; an existing document keeps its own), body (Markdown, at most 50000 characters) } }; create_issues { projectId, teamKey, issues: 1-10 x { title (1-200), description (at most 10000) } }; new_project { name (1-100), description (at most 500), pitch (Markdown, at most 50000) }; discard { reason (1-500) }. A project is a name\'s id from the briefing or get_workspace\'s project; a team is its key.'
    ].join('\n'),
    parameters: Schema.Struct({
      researchDocumentId: text('The id of your research document'),
      answer: text('The research\'s one-sentence answer'),
      proposals: Schema.Array(Schema.Unknown).annotate({ description: 'The proposals, as described above' })
    })
  }),
  tool('revise_proposal', {
    title: 'Revise a proposal after a reply',
    description: [
      'Answers a person\'s reply to one of your proposals by changing it: replaces the proposal in place with a revised one and keeps the previous version. Only inside an idea\'s evaluation session, for a pending proposal of the current evaluation.',
      'proposalId: the proposal the reply is about (named in the reply). note: what you changed and why, at most 2000 characters; the person reads it under the proposal. proposal: the whole revised proposal, in submit_proposals\' shape (same kind, why, changes, axes, payload), with no score or total.',
      'A reply never creates a new proposal; if the person wants a new direction, say so in a note with settle_proposal.'
    ].join('\n'),
    parameters: Schema.Struct({
      proposalId: text('The id of the proposal the reply is about'),
      note: text('What you changed and why'),
      proposal: Schema.Unknown.annotate({ description: 'The whole revised proposal: { kind, why, changes, axes, payload }' })
    })
  }),
  tool('settle_proposal', {
    title: 'Settle a proposal after a reply',
    description: 'Answers a person\'s reply to one of your proposals without changing it: your note, at most 2000 characters, appears under the proposal. Use it when the proposal already covers what they asked, or the reply needs no change. Only inside an idea\'s evaluation session, for a pending proposal of the current evaluation.',
    parameters: Schema.Struct({
      proposalId: text('The id of the proposal the reply is about'),
      note: text('Why no change is needed')
    })
  })
)

/**
 * The idea tools' caller: the evaluation session of an idea, acting as its agent member.
 * Any other token (no session, or a session of another kind, or one that belongs to another
 * member) is refused, so a chat or a research session can never submit or search.
 */
const evaluationOf = Effect.fn('mcp.evaluationOf')(function* (tool: string) {
  const { userId, sessionId } = yield* McpUser
  const refusal = new Invalid({ message: `${tool} is only available inside an idea's evaluation session` })
  if (sessionId === null) {
    return yield* refusal
  }
  const session = yield* (yield* AgentSessions).find(sessionId)
  if (!session || session.kind !== 'evaluation' || session.targetKind !== 'idea' || session.targetIdeaId === null || session.agent.id !== userId) {
    return yield* refusal
  }
  const { slug } = yield* load(userId)
  return { userId, slug, sessionId, ideaId: session.targetIdeaId }
})

export const IdeasToolsLive = IdeasTools.toLayer(Effect.gen(function* () {
  const services = Layer.succeedContext(yield* Effect.context<McpToolServices>())
  return {
    // Refused for any session-bound token, external or server: an agent fed web pages must
    // not create ideas that start more runs (S2, D6).
    capture_idea: ({ note, references }) => answer(Effect.gen(function* () {
      const { userId, sessionId } = yield* McpUser
      if (sessionId !== null) {
        return yield* new Invalid({ message: 'capture_idea is not available inside a knbun session' })
      }
      const { slug } = yield* load(userId)
      const ideas = yield* IdeaTools
      return yield* ideas.capture(userId, slug, { note, ...references !== undefined && { references } })
    }).pipe(Effect.provide(services))),

    search_ideas: ({ query }) => answer(Effect.gen(function* () {
      const { userId, slug } = yield* evaluationOf('search_ideas')
      return yield* (yield* IdeaTools).search(userId, slug, query)
    }).pipe(Effect.provide(services))),

    submit_proposals: args => answer(Effect.gen(function* () {
      const { userId, slug, sessionId, ideaId } = yield* evaluationOf('submit_proposals')
      return yield* (yield* IdeaTools).submitProposals(userId, slug, { sessionId, ideaId }, args)
    }).pipe(Effect.provide(services))),

    revise_proposal: args => answer(Effect.gen(function* () {
      const { userId, slug, sessionId, ideaId } = yield* evaluationOf('revise_proposal')
      return yield* (yield* IdeaTools).reviseProposal(userId, slug, { sessionId, ideaId }, args)
    }).pipe(Effect.provide(services))),

    settle_proposal: args => answer(Effect.gen(function* () {
      const { userId, slug, sessionId, ideaId } = yield* evaluationOf('settle_proposal')
      return yield* (yield* IdeaTools).settleProposal(userId, slug, { sessionId, ideaId }, args)
    }).pipe(Effect.provide(services)))
  }
}))
