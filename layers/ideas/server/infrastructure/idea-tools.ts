import { Effect, Layer, Schema, SchemaIssue } from 'effect'
import { Invalid } from '#layers/core/shared/errors'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import type { Workspaces } from '#layers/workspace/server/domain/ports'
import { IdeaTools } from '#layers/agents/server/domain/ports'
import { CaptureIdeaPayload } from '../../shared/domain'
import type { Ideas } from '../domain/ports'
import { captureIdea } from '../usecases/ideas'

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** Validates as the API does; an invalid input fails listing each problem as `path: message`. */
const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(input, { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

/**
 * The `IdeaTools` port the agents layer's MCP tools call (D2). MCP clients have no tab, so
 * their changes reach every open stream (origin null).
 */
export const IdeaToolsLive = Layer.effect(IdeaTools, Effect.gen(function* () {
  const services = yield* Effect.context<Ideas | Workspaces | Events>()
  const runtime = liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  return IdeaTools.of({
    capture: (userId, slug, input) => Effect.gen(function* () {
      // An MCP capture has no device to resend from, so every call is its own capture.
      const data = yield* decode(CaptureIdeaPayload, { ...input, clientKey: crypto.randomUUID() })
      const { idea } = yield* captureIdea(userId, slug, data)
      return { id: idea.id, title: idea.title, state: idea.state, references: idea.references.map(({ url, kind }) => ({ url, kind })) }
    }).pipe(Effect.provide(runtime))
  })
}))
