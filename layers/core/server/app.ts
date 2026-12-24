import { Fiber, Layer, ManagedRuntime } from 'effect'
import type { Effect } from 'effect'
import type { H3Event } from 'h3'
import { HttpApiBuilder } from 'effect/http-api'
import { Api } from '#layers/core/shared/api'
import type { Db } from '#layers/core/server/db/service'
import { Mail } from '#layers/core/server/mail/service'
import type { Mailer } from '#layers/core/server/mail/mailer'
import { Events } from '#layers/core/server/realtime/service'
import type { EventBus } from '#layers/core/server/realtime/bus'
import { AppUrl, RateLimiters, RequestIp } from '#layers/core/server/http/request-context'
import type { RateLimiter } from '#layers/core/server/http/rate-limit'
import { makeApiHandler } from '#layers/core/server/http/handler'
import type { ApiHandler } from '#layers/core/server/http/handler'
import { SessionConfig } from '#layers/auth/server/session/config'
import type { SessionSettings } from '#layers/auth/server/session/config'
import { SessionStore } from '#layers/auth/server/session/session'
import { PasswordHasher } from '#layers/auth/server/session/hasher'
import { AuthenticationLive } from '#layers/auth/server/http/authentication'
import { SessionHandlers } from '#layers/auth/server/http/session'
import { AuthHandlers } from '#layers/auth/server/http/auth'
import { AuthPortsLive, TokensLive } from '#layers/auth/server/infrastructure/auth-layers'
import { WorkspacesHandlers } from '#layers/workspace/server/http/workspaces'
import { WorkspacesLive } from '#layers/workspace/server/infrastructure/workspaces-layer'
import { IssuesHandlers } from '#layers/issues/server/http/issues'
import { IssuesPortsLive } from '#layers/issues/server/infrastructure/issues-layers'
import { purgeTrash } from '#layers/issues/server/jobs/purge-trash'
import { reconcileAgentRuns } from '#layers/agents/server/jobs/reconcile-runs'
import { TeamsHandlers } from '#layers/teams/server/http/teams'
import { TeamsLive } from '#layers/teams/server/infrastructure/teams-layer'
import { MembersHandlers } from '#layers/members/server/http/members'
import { MembersPortsLive } from '#layers/members/server/infrastructure/members-layer'
import { LabelsHandlers } from '#layers/labels/server/http/labels'
import { LabelsLive } from '#layers/labels/server/infrastructure/labels-layer'
import { ProjectsHandlers } from '#layers/projects/server/http/projects'
import { ProjectsPortsLive } from '#layers/projects/server/infrastructure/projects-layer'
import { AgentsHandlers } from '#layers/agents/server/http/agents'
import { SessionsHandlers } from '#layers/agents/server/http/sessions'
import { agentPlatformLayer, AgentsLive } from '#layers/agents/server/infrastructure/agents-layer'
import type { AgentPlatformOptions } from '#layers/agents/server/infrastructure/agents-layer'
import { AgentSettingsHandlers } from '#layers/agents/server/http/agent-settings'
import { DocsHandlers } from '#layers/docs/server/http/docs'
import { DocsPortsLive } from '#layers/docs/server/infrastructure/docs-layer'
import { BoardsHandlers } from '#layers/boards/server/http/boards'
import { BoardsPortsLive } from '#layers/boards/server/infrastructure/boards-layer'
import { purgeBoards } from '#layers/boards/server/jobs/purge-boards'
import { IdeasHandlers } from '#layers/ideas/server/http/ideas'
import { IdeasLive } from '#layers/ideas/server/infrastructure/ideas-layer'
import { retryEvaluationsJob } from '#layers/ideas/server/usecases/evaluation'
import { ReadinessHandlers } from '#layers/readiness/server/http/readiness'
import { ReadinessLive } from '#layers/readiness/server/infrastructure/readiness-layer'
import { readinessJob } from '#layers/readiness/server/usecases/scoring'
import { CodingHandlers } from '#layers/coding/server/http/coding'
import { codingLayer } from '#layers/coding/server/infrastructure/coding-layer'
import type { CodingOptions } from '#layers/coding/server/infrastructure/coding-layer'
import { sweepWorkingCopiesJob } from '#layers/coding/server/jobs/sweep-working-copies'
import { makeMcpHandler } from '#layers/agents/server/mcp/handler'
import type { McpHandler } from '#layers/agents/server/mcp/handler'

/** What the app is built from: the live values in Nitro, test doubles in tests. */
export interface AppDeps {
  /** `Db.layer(runtimeConfig.db)` in Nitro, `Db.layerReady(createTestDb())` in tests. */
  db: Layer.Layer<Db>
  mailer: Mailer
  /** A bus to observe in tests; by default the app makes its own. */
  bus?: EventBus<Record<string, unknown>>
  rateLimiter: (name: string, options: { max: number, windowMs: number }) => RateLimiter
  trustProxy: boolean
  /** The origin email links point at, for a request (see `AppUrl`). */
  appUrl: (event: H3Event) => string
  session: SessionSettings
  /** knbun's own agent: `NUXT_AGENT_SECRET` and the runtime (a scripted fake in tests). */
  agent?: AgentPlatformOptions
  /** Coding sessions (M6): the sandbox check (a fake in tests). */
  coding?: CodingOptions
}

/** Every service the use-cases and handlers need: the domains' ports over the core services. */
export function makeAppLayer(deps: AppDeps) {
  const domains = Layer.mergeAll(AuthPortsLive, WorkspacesLive, IssuesPortsLive, TeamsLive, MembersPortsLive, LabelsLive, ProjectsPortsLive, TokensLive, AgentsLive, DocsPortsLive, BoardsPortsLive, agentPlatformLayer(deps.agent)).pipe(Layer.provideMerge(coreLayer(deps)))
  // Ideas and readiness sit on the other domains (M4 D2, M5 D2): their ports are built over them.
  // Coding sits on readiness too (M6 L4).
  return codingLayer(deps.coding).pipe(Layer.provideMerge(Layer.mergeAll(IdeasLive, ReadinessLive).pipe(Layer.provideMerge(domains))))
}

function coreLayer(deps: AppDeps) {
  return Layer.mergeAll(
    deps.db,
    Mail.layerFrom(deps.mailer),
    deps.bus === undefined ? Events.layer() : Events.layerFrom(deps.bus),
    RequestIp.layer({ trustProxy: deps.trustProxy }),
    AppUrl.layerFrom(deps.appUrl),
    RateLimiters.layerFrom(deps.rateLimiter),
    PasswordHasher.layer,
    SessionStore.layer.pipe(Layer.provideMerge(SessionConfig.layer(deps.session)))
  )
}

type AppServices = Layer.Success<ReturnType<typeof makeAppLayer>>

export interface App {
  /** For Nitro-side callers (plugins, jobs) that run Effect code. */
  runtime: ManagedRuntime.ManagedRuntime<Layer.Success<ReturnType<typeof makeAppLayer>>, never>
  /** Serves the HttpApi (see the catch-all route). */
  handle: ApiHandler
  /** Serves the MCP endpoint (see `server/routes/mcp.ts` in the agents layer). */
  mcp: McpHandler
  /**
   * Starts the background jobs (by default the trash purge and the boards' trash and applied-batch
   * purge, which run at once, then hourly;
   * ending the agent runs a restart cut off, once; and the ideas' evaluation retry and
   * sweeper, at once, then every minute; and removing ended coding sessions' working copies,
   * at once, then hourly).
   * Nitro calls it at startup; a second call does nothing.
   */
  startJobs: (jobs?: readonly Effect.Effect<void, never, AppServices>[]) => void
  /** Stops the jobs, then closes the handler and the services. */
  dispose: () => Promise<void>
}

/**
 * The running app: a runtime over `makeAppLayer` and the HttpApi handler, sharing one
 * memo map so each service is built once.
 */
export function makeApp(deps: AppDeps): App {
  // Agent runs marked going before this are a previous process's (reconcileAgentRuns).
  const bootedAt = Date.now()
  const services = makeAppLayer(deps)
  const runtime = ManagedRuntime.make(services)
  const handle = makeApiHandler(HttpApiBuilder.layer(Api).pipe(
    Layer.provide(SessionHandlers),
    Layer.provide(AuthHandlers),
    Layer.provide(WorkspacesHandlers),
    Layer.provide(IssuesHandlers),
    Layer.provide(TeamsHandlers),
    Layer.provide(MembersHandlers),
    Layer.provide(LabelsHandlers),
    Layer.provide(ProjectsHandlers),
    Layer.provide(AgentsHandlers),
    Layer.provide(DocsHandlers),
    Layer.provide(BoardsHandlers),
    Layer.provide(SessionsHandlers),
    Layer.provide(AgentSettingsHandlers),
    Layer.provide(IdeasHandlers),
    Layer.provide(ReadinessHandlers),
    Layer.provide(CodingHandlers),
    Layer.provide(AuthenticationLive),
    Layer.provide(services)
  ), { memoMap: runtime.memoMap })
  const mcp = makeMcpHandler(services, { memoMap: runtime.memoMap })
  const running: Fiber.Fiber<void>[] = []
  let started = false
  return {
    runtime,
    handle,
    mcp,
    startJobs: (jobs = [purgeTrash, purgeBoards, reconcileAgentRuns(bootedAt), retryEvaluationsJob, readinessJob, sweepWorkingCopiesJob]) => {
      if (started) {
        return
      }
      started = true
      running.push(...jobs.map(job => runtime.runFork(job)))
    },
    dispose: async () => {
      // Jobs stop first, while the services they use are still open.
      await runtime.runPromise(Fiber.interruptAll(running.splice(0)))
      await handle.dispose()
      await mcp.dispose()
      await runtime.dispose()
    }
  }
}
