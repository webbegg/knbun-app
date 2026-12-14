import { Effect } from 'effect'
import { getProject } from '#layers/projects/server/usecases/projects'
import { getWorkspaceShell } from '#layers/workspace/server/usecases/workspace'
import { PROJECT_STATUSES } from '#layers/workspace/shared/domain'
import { listDocs } from '#layers/docs/server/usecases/docs'
import { effectiveGuidance } from '#layers/docs/shared/domain'
import { renderIdeaBriefing } from '../../shared/idea-briefing'
import type { IdeaBriefingData } from '../../shared/idea-briefing'
import { Ideas } from '../domain/ports'
import { candidatesOf } from './candidates'

/**
 * The briefing an idea's evaluation run starts with (M4 S4): the idea, and the candidate
 * projects as the acting agent member sees them. Null once the idea is gone. A candidate that
 * has gone meanwhile is left out.
 */
export const ideaBriefing = Effect.fn('ideas.briefing')(function* (ideaId: string, viewer: { agentId: string, slug: string }) {
  const ideas = yield* Ideas
  const info = yield* ideas.startInfo(ideaId)
  const idea = info && (yield* ideas.find(info.workspaceId, ideaId))
  if (!info || !idea) {
    return null
  }
  const candidateIds = yield* candidatesOf(info)
  const shell = yield* getWorkspaceShell(viewer.agentId, viewer.slug)
  const workspaceGuidance = yield* listDocs(viewer.agentId, viewer.slug, { projectId: null, kind: 'guidance' })
  const candidates: IdeaBriefingData['candidates'] = []
  for (const id of candidateIds) {
    const project = yield* Effect.option(getProject(viewer.agentId, viewer.slug, id))
    if (project._tag === 'None') {
      continue
    }
    const docs = yield* listDocs(viewer.agentId, viewer.slug, { projectId: id })
    candidates.push({
      id,
      name: project.value.name,
      status: PROJECT_STATUSES.find(s => s.value === project.value.status)?.label ?? project.value.status,
      description: project.value.description,
      guidance: effectiveGuidance(workspaceGuidance, docs),
      documents: docs.map(d => ({ id: d.id, title: d.title, kind: d.kind }))
    })
  }
  return renderIdeaBriefing({
    workspace: shell.workspace.name,
    idea: { id: ideaId, note: idea.note, references: idea.references.map(r => ({ url: r.url, kind: r.kind, title: r.title, timestampSeconds: r.timestampSeconds })) },
    teams: shell.teams.map(t => ({ key: t.key, name: t.name })),
    candidates
  })
})
