import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { Invalid } from '#layers/core/shared/errors'
import { IdeaTools } from '../domain/ports'
import { answer, load, McpUser, optional, text, tool } from './tooling'
import type { McpToolServices } from './server'

// The idea tools (M4 S2, D2). Their use-cases live in the ideas layer, behind the
// `IdeaTools` port, so the agents layer never imports ideas.

/** The lines of the server instructions about ideas. */
export const IDEAS_INSTRUCTIONS = `capture_idea stores a short note with links as an idea; knbun then evaluates it on its own. Use it only when the person asks you to keep an idea.`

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
  })
)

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
    }).pipe(Effect.provide(services)))
  }
}))
