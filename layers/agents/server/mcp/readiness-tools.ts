import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { Invalid } from '#layers/core/shared/errors'
import { AgentSessions, ReadinessTools as ReadinessToolsPort } from '../domain/ports'
import { answer, load, McpUser, text, tool } from './tooling'
import type { McpToolServices } from './server'

// The readiness tool (M5 S5). Its use-case lives in the readiness layer, behind the
// `ReadinessTools` port, so the agents layer never imports readiness.

/** The line of the server instructions about readiness. */
export const READINESS_INSTRUCTIONS = 'propose_description works only inside a research session on an issue: it proposes a better description, which a person accepts or rejects.'

export const ReadinessTools = Toolkit.make(
  tool('propose_description', {
    title: 'Propose an issue description',
    description: [
      'Proposes a new description for the issue this research session is about. Nothing changes until a person accepts it. Only inside a research session on an issue; a newer proposal replaces a pending one.',
      'researchDocumentId: the research document you wrote with create_doc in this session (create_doc attached it). description: the whole new description in Markdown, at most 10000 characters, keeping what was right. why: one sentence, at most 300 characters, on what it adds.',
      'Refused if the issue changed since this session started: then say so in your summary instead.'
    ].join('\n'),
    parameters: Schema.Struct({
      researchDocumentId: text('The id of your research document'),
      description: text('The whole proposed description, in Markdown'),
      why: text('What it adds, in one sentence')
    })
  })
)

/** The tool's caller: a research session on an issue, acting as its agent member. Anything else is refused. */
const researchOf = Effect.fn('mcp.researchOf')(function* () {
  const { userId, sessionId } = yield* McpUser
  const refusal = new Invalid({ message: 'propose_description is only available inside a research session on an issue' })
  if (sessionId === null) {
    return yield* refusal
  }
  const session = yield* (yield* AgentSessions).find(sessionId)
  if (!session || session.kind !== 'research' || session.targetKind !== 'issue' || session.targetIssueId === null || session.agent.id !== userId) {
    return yield* refusal
  }
  const { slug } = yield* load(userId)
  return { userId, slug, sessionId, issueId: session.targetIssueId }
})

export const ReadinessToolsLive = ReadinessTools.toLayer(Effect.gen(function* () {
  const services = Layer.succeedContext(yield* Effect.context<McpToolServices>())
  return {
    propose_description: args => answer(Effect.gen(function* () {
      const { userId, slug, sessionId, issueId } = yield* researchOf()
      return yield* (yield* ReadinessToolsPort).proposeDescription(userId, slug, { sessionId, issueId }, args)
    }).pipe(Effect.provide(services)))
  }
}))
