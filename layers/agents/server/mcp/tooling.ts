import { Cause, Context, Effect, Schema, SchemaIssue } from 'effect'
import { Tool } from 'effect/ai'
import { Invalid, isDomainFailure } from '#layers/core/shared/errors'
import { withoutUndefined } from '#layers/issues/shared/domain'
import { getWorkspaceShell, listMyWorkspaces } from '#layers/workspace/server/usecases/workspace'
import { createVocabulary } from './vocabulary'

// What every MCP toolkit shares: who the tools act as, how they fail and answer, and how
// they read the caller's workspace.

/**
 * The agent (or person) whose bearer token is on the current MCP request. Every tool acts
 * as them. Provided per request by `makeMcpHandler`, never captured by a session.
 * `sessionId` is the agent session a session token is bound to (M2 S3), else null.
 */
export class McpUser extends Context.Service<McpUser, { readonly userId: string, readonly sessionId: string | null }>()('knbun/agents/McpUser') {}

/** A tool's expected failure: its message is the `isError` result the model reads. */
export class ToolFailure extends Schema.TaggedError<ToolFailure>()('ToolFailure', { message: Schema.String }) {}

const formatIssues = SchemaIssue.makeFormatterStandardSchemaV1()

/** Validates `input` as the API does; an invalid one fails listing each problem as `path: message`. */
export const decode = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Schema.decodeUnknownEffect(schema)(withoutUndefined(input), { errors: 'all' }).pipe(Effect.mapError(error => new Invalid({
    message: formatIssues(error.issue).issues.map(({ path, message }) => `${(path ?? []).map(String).join('.') || 'input'}: ${message}`).join('; ')
  })))

/**
 * Runs a tool: its value as pretty-printed JSON text (a string as is). Expected failures,
 * typed or thrown by the vocabulary, become answers the model can act on; anything else is
 * logged and stays opaque.
 */
export const answer = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, ToolFailure, R> => effect.pipe(
  Effect.map(value => typeof value === 'string' ? value : JSON.stringify(value, null, 2)),
  Effect.catchCause((cause) => {
    const error = Cause.squash(cause)
    if (isDomainFailure(error)) {
      return Effect.fail(new ToolFailure({ message: error.message }))
    }
    return Effect.logError('[mcp] tool failed', cause).pipe(Effect.andThen(Effect.fail(new ToolFailure({ message: 'Internal error' }))))
  })
)

export const text = (description: string) => Schema.String.annotate({ description })
export const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

/** A tool acting as the request's McpUser, answering text or a ToolFailure. */
export const tool = <const Name extends string, P extends Schema.Top = typeof Tool.EmptyParams>(name: Name, options: {
  title: string
  description: string
  parameters?: P
  readOnly?: boolean
  destructive?: boolean
  idempotent?: boolean
}) => {
  const made = Tool.make(name, {
    description: options.description,
    parameters: options.parameters ?? Tool.EmptyParams as unknown as P,
    success: Schema.String,
    failure: ToolFailure,
    dependencies: [McpUser]
  }).annotate(Tool.Title, options.title)
  // Unset hints keep MCP's defaults (and Effect's): not read-only, destructive, not idempotent.
  const readOnly = options.readOnly ? made.annotate(Tool.Readonly, true) : made
  const destructive = options.destructive ? readOnly.annotate(Tool.Destructive, true) : readOnly
  return options.idempotent ? destructive.annotate(Tool.Idempotent, true) : destructive
}

/** The caller's workspace, and the names in it. Read per call, so renames and new members show up at once. */
export const load = Effect.fn('mcp.load')(function* (userId: string) {
  const [first, ...others] = yield* listMyWorkspaces(userId)
  if (!first) {
    return yield* new Invalid({ message: 'You are not a member of any workspace' })
  }
  if (others.length > 0) {
    return yield* new Invalid({ message: 'This token belongs to a member of several workspaces; agents must belong to exactly one' })
  }
  const shell = yield* getWorkspaceShell(userId, first.slug)
  return { shell, vocab: createVocabulary(shell, userId), slug: first.slug }
})
