import type { H3Event } from 'h3'
import { createEventBus } from '#layers/core/server/realtime/bus'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { requestOriginOf } from '#layers/core/server/http/origin'

type Message = Record<string, unknown>

let bus: EventBus<Message> | undefined

/** The process-wide event bus. Features publish domain changes to topics they define. */
export function useEventBus(): EventBus<Message> {
  bus ??= createEventBus<Message>({ onError: error => console.error('[realtime] listener failed', error) })
  return bus
}

/** The tab that sent the request, if it said so with a well-formed id (header, or `?client=` for EventSource). */
export function requestOrigin(event: H3Event): string | null {
  return requestOriginOf(event)
}

// The live-update stream is an Effect Stream now: see core/server/realtime/sse.ts.
