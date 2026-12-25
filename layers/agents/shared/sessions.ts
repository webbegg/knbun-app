import { Schema } from 'effect'

/**
 * Agent sessions (M2 S2): one external agent run started from knbun. A pure state machine
 * drives them; "stale" is read lazily from the clock (D5). Shared by the server and the SPA.
 */

export const SESSION_STATES = ['pending', 'active', 'awaitingInput', 'complete', 'error', 'stale'] as const
export type SessionState = typeof SESSION_STATES[number]
export const FINAL_SESSION_STATES: ReadonlySet<SessionState> = new Set(['complete', 'error', 'stale'])
export const isFinalSessionState = (state: SessionState) => FINAL_SESSION_STATES.has(state)

/** `prompt` is a person's message to a server session (M3 S4); only people write it. */
export const ACTIVITY_KINDS = ['thought', 'action', 'elicitation', 'response', 'error', 'prompt'] as const
export type ActivityKind = typeof ACTIVITY_KINDS[number]
/** What an agent may post through `post_session_activity`: never `prompt`, so it can't speak as a person. */
export const AGENT_ACTIVITY_KINDS = ['thought', 'action', 'elicitation', 'response', 'error'] as const satisfies readonly ActivityKind[]
export type AgentActivityKind = typeof AGENT_ACTIVITY_KINDS[number]
export const ARTIFACT_KINDS = ['pr', 'issue', 'document', 'link'] as const
export type ArtifactKind = typeof ARTIFACT_KINDS[number]
/** `knbun` is a server session, run by knbun itself (M3). */
export const SESSION_TOOLS = ['claude-code', 'codex', 'knbun'] as const
export type SessionTool = typeof SESSION_TOOLS[number]
/** The tools a person launches on their own machine (the Open session modal's command). */
export const EXTERNAL_SESSION_TOOLS = ['claude-code', 'codex'] as const satisfies readonly SessionTool[]
export type ExternalSessionTool = typeof EXTERNAL_SESSION_TOOLS[number]
/**
 * `external` for M2's sessions; a server session is a `chat`, a `research`, or an idea's
 * `evaluation` (M4 S4), which stays open across its answer and reply runs like a chat, or a
 * `coding` session (M6 S1), which changes a project's code for one issue in its own working copy
 * and stays open until Discard or Open PR.
 */
export const SESSION_KINDS = ['external', 'chat', 'research', 'evaluation', 'coding'] as const
export type SessionKind = typeof SESSION_KINDS[number]
export type ServerSessionKind = Exclude<SessionKind, 'external'>
/** What a session works on: an issue or project (M2), or an idea being evaluated (M4). */
export const SESSION_TARGET_KINDS = ['issue', 'project', 'idea'] as const
export type SessionTargetKind = typeof SESSION_TARGET_KINDS[number]
export const SESSION_OUTCOMES = ['success', 'failed'] as const
export type SessionOutcome = typeof SESSION_OUTCOMES[number]

/**
 * The knbun tools a server session may call (M3 D4): reads, its own session tools and two
 * additive writes, `create_doc` and `add_card` (boards phase 2 D10). Both the SDK allowlist and
 * /mcp enforce it.
 */
export const SERVER_SESSION_TOOLS = [
  'get_workspace', 'get_issue', 'list_issues', 'get_project', 'get_briefing', 'list_docs', 'get_doc', 'search_docs',
  'list_boards', 'read_board', 'search_cards',
  'get_session_context', 'post_session_activity', 'attach_artifact',
  'create_doc', 'add_card'
] as const

/**
 * An idea's evaluation session (M4 S4, D23) gets M3's list plus the idea tools: `search_ideas`
 * (read-only), `submit_proposals`, and, for replies (S9), `revise_proposal` and `settle_proposal`.
 * `capture_idea` is in no server session's list.
 */
export const EVALUATION_SESSION_TOOLS = [...SERVER_SESSION_TOOLS, 'search_ideas', 'submit_proposals', 'revise_proposal', 'settle_proposal'] as const

/**
 * A research session (M3 S6) also gets `propose_description` (M5 S5): on an issue, it may
 * propose a better description, which only a person's accept writes.
 */
export const RESEARCH_SESSION_TOOLS = [...SERVER_SESSION_TOOLS, 'propose_description'] as const

/**
 * A coding session (M6 S3) gets M3's list without `create_doc` and `add_card`: its output is a
 * diff a person reviews, not documents or cards. It keeps `post_session_activity` and `attach_artifact`.
 */
export const CODING_SESSION_TOOLS = SERVER_SESSION_TOOLS.filter(name => name !== 'create_doc' && name !== 'add_card')

/** The knbun tools a server session of `kind` may call: the runner's allowlist and /mcp's scope both read it. */
export function serverSessionTools(kind: ServerSessionKind): readonly string[] {
  switch (kind) {
    case 'evaluation':
      return EVALUATION_SESSION_TOOLS
    case 'research':
      return RESEARCH_SESSION_TOOLS
    case 'coding':
      return CODING_SESSION_TOOLS
    case 'chat':
      return SERVER_SESSION_TOOLS
  }
}

/**
 * How a server session's run ended, as `EvaluationHooks.onRunEnded` reports it (M4 S4): a
 * person's Stop or revoke and the timeout are `aborted`; a usage limit, an outside end and
 * every runtime error are `error` with a plain reason.
 */
export type RunOutcome
  = | { type: 'success' }
    | { type: 'error', reason: string }
    | { type: 'aborted', by: 'stop' | 'revoke' | 'timeout', actorName?: string }

/** A person's message to a server session, and a server session's first one. */
export const PROMPT_MAX = 4000

/** How long a session token works. */
export const SESSION_TOKEN_TTL_MS = 12 * 60 * 60 * 1000
/** A pending session with no call for this long is stale. */
export const STALE_PENDING_MS = 60 * 60 * 1000
/** An active or awaiting session with no call for this long is stale. */
export const STALE_IDLE_MS = 4 * 60 * 60 * 1000
/** `last_call_at` is written at most this often (state changes are written at once). */
export const LAST_CALL_WRITE_EVERY_MS = 60_000
export const ACTIVITY_BODY_MAX = 4000
export const SUMMARY_MAX = 4000
export const ARTIFACT_TITLE_MAX = 200
export const ARTIFACT_URL_MAX = 2000
export const ACTIVITIES_PER_SESSION_MAX = 500
export const ARTIFACTS_PER_SESSION_MAX = 50
/** Sessions per workspace whose effective state is not final. */
export const OPEN_SESSIONS_PER_WORKSPACE_MAX = 200

export type SessionEvent
  = | { type: 'tokenUsed' }
    | { type: 'activity', kind: ActivityKind }
    | { type: 'complete', outcome: SessionOutcome }
    | { type: 'revoke', reason: string }
    | { type: 'runStarted' }
    | { type: 'runEnded', kind: ServerSessionKind, outcome: SessionOutcome }

/**
 * The state after `event`, or null when the session is final and refuses it. Only an
 * activity takes a session out of awaitingInput; any authenticated call (`tokenUsed`)
 * only starts a pending one.
 *
 * Server sessions (M3 S4): `runStarted` makes an open session active. `runEnded` keeps a
 * chat's, an evaluation's or a coding session's state (awaiting stays awaiting until a person
 * answers) and ends research as `complete` or `error` by outcome; a pending session never ran,
 * so it refuses it.
 */
export function nextSessionState(state: SessionState, event: SessionEvent): SessionState | null {
  if (isFinalSessionState(state)) {
    return null
  }
  switch (event.type) {
    case 'tokenUsed':
      return state === 'pending' ? 'active' : state
    case 'activity':
      return event.kind === 'elicitation' ? 'awaitingInput' : 'active'
    case 'complete':
      return 'complete'
    case 'revoke':
      return 'error'
    case 'runStarted':
      return 'active'
    case 'runEnded':
      if (state === 'pending') {
        return null
      }
      if (event.kind !== 'research') {
        return state
      }
      return event.outcome === 'success' ? 'complete' : 'error'
  }
}

/**
 * The state as of `now`: an open session idle too long, or past its token's expiry, is stale.
 * A server session (`knbun`) never goes stale by the clock: knbun runs it (M3 D10).
 */
export function effectiveSessionState(session: { state: SessionState, lastCallAt: number, expiresAt: number, tool?: SessionTool }, now: number): SessionState {
  if (isFinalSessionState(session.state) || session.tool === 'knbun') {
    return session.state
  }
  const idle = now - session.lastCallAt
  if (now >= session.expiresAt || idle >= (session.state === 'pending' ? STALE_PENDING_MS : STALE_IDLE_MS)) {
    return 'stale'
  }
  return session.state
}

const Person = Schema.Struct({ id: Schema.String, name: Schema.String })

export const SessionActivity = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(ACTIVITY_KINDS),
  body: Schema.String,
  /** Who wrote a `prompt` (or started the run an activity belongs to); null for the agent's own. */
  author: Schema.NullOr(Person),
  createdAt: Schema.Number
})
export type SessionActivity = typeof SessionActivity.Type

export const SessionArtifact = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(ARTIFACT_KINDS),
  url: Schema.NullOr(Schema.String),
  /** An issue identifier, for kind `issue`. */
  issue: Schema.NullOr(Schema.String),
  documentId: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  createdAt: Schema.Number
})
export type SessionArtifact = typeof SessionArtifact.Type

export const Session = Schema.Struct({
  id: Schema.String,
  /** The effective state (stale is read from the clock). */
  state: Schema.Literals(SESSION_STATES),
  targetKind: Schema.Literals(SESSION_TARGET_KINDS),
  /** The issue identifier, project name or idea title when the session was opened. */
  targetLabel: Schema.String,
  /** The target issue's identifier today, or null once it is deleted (or for a project). */
  issue: Schema.NullOr(Schema.String),
  /** The project when the session was opened (snapshot), or null. */
  projectId: Schema.NullOr(Schema.String),
  agent: Person,
  createdBy: Schema.NullOr(Person),
  tool: Schema.Literals(SESSION_TOOLS),
  kind: Schema.Literals(SESSION_KINDS),
  /** A server session's run is going. */
  running: Schema.Boolean,
  /** A server session's recorded cost (US dollars) and turns, summed over its runs. */
  costUsd: Schema.Number,
  turns: Schema.Number,
  summary: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.Literals(SESSION_OUTCOMES)),
  createdAt: Schema.Number,
  lastCallAt: Schema.Number,
  expiresAt: Schema.Number,
  completedAt: Schema.NullOr(Schema.Number),
  activityCount: Schema.Number,
  artifactCount: Schema.Number,
  /** The newest activity, e.g. the question an awaiting session asks. */
  lastActivity: Schema.NullOr(SessionActivity)
})
export type Session = typeof Session.Type
export const Sessions = Schema.mutable(Schema.Array(Session))

export const SessionDetail = Schema.Struct({
  ...Session.fields,
  activities: Schema.mutable(Schema.Array(SessionActivity)),
  artifacts: Schema.mutable(Schema.Array(SessionArtifact))
})
export type SessionDetail = typeof SessionDetail.Type

export const CreateSessionPayload = Schema.Struct({
  /** An issue by identifier, or a project by id. */
  target: Schema.Union([Schema.Struct({ issue: Schema.String }), Schema.Struct({ project: Schema.String })]),
  agentId: Schema.String,
  tool: Schema.Literals(EXTERNAL_SESSION_TOOLS)
})
export type CreateSessionInput = typeof CreateSessionPayload.Encoded

/** A new session with its token: the secret is here and nowhere else. */
export const CreatedSession = Schema.Struct({ session: Session, token: Schema.String })
export type CreatedSession = typeof CreatedSession.Type

const Prompt = Schema.Trim.check(
  Schema.isMinLength(1, { message: 'Write a message' }),
  Schema.isMaxLength(PROMPT_MAX, { message: `Use at most ${PROMPT_MAX} characters` })
)

/** Starts a server session (M3 S6): knbun runs it as the settings' agent member, so no agentId. */
export const CreateServerSessionPayload = Schema.Struct({
  target: CreateSessionPayload.fields.target,
  tool: Schema.Literal('knbun'),
  kind: Schema.Literals(['chat', 'research']),
  prompt: Prompt
})
export type CreateServerSessionInput = typeof CreateServerSessionPayload.Encoded

/** Either kind of session start. */
export const OpenSessionPayload = Schema.Union([CreateSessionPayload, CreateServerSessionPayload])
export type OpenSessionInput = typeof OpenSessionPayload.Encoded

/** A new server session: no token (knbun issues a short one per run). */
export const CreatedServerSession = Schema.Struct({ session: Session })
export type CreatedServerSession = typeof CreatedServerSession.Type

/** A person's next message to a chat. */
export const SessionMessagePayload = Schema.Struct({ body: Prompt })
