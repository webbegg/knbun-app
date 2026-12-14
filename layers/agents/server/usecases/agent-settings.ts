import { tmpdir } from 'node:os'
import { Clock, Duration, Effect, Option, Stream } from 'effect'
import { Conflict, Forbidden, Invalid, NotFound, RateLimited } from '#layers/core/shared/errors'
import { Workspaces } from '#layers/workspace/server/domain/ports'
import { AGENT_CAPS, AGENT_REFUSALS } from '../../shared/agent-settings'
import type { AgentSettings, AgentTestResult, NewAgentSettings } from '../../shared/agent-settings'
import { AgentConfig, AgentRuns, Agents, AgentSettingsStore } from '../domain/ports'
import type { AgentSettingsRecord } from '../domain/ports'
import { isUsableSecret, open, seal } from '../agent/secret-box'
import { AgentRuntime, runtimeEnv } from '../agent/runtime'
import type { RuntimeMessage } from '../agent/runtime'
import { AgentSlots } from '../agent/slots'

/** The settings Test's own caps (S3). */
export const TEST_RUN = { prompt: 'Reply with exactly: pong', maxTurns: 1, maxBudgetUsd: 0.05, timeoutMs: 60_000 } as const
const BUSY_RETRY_SECONDS = 30

/** The workspace and the actor's role, if a member. Outsiders get not_found so slugs can't be probed. */
const membershipOf = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* (yield* Workspaces).findMembership(slug, actorId)
  if (!membership) {
    return yield* new NotFound({ message: 'Workspace not found' })
  }
  return membership
})

/** Owners and admins read the settings. */
const requireReader = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* membershipOf(actorId, slug)
  if (membership.role === 'member') {
    return yield* new Forbidden({ message: 'Only workspace owners and admins can see the built-in agent\'s settings' })
  }
  return membership.workspace
})

/** Only owners change them, or spend on a test. */
const requireOwner = Effect.fn(function* (actorId: string, slug: string) {
  const membership = yield* membershipOf(actorId, slug)
  if (membership.role !== 'owner') {
    return yield* new Forbidden({ message: 'Only workspace owners can change the built-in agent' })
  }
  return membership.workspace
})

/** A workspace's settings before anyone saved them. */
export function defaultAgentSettings(workspaceId: string): AgentSettingsRecord {
  return {
    workspaceId,
    auth: 'subscription',
    apiKeyCiphertext: null,
    apiKeyHint: null,
    model: 'sonnet',
    agentId: null,
    maxTurns: AGENT_CAPS.maxTurns.default,
    maxBudgetUsd: AGENT_CAPS.maxBudgetUsd.default,
    timeoutMinutes: AGENT_CAPS.timeoutMinutes.default,
    dailyBudgetUsd: AGENT_CAPS.dailyBudgetUsd.default,
    maxConcurrent: AGENT_CAPS.maxConcurrent.default,
    updatedAt: 0,
    updatedBy: null
  }
}

function view(record: AgentSettingsRecord | undefined, workspaceId: string, secret: string): AgentSettings {
  const { auth, model, agentId, maxTurns, maxBudgetUsd, timeoutMinutes, dailyBudgetUsd, maxConcurrent, apiKeyCiphertext, apiKeyHint } = record ?? defaultAgentSettings(workspaceId)
  return {
    auth,
    model,
    agentId,
    maxTurns,
    maxBudgetUsd,
    timeoutMinutes,
    dailyBudgetUsd,
    maxConcurrent,
    hasApiKey: apiKeyCiphertext !== null,
    apiKeyHint: apiKeyCiphertext !== null ? apiKeyHint : null,
    secretConfigured: isUsableSecret(secret),
    updatedAt: record?.updatedAt ?? null
  }
}

const secretMissing = () => new Conflict({
  message: 'Set NUXT_AGENT_SECRET (at least 32 characters) on the server to store an API key',
  reason: AGENT_REFUSALS.secretMissing
})

export const getAgentSettings = Effect.fn('agentSettings.get')(function* (actorId: string, slug: string) {
  const workspace = yield* requireReader(actorId, slug)
  const record = yield* (yield* AgentSettingsStore).find(workspace.id)
  return view(record, workspace.id, (yield* AgentConfig).secret)
})

export const updateAgentSettings = Effect.fn('agentSettings.update')(function* (actorId: string, slug: string, input: NewAgentSettings) {
  const workspace = yield* requireOwner(actorId, slug)
  const { secret } = yield* AgentConfig
  if (input.agentId !== null && !(yield* (yield* Agents).isInWorkspace(workspace.id, input.agentId))) {
    return yield* new Invalid({ message: 'Choose an agent member of this workspace' })
  }
  const store = yield* AgentSettingsStore
  const current = yield* store.find(workspace.id)
  let apiKeyCiphertext = current?.apiKeyCiphertext ?? null
  let apiKeyHint = current?.apiKeyHint ?? null
  if (input.apiKey !== undefined) {
    if (!isUsableSecret(secret)) {
      return yield* secretMissing()
    }
    apiKeyCiphertext = seal(secret, workspace.id, input.apiKey)
    apiKeyHint = input.apiKey.slice(-4)
  }
  if (input.auth === 'apiKey' && apiKeyCiphertext === null) {
    return yield* new Invalid({ message: 'Enter an API key to use API key mode' })
  }
  const record: AgentSettingsRecord = {
    workspaceId: workspace.id,
    auth: input.auth,
    model: input.model,
    agentId: input.agentId,
    maxTurns: input.maxTurns,
    maxBudgetUsd: input.maxBudgetUsd,
    timeoutMinutes: input.timeoutMinutes,
    dailyBudgetUsd: input.dailyBudgetUsd,
    maxConcurrent: input.maxConcurrent,
    apiKeyCiphertext,
    apiKeyHint,
    updatedAt: yield* Clock.currentTimeMillis,
    updatedBy: actorId
  }
  yield* store.save(record)
  return view(record, workspace.id, secret)
})

export const deleteAgentApiKey = Effect.fn('agentSettings.deleteApiKey')(function* (actorId: string, slug: string) {
  const workspace = yield* requireOwner(actorId, slug)
  yield* (yield* AgentSettingsStore).clearApiKey(workspace.id, yield* Clock.currentTimeMillis, actorId)
})

/**
 * The key a run uses: none in `subscription` mode, the decrypted key in `apiKey` mode.
 * Fails when `apiKey` mode can't decrypt its key (no secret, no key, or another secret).
 */
export const resolveApiKey = Effect.fn('agentSettings.resolveApiKey')(function* (record: AgentSettingsRecord) {
  if (record.auth === 'subscription') return undefined
  const { secret } = yield* AgentConfig
  if (!isUsableSecret(secret)) {
    return yield* secretMissing()
  }
  const key = record.apiKeyCiphertext === null ? undefined : open(secret, record.workspaceId, record.apiKeyCiphertext)
  if (key === undefined) {
    return yield* new Conflict({
      message: 'The stored API key can\'t be used (missing, or NUXT_AGENT_SECRET changed); enter it again',
      reason: AGENT_REFUSALS.notConfigured
    })
  }
  return key
})

/** What a test run came to, from its messages. */
function summarise(messages: readonly RuntimeMessage[], apiKey: string | undefined) {
  let apiKeySource: string | null = null
  let result: Extract<RuntimeMessage, { type: 'result' }> | undefined
  let rateLimited: string | undefined
  for (const message of messages) {
    if (message.type === 'init') apiKeySource = message.apiKeySource
    else if (message.type === 'result') result = message
    else if (message.type === 'rate_limit') rateLimited = message.message
  }
  const error = rateLimited !== undefined
    ? 'Claude usage limit reached'
    : result === undefined
      ? 'Runtime ended unexpectedly'
      : result.subtype === 'success' ? null : (result.errors.join('; ') || result.subtype)
  return {
    ok: result?.subtype === 'success' && rateLimited === undefined,
    apiKeySource,
    costUsd: result?.costUsd ?? 0,
    turns: result?.turns ?? 0,
    durationMs: result?.durationMs ?? 0,
    endReason: rateLimited !== undefined ? 'rate_limit' : result?.subtype ?? 'no_result',
    error: redact(error, apiKey)
  }
}

/** Never let the key itself into a response or an activity, whatever a runtime error says. */
export const redact = (text: string | null, apiKey: string | undefined) =>
  text === null || apiKey === undefined || apiKey === '' ? text : text.split(apiKey).join('••••')

/**
 * "Test": `Reply with exactly: pong` with no tools, one turn, $0.05 and 60 s at most. It takes
 * a process slot (429 when full), and its cost counts toward today's workspace budget.
 */
export const testAgent = Effect.fn('agentSettings.test')(function* (actorId: string, slug: string) {
  const workspace = yield* requireOwner(actorId, slug)
  const record = (yield* (yield* AgentSettingsStore).find(workspace.id)) ?? defaultAgentSettings(workspace.id)
  const apiKey = yield* resolveApiKey(record)
  const release = (yield* AgentSlots).takeProcess()
  if (release === undefined) {
    return yield* new RateLimited({ message: 'knbun\'s agent is busy; try again shortly', retryAfterSeconds: BUSY_RETRY_SECONDS, reason: AGENT_REFUSALS.busy })
  }
  const startedAt = yield* Clock.currentTimeMillis
  const outcome = yield* (yield* AgentRuntime).run({
    prompt: TEST_RUN.prompt,
    cwd: tmpdir(),
    model: record.model,
    tools: [],
    allowedTools: [],
    maxTurns: TEST_RUN.maxTurns,
    maxBudgetUsd: TEST_RUN.maxBudgetUsd,
    env: runtimeEnv(apiKey)
  }).pipe(
    Stream.runCollect,
    Effect.timeoutOption(Duration.millis(TEST_RUN.timeoutMs)),
    Effect.map(Option.match({
      onNone: () => ({ ...summarise([], apiKey), endReason: 'timeout', error: `The test timed out after ${TEST_RUN.timeoutMs / 1000} s` }),
      onSome: messages => summarise(messages, apiKey)
    })),
    Effect.catchTag('RuntimeFailed', failure => Effect.succeed({ ...summarise([], apiKey), endReason: 'failed', error: redact(failure.message, apiKey) })),
    Effect.ensuring(Effect.sync(release))
  )
  const endedAt = yield* Clock.currentTimeMillis
  yield* (yield* AgentRuns).record({
    id: crypto.randomUUID(),
    sessionId: null,
    workspaceId: workspace.id,
    startedAt,
    endedAt,
    endReason: outcome.endReason,
    costUsd: outcome.costUsd,
    turns: outcome.turns,
    durationMs: outcome.durationMs || endedAt - startedAt
  })
  return { ok: outcome.ok, apiKeySource: outcome.apiKeySource, costUsd: outcome.costUsd, error: outcome.error } satisfies AgentTestResult
})
