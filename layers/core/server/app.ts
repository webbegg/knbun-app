import { Layer, ManagedRuntime } from 'effect'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import { Db } from '#layers/core/server/db/service'
import type { Db as Database } from '#layers/core/server/db/client'
import { Mail } from '#layers/core/server/mail/service'
import type { Mailer } from '#layers/core/server/mail/mailer'
import { Events } from '#layers/core/server/realtime/service'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { RateLimiters, RequestIp } from '#layers/core/server/http/request-context'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'
import { makeApiHandler } from '#layers/core/server/http/handler'
import type { ApiHandler } from '#layers/core/server/http/handler'
import { SessionConfig } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'
import { SessionStore } from '#layers/auth/server/session/session'
import { PasswordHasher } from '#layers/auth/server/session/hasher'
import { AuthenticationLive } from '#layers/auth/server/http/authentication'
import { SessionHandlers } from '#layers/auth/server/http/session'
import { WorkspacesHandlers } from '#layers/workspace/server/http/workspaces'
import { WorkspacesLive } from '#layers/workspace/server/infrastructure/workspaces-layer'

/** What the app is built from: the live values in Nitro, test doubles in tests. */
export interface AppDeps {
  db: { open: () => Database, ready: () => Promise<void> }
  mailer: Mailer
  bus: EventBus<Record<string, unknown>>
  rateLimiter: (name: string, options: { max: number, windowMs: number }) => RateLimiter
  trustProxy: boolean
  session: SessionSettings
}

/** Every service the use-cases and handlers need: the domains' ports over the core services. */
export function makeAppLayer(deps: AppDeps) {
  return WorkspacesLive.pipe(Layer.provideMerge(coreLayer(deps)))
}

function coreLayer(deps: AppDeps) {
  return Layer.mergeAll(
    Db.layerFrom(deps.db.open, deps.db.ready),
    Mail.layerFrom(deps.mailer),
    Events.layerFrom(deps.bus),
    RequestIp.layer({ trustProxy: deps.trustProxy }),
    RateLimiters.layerFrom(deps.rateLimiter),
    PasswordHasher.layer,
    SessionStore.layer.pipe(Layer.provideMerge(SessionConfig.layer(deps.session)))
  )
}

export interface App {
  /** For Nitro-side callers (plugins, jobs) that run Effect code. */
  runtime: ManagedRuntime.ManagedRuntime<Layer.Success<ReturnType<typeof makeAppLayer>>, never>
  /** Serves the HttpApi (see the catch-all route). */
  handle: ApiHandler
  dispose: () => Promise<void>
}

/**
 * The running app: a runtime over `makeAppLayer` and the HttpApi handler, sharing one
 * memo map so each service is built once.
 */
export function makeApp(deps: AppDeps): App {
  const services = makeAppLayer(deps)
  const runtime = ManagedRuntime.make(services)
  const handle = makeApiHandler(HttpApiBuilder.layer(Api).pipe(
    Layer.provide(SessionHandlers),
    Layer.provide(WorkspacesHandlers),
    Layer.provide(AuthenticationLive),
    Layer.provide(services)
  ), { memoMap: runtime.memoMap })
  return {
    runtime,
    handle,
    dispose: async () => {
      await handle.dispose()
      await runtime.dispose()
    }
  }
}
