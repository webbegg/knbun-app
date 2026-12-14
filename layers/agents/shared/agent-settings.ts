import { Schema } from 'effect'

/** How knbun's own agent signs in to Claude: this computer's login, or a stored API key (D6). */
export const AGENT_AUTH = ['subscription', 'apiKey'] as const
export type AgentAuth = (typeof AGENT_AUTH)[number]

export const AGENT_MODELS = ['sonnet', 'opus', 'haiku'] as const
export type AgentModel = (typeof AGENT_MODELS)[number]

/** Each cap's bounds and default (S3). Budgets are in US dollars. */
export const AGENT_CAPS = {
  maxTurns: { min: 1, max: 200, default: 30 },
  maxBudgetUsd: { min: 0.05, max: 20, default: 1 },
  timeoutMinutes: { min: 1, max: 60, default: 10 },
  dailyBudgetUsd: { min: 0.1, max: 200, default: 5 },
  maxConcurrent: { min: 1, max: 3, default: 2 }
} as const

export const API_KEY_MAX = 500

/**
 * `data.reason` on the 409 and 429 answers about knbun's own agent, so the app can say what
 * to fix (the `code` stays `conflict` or `rate_limited`).
 */
export const AGENT_REFUSALS = {
  secretMissing: 'agent_secret_missing',
  notConfigured: 'agent_not_configured',
  busy: 'agent_busy',
  budgetReached: 'agent_budget_reached'
} as const

const cap = (name: keyof typeof AGENT_CAPS, integer: boolean) => {
  const { min, max } = AGENT_CAPS[name]
  const between = Schema.isBetween({ minimum: min, maximum: max }, { message: `Use ${min} to ${max}` })
  return integer ? Schema.Number.check(Schema.isInt({ message: 'Use a whole number' }), between) : Schema.Number.check(Schema.isFinite(), between)
}

const Caps = {
  maxTurns: cap('maxTurns', true),
  maxBudgetUsd: cap('maxBudgetUsd', false),
  timeoutMinutes: cap('timeoutMinutes', true),
  dailyBudgetUsd: cap('dailyBudgetUsd', false),
  maxConcurrent: cap('maxConcurrent', true)
}

/** A workspace's settings as owners and admins read them: never the key, only whether one is stored. */
export const AgentSettings = Schema.Struct({
  auth: Schema.Literals(AGENT_AUTH),
  model: Schema.Literals(AGENT_MODELS),
  /** The agent member server sessions act as (D7), or null before one is chosen. */
  agentId: Schema.NullOr(Schema.String),
  maxTurns: Schema.Number,
  maxBudgetUsd: Schema.Number,
  timeoutMinutes: Schema.Number,
  dailyBudgetUsd: Schema.Number,
  maxConcurrent: Schema.Number,
  hasApiKey: Schema.Boolean,
  /** The key's last 4 characters, for `•••• abcd`. */
  apiKeyHint: Schema.NullOr(Schema.String),
  /** Whether `NUXT_AGENT_SECRET` is set; without it, no API key can be saved. */
  secretConfigured: Schema.Boolean,
  updatedAt: Schema.NullOr(Schema.Number)
})
export type AgentSettings = typeof AgentSettings.Type

/** What an owner saves. `apiKey` is write-only: given, it replaces the stored key. */
export const UpdateAgentSettingsPayload = Schema.Struct({
  auth: Schema.Literals(AGENT_AUTH),
  model: Schema.Literals(AGENT_MODELS),
  agentId: Schema.NullOr(Schema.String),
  ...Caps,
  apiKey: Schema.optionalKey(Schema.Trim.check(
    Schema.isMinLength(1, { message: 'Enter the API key' }),
    Schema.isMaxLength(API_KEY_MAX, { message: `Use at most ${API_KEY_MAX} characters` })
  ))
})
export type UpdateAgentSettingsInput = typeof UpdateAgentSettingsPayload.Encoded
export type NewAgentSettings = typeof UpdateAgentSettingsPayload.Type

/** The settings' "Test": a one-turn run, its auth source and cost, or why it failed. */
export const AgentTestResult = Schema.Struct({
  ok: Schema.Boolean,
  apiKeySource: Schema.NullOr(Schema.String),
  costUsd: Schema.Number,
  error: Schema.NullOr(Schema.String)
})
export type AgentTestResult = typeof AgentTestResult.Type
