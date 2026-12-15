import { Effect } from 'effect'
import { Conflict } from '#layers/core/shared/errors'
import { listProjects } from '#layers/projects/server/usecases/projects'
import { AgentSettingsStore } from '#layers/agents/server/domain/ports'
import { DecisionModel } from '#layers/agents/server/usecases/decision-model'
import { AGENT_REFUSALS } from '#layers/agents/shared/agent-settings'
import { oneLine } from '#layers/agents/shared/briefing'
import { Ideas } from '../domain/ports'
import type { IdeaStart } from '../domain/ports'

/** At most this many candidates go to the agent without the decision model. */
export const CANDIDATES_WITHOUT_MODEL = 3
/** What the decision model may choose, besides the forced project. */
export const CANDIDATES_CHOSEN = 3
/** On an abstention, this many of the most recently updated projects. */
export const CANDIDATES_FALLBACK = 8

const LABEL_DESCRIPTION_MAX = 200

/**
 * The projects an evaluation compares the idea with (M4 S4): those not completed or canceled,
 * as the acting agent member sees them, always including `forcedProjectId`. All of them when
 * there are 3 or fewer; otherwise the decision model's pick of 3 over their names and
 * descriptions, and on an abstention the 8 most recently updated.
 */
export const chooseCandidates = Effect.fn('ideas.candidates')(function* (idea: IdeaStart, forcedProjectId: string | null) {
  const settings = yield* (yield* AgentSettingsStore).find(idea.workspaceId)
  if (!settings || settings.agentId === null) {
    return yield* new Conflict({ message: 'Choose the agent member knbun runs as, in Settings › Agents', reason: AGENT_REFUSALS.notConfigured })
  }
  const projects = (yield* listProjects(settings.agentId, idea.workspaceSlug))
    .filter(p => (p.status !== 'completed' && p.status !== 'canceled') || p.id === forcedProjectId)
  if (projects.length <= CANDIDATES_WITHOUT_MODEL) {
    return projects.map(p => p.id)
  }
  const forced = projects.filter(p => p.id === forcedProjectId).map(p => p.id)
  const detail = yield* (yield* Ideas).find(idea.workspaceId, idea.id)
  const choice = yield* DecisionModel.choose({
    workspaceId: idea.workspaceId,
    question: 'Which of these projects is the idea most related to, so that evaluating it should compare it with them?',
    options: projects.map(p => ({ id: p.id, label: `${oneLine(p.name, 80)} — ${oneLine(p.description, LABEL_DESCRIPTION_MAX) || 'no description'}` })),
    context: [detail?.note ?? idea.title, ...(detail?.references ?? []).map(r => r.url)].join('\n'),
    max: CANDIDATES_CHOSEN
  })
  if ('ids' in choice) {
    return [...new Set([...forced, ...choice.ids])]
  }
  const recent = [...projects]
    .sort((a, b) => Math.max(b.createdAt, b.lastUpdateAt ?? 0) - Math.max(a.createdAt, a.lastUpdateAt ?? 0))
    .map(p => p.id)
    .filter(id => !forced.includes(id))
  return [...forced, ...recent.slice(0, Math.max(0, CANDIDATES_FALLBACK - forced.length))]
})

/**
 * The candidates an idea's evaluation started with, as stored on the idea, so a restart keeps
 * them (backlog A2). Chosen again, and stored, only when none were (an evaluation opened before
 * they were stored).
 */
export const candidatesOf = Effect.fn('ideas.candidatesOf')(function* (idea: IdeaStart) {
  if (idea.candidateProjectIds !== null) {
    return idea.candidateProjectIds
  }
  const chosen = yield* chooseCandidates(idea, idea.forcedProjectId)
  yield* (yield* Ideas).setCandidates(idea.id, chosen)
  return chosen
})
