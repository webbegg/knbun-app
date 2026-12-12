import { Duration, Effect, Queue, Schedule, Stream } from 'effect'
import type { Context } from 'effect'
import { HttpServerResponse } from 'effect/http'
import type { Events } from './service'

type Message = Record<string, unknown>

export const HEARTBEAT = Duration.seconds(25)

/** One server-sent event, framed as h3's event streams were (`data:` lines, a blank line after). */
const frame = (message: { event?: string, data: string }) =>
  `${message.event ? `event: ${message.event}\n` : ''}${message.data.split(/\r\n|\r|\n/).map(line => `data: ${line}\n`).join('')}\n`

/**
 * Every message published to `topics`, shaped for this connection by `forClient` (null drops
 * it), as server-sent events, until anything is published to `revokedTopic` (the client lost
 * access) or the client goes away (the subscriptions end with the stream). A `ping` event
 * (ignored by EventSource) every 25 seconds keeps proxies from closing an idle connection.
 *
 * The subscriptions start when the stream starts, after the caller checked access; a revoke
 * in between would go unheard, so once listening `stillAllowed` checks again (false ends
 * the stream at once). Changes in that gap are not replayed: clients resync on open.
 */
export function topicEvents<R>(
  events: Context.Service.Shape<typeof Events>,
  { topics, revokedTopic }: { topics: readonly string[], revokedTopic: string },
  forClient: (message: Message) => unknown,
  stillAllowed: Effect.Effect<boolean, never, R>
): Stream.Stream<string, never, R> {
  return Stream.unwrap(Effect.gen(function* () {
    const revoked = yield* events.listen([revokedTopic])
    const incoming = yield* events.listen(topics)
    if (!(yield* stillAllowed)) {
      return Stream.empty
    }
    const changes = Stream.fromQueue(incoming).pipe(
      Stream.map(forClient),
      Stream.filter(outgoing => outgoing !== null),
      Stream.map(outgoing => frame({ data: JSON.stringify(outgoing) }))
    )
    const pings = Stream.fromSchedule(Schedule.spaced(HEARTBEAT)).pipe(Stream.map(() => frame({ event: 'ping', data: '' })))
    return Stream.merge(changes, pings).pipe(Stream.interruptWhen(Queue.take(revoked)))
  }))
}

/** The response for an event stream, with the headers h3's event streams sent. */
export const eventStreamResponse = (stream: Stream.Stream<string>) => HttpServerResponse.stream(
  Stream.encodeText(stream),
  {
    contentType: 'text/event-stream',
    headers: {
      'cache-control': 'private, no-cache, no-store, no-transform, must-revalidate, max-age=0',
      'x-accel-buffering': 'no',
      'connection': 'keep-alive'
    }
  }
)
