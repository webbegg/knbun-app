import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { Invalid } from '#layers/core/shared/errors'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import { AGENT_ACTIVITY_KINDS, ARTIFACT_KINDS, SESSION_OUTCOMES } from '../../shared/sessions'
import type { SessionTool } from '../../shared/sessions'
import { AgentSessions, EvaluationHooks } from '../domain/ports'
import { briefingFor } from '../usecases/briefing'
import type { BriefingTarget } from '../usecases/briefing'
import { attachSessionArtifact, completeSession, ownSession, postSessionActivity } from '../usecases/sessions'
import { answer, load, McpUser, optional, text, tool } from './tooling'
import type { McpToolServices } from './server'

// The tools of an agent session (M2 S4): only a session token can use them, and only on its
// own session. The handler has already recorded the call (S3).

/** The lines of the server instructions about sessions. */
export const SESSION_INSTRUCTIONS = `If you were started with a knbun session, call get_session_context first: it is your briefing. Report as you go with post_session_activity (an elicitation asks the person, who answers you in your own tool), attach_artifact for each PR, issue or document you make, and complete_session with a short summary when you are done.`

const TOOL_NAMES: Record<SessionTool, string> = { 'claude-code': 'Claude Code', 'codex': 'Codex', 'knbun': 'knbun' }

export const SessionTools = Toolkit.make(
  tool('get_session_context', {
    title: 'Session context',
    description: 'Your session: who opened it, for what, and the briefing for its target. Call it first when you were started with a knbun session.',
    readOnly: true
  }),
  tool('post_session_activity', {
    title: 'Report session activity',
    description: 'Tells the people watching your session what you are doing: a thought, an action, a response, an error, or an elicitation when you need the person (they answer you where you run; the session shows as needing input until your next activity).',
    parameters: Schema.Struct({
      // Never `prompt`: that is a person's message (M3 S4).
      kind: Schema.Literals(AGENT_ACTIVITY_KINDS).annotate({ description: `One of: ${AGENT_ACTIVITY_KINDS.join(', ')}` }),
      body: text('Markdown, at most 4000 characters')
    })
  }),
  tool('attach_artifact', {
    title: 'Attach a session artifact',
    description: 'Records something your session produced: a PR or link (an https URL), an issue (its identifier) or a document (its id).',
    parameters: Schema.Struct({
      kind: Schema.Literals(ARTIFACT_KINDS).annotate({ description: `One of: ${ARTIFACT_KINDS.join(', ')}` }),
      url: optional(text('For pr and link: an https URL')),
      issue: optional(text('For issue: e.g. "AR-12"')),
      document: optional(text('For document: its id')),
      title: optional(text('A short title'))
    })
  }),
  tool('complete_session', {
    title: 'Complete the session',
    description: 'Ends your session with a short summary of what you did (and what is left). Your session token stops working.',
    parameters: Schema.Struct({
      summary: text('Markdown, at most 4000 characters'),
      outcome: optional(Schema.Literals(SESSION_OUTCOMES).annotate({ description: 'success (default) or failed' }))
    })
  })
)

export const SessionToolsLive = SessionTools.toLayer(Effect.gen(function* () {
  const services = yield* Effect.context<McpToolServices>()
  // MCP clients have no tab, so their changes reach every open stream (origin null).
  const runtime = liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  const inSession = <A, E>(use: (user: { userId: string, sessionId: string }) => Effect.Effect<A, E, Layer.Success<typeof runtime>>) =>
    answer(Effect.gen(function* () {
      const { userId, sessionId } = yield* McpUser
      if (sessionId === null) {
        return yield* new Invalid({ message: 'This tool needs a session token: open a session for this work in knbun' })
      }
      return yield* use({ userId, sessionId })
    }).pipe(Effect.provide(runtime)))

  return {
    get_session_context: () => inSession(({ userId, sessionId }) => Effect.gen(function* () {
      const { slug } = yield* load(userId)
      const session = yield* ownSession(sessionId)
      const header = `Session ${session.id}: ${session.state}, opened by ${session.createdBy?.name ?? 'a former member'} for ${session.targetLabel}, in ${TOOL_NAMES[session.tool]}.`
      if (session.targetKind === 'idea') {
        // An idea's evaluation (M4 S4): the ideas layer renders its briefing.
        const ideaId = (yield* (yield* AgentSessions).find(sessionId))?.targetIdeaId ?? null
        const briefing = ideaId === null ? null : yield* (yield* EvaluationHooks).ideaBriefing(ideaId, { agentId: userId, slug })
        return briefing === null ? `${header}\n\nThe idea was deleted. Ask the person what to do (post_session_activity with an elicitation).` : `${header}\n\n${briefing}`
      }
      const target: BriefingTarget | null = session.targetKind === 'issue'
        ? session.issue === null ? null : { issue: session.issue }
        : session.projectId === null ? null : { projectId: session.projectId }
      if (target === null) {
        return `${header}\n\nThe target was deleted. Ask the person what to do (post_session_activity with an elicitation).`
      }
      const briefing = yield* briefingFor(userId, slug, target, { sessionId }).pipe(
        Effect.catchTag('NotFound', error => error.message.endsWith('is in the trash') ? Effect.succeed(null) : Effect.fail(error))
      )
      return briefing === null
        ? `${header}\n\nThe target is in the trash. Ask the person what to do (post_session_activity with an elicitation).`
        : `${header}\n\n${briefing}`
    })),

    post_session_activity: ({ kind, body }) => inSession(({ sessionId }) => Effect.map(
      postSessionActivity(sessionId, { kind, body }),
      ({ state }) => ({ recorded: kind, state })
    )),

    attach_artifact: args => inSession(({ userId, sessionId }) => Effect.gen(function* () {
      const { slug } = yield* load(userId)
      return yield* attachSessionArtifact(sessionId, userId, slug, args)
    })),

    complete_session: ({ summary, outcome }) => inSession(({ sessionId }) => Effect.as(
      completeSession(sessionId, { summary, outcome }),
      { completed: true, outcome: outcome ?? 'success' }
    ))
  }
}))
