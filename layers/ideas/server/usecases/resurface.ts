import { Cause, Clock, Effect } from 'effect'
import { NotFound } from '#layers/core/shared/errors'
import { Projects } from '#layers/projects/server/domain/ports'
import { getProject } from '#layers/projects/server/usecases/projects'
import { abstainedFree, DecisionModel } from '#layers/agents/server/usecases/decision-model'
import { oneLine } from '#layers/agents/shared/briefing'
import { Ideas } from '../domain/ports'
import { IdeaWork } from '../infrastructure/idea-work'
import { announceIdea, requireManager } from './common'
import { reopenIdea } from './evaluation'

// Resurfacing (M4 S11, D7, D21): when a project is created, or its spec is updated, the
// decision model picks the archived ideas that relate to it, and the project page offers them
// again ("Related archived ideas"). It runs in the background, never inside the write.

/** At most once per project per hour (D21). */
export const RESURFACE_WINDOW_MS = 60 * 60 * 1000
/** The decision model chooses over this many of the most recently archived ideas (D21). */
export const RESURFACE_IDEAS_MAX = 50
/** … and picks at most this many. */
export const RESURFACE_CHOSEN_MAX = 3
/** How much of the project's spec the model reads. */
export const RESURFACE_SPEC_MAX = 4000

const LABEL_ANSWER_MAX = 200

/** What a trigger knows about the project it is about. */
export interface ResurfaceProject {
  workspaceId: string
  projectId: string
  name: string
  description: string
  /** The updated spec document's text; empty for a project just created. */
  spec: string
}

/** Whether the project's hour has passed (or it never ran). */
const dueAt = (resurfaced: ReadonlyMap<string, number>, projectId: string, now: number) => {
  const last = resurfaced.get(projectId)
  return last === undefined || now - last >= RESURFACE_WINDOW_MS
}

/**
 * Asks the decision model which of the workspace's 50 most recently archived ideas relate to
 * the project, and stores up to 3 as suggestions. It does nothing at all when the hour has not
 * passed or no idea is archived (the hour is only used when the model is asked); an abstention
 * stores nothing. Failures are the caller's to log.
 */
export const resurface = Effect.fn('ideas.resurface')(function* (project: ResurfaceProject) {
  const work = yield* IdeaWork
  if (!dueAt(work.resurfaced, project.projectId, yield* Clock.currentTimeMillis)) {
    return
  }
  const archived = yield* (yield* Ideas).recentlyArchived(project.workspaceId, RESURFACE_IDEAS_MAX)
  if (archived.length === 0) {
    return
  }
  // Checked and claimed with nothing in between, so two triggers at once ask the model once.
  const startedAt = yield* Clock.currentTimeMillis
  if (!dueAt(work.resurfaced, project.projectId, startedAt)) {
    return
  }
  // Hours that have passed are forgotten, so the map holds at most the last hour's projects.
  for (const [projectId, at] of work.resurfaced) {
    if (startedAt - at >= RESURFACE_WINDOW_MS) {
      work.resurfaced.delete(projectId)
    }
  }
  work.resurfaced.set(project.projectId, startedAt)
  // The hour stays used whenever the model ran (it cost something, even if it errored, timed
  // out or ran out of turns), so a failing model is not asked again by every edit (D21). It is
  // given back only when nothing was spent: no free slot, the agent not set up, the budget
  // reached, or the suggestions could not be stored.
  let release = false
  yield* Effect.gen(function* () {
    const choice = yield* DecisionModel.choose({
      workspaceId: project.workspaceId,
      question: 'Which of these archived ideas relate to the project in the context, so that it is worth looking at them again?',
      options: archived.map(idea => ({ id: idea.id, label: `${oneLine(idea.title, 80)} — ${oneLine(idea.answer ?? idea.archivedReason ?? '', LABEL_ANSWER_MAX) || 'no answer'}` })),
      context: [`Project: ${project.name}`, `Description: ${project.description || 'none'}`, `Spec:\n${project.spec.slice(0, RESURFACE_SPEC_MAX) || 'none yet'}`].join('\n'),
      max: RESURFACE_CHOSEN_MAX
    })
    if (!('ids' in choice)) {
      release = abstainedFree(choice.abstained)
      return
    }
    if (choice.ids.length === 0) {
      return
    }
    const added = yield* (yield* Ideas).addSuggestions(project.workspaceId, project.projectId, choice.ids, yield* Clock.currentTimeMillis).pipe(
      Effect.tapCause(() => Effect.sync(() => {
        release = true
      }))
    )
    for (const ideaId of added) {
      yield* announceIdea(project.workspaceId, ideaId)
    }
  }).pipe(Effect.ensuring(Effect.sync(() => {
    if (release && work.resurfaced.get(project.projectId) === startedAt) {
      work.resurfaced.delete(project.projectId)
    }
  })))
})

/** A spec document of a project was updated: resurfaces for its project, with the spec as context. */
export const resurfaceForSpec = Effect.fn('ideas.resurfaceForSpec')(function* (doc: { workspaceId: string, projectId: string, body: string }) {
  const project = yield* (yield* Projects).find(doc.workspaceId, doc.projectId, [])
  if (project === undefined) {
    return
  }
  yield* resurface({ workspaceId: doc.workspaceId, projectId: project.id, name: project.name, description: project.description, spec: doc.body })
})

/**
 * Runs `effect` after the write that triggered it, in the app's scope. Nothing escapes: a
 * failure is logged, so a trigger never fails or blocks the write.
 */
export const inBackground = (work: IdeaWork['Service'], what: string, effect: Effect.Effect<void, unknown>) => work.fork(effect.pipe(
  Effect.catchCause(cause => Cause.hasInterruptsOnly(cause) ? Effect.interrupt : Effect.logWarning(`[ideas] resurfacing ${what} failed`, cause))
))

// The project page's suggestions.

/** The project's undismissed suggestions whose idea is still archived. Any member who can see the project. */
export const listSuggestions = Effect.fn('ideas.listSuggestions')(function* (actorId: string, slug: string, projectId: string) {
  yield* getProject(actorId, slug, projectId)
  return yield* (yield* Ideas).suggestionsFor(projectId)
})

const suggestionNotFound = () => new NotFound({ message: 'Suggestion not found' })

/** Dismisses a suggestion for good, for everyone: owners and admins, as Reopen (backlog A6). */
export const dismissSuggestion = Effect.fn('ideas.dismissSuggestion')(function* (actorId: string, slug: string, projectId: string, ideaId: string) {
  const { workspace } = yield* requireManager(actorId, slug, 'dismiss a suggested idea')
  yield* getProject(actorId, slug, projectId)
  if (!(yield* (yield* Ideas).dismissSuggestion(projectId, ideaId, yield* Clock.currentTimeMillis))) {
    return yield* suggestionNotFound()
  }
  yield* announceIdea(workspace.id, ideaId)
})

/**
 * Reopens a suggested idea for the project (owners and admins): S4's reopen path, with the
 * project forced among the candidates and the note "Reopened for <project>". The suggestion is
 * settled once the idea is reopened (a refused reopen leaves it, and the forced project stays
 * for the retry if only the start is refused).
 */
export const reopenSuggestedIdea = Effect.fn('ideas.reopenSuggested')(function* (actorId: string, slug: string, projectId: string, ideaId: string) {
  yield* requireManager(actorId, slug, 'evaluate an idea again')
  const project = yield* getProject(actorId, slug, projectId)
  const ideas = yield* Ideas
  if (!(yield* ideas.hasSuggestion(projectId, ideaId))) {
    return yield* suggestionNotFound()
  }
  const reopened = yield* reopenIdea(actorId, slug, ideaId, { id: project.id, name: project.name })
  yield* ideas.dismissSuggestion(projectId, ideaId, yield* Clock.currentTimeMillis)
  return reopened
})
