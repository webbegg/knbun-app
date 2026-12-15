import { Clock, Effect } from 'effect'
import { RunRegistry } from '#layers/agents/server/agent/run-registry'
import { closeSession } from '#layers/agents/server/usecases/sessions'
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import { evaluationOutcome, resolveRetryAt } from '../../shared/evaluation-outcome'
import type { EvaluationEvent, EvaluationOutcome } from '../../shared/evaluation-outcome'
import { nextIdeaState, noChangeMade } from '../../shared/ideas'
import { Ideas } from '../domain/ports'
import { announceIdea } from './common'

/** The summary a session closed by the lifecycle keeps: the idea's note, else a plain default. */
const summaryOf = (outcome: EvaluationOutcome, event: EvaluationEvent) =>
  outcome.note ?? (event.type === 'ideaClosed' ? 'The idea was decided' : 'Evaluation ended')

const applySession = Effect.fn('ideas.evaluationSession')(function* (ideaId: string, outcome: EvaluationOutcome, event: EvaluationEvent, session: { id: string } | null) {
  const summary = summaryOf(outcome, event)
  if (outcome.stopRunning && session !== null) {
    // A running run is stopped first, and reports its own end (the idea's state decides what that means).
    yield* (yield* RunRegistry).abort(session.id, { by: 'stop' })
  }
  switch (outcome.session) {
    case 'none':
    case 'open':
      return
    case 'error':
    case 'revoked':
      if (session !== null) {
        yield* closeSession(session.id, { state: 'error', summary, outcome: 'failed' })
      }
      return
    case 'complete':
      if (session !== null) {
        yield* closeSession(session.id, { state: 'complete', summary, outcome: 'success' })
      }
      return
    case 'errorIdle':
      // Every idle non-final session of the idea (pending or active, none running or awaiting input).
      for (const idle of yield* (yield* Ideas).sessionsOf(ideaId)) {
        if (!isFinalSessionState(idle.state) && idle.runningSince === null && idle.state !== 'awaitingInput') {
          yield* closeSession(idle.id, { state: 'error', summary, outcome: 'failed' })
        }
      }
  }
})

/**
 * Applies an evaluation event (M4 S4): `evaluationOutcome` over the idea's state as it is
 * now, then the session effect, then the idea's own move (back to `new` with its note and
 * `retry_at`). The idea moves only if it is still in the state the rule was read in. A pair
 * the table does not have changes nothing. `session` is the session the event is about, if any.
 */
export const applyEvaluationEvent = Effect.fn('ideas.evaluationEvent')(function* (ideaId: string, event: EvaluationEvent, session: { id: string, agent?: { id: string } } | null = null) {
  const ideas = yield* Ideas
  const idea = yield* ideas.startInfo(ideaId)
  if (!idea) {
    return
  }
  const outcome = evaluationOutcome(idea.state, event)
  if (outcome === null) {
    return
  }
  yield* applySession(ideaId, outcome, event, session)
  if (outcome.clearReplyTo) {
    // Before anything that can fail below: the marker must never outlive the run it belongs to (R4-001).
    yield* ideas.clearReply(ideaId)
  }
  if ((event.type === 'runEnded' || event.type === 'restarted') && outcome.replyNoChange !== null && event.replyTo !== null) {
    // A reply run that neither revised nor settled the proposal (the thread's newest message is
    // still the person's) says so; one that answered has its own agent message (S9).
    if ((yield* ideas.latestMessage(event.replyTo))?.authorKind !== 'agent') {
      yield* ideas.addMessage(event.replyTo, {
        id: crypto.randomUUID(), authorKind: 'agent', authorId: session?.agent?.id ?? null, body: noChangeMade(outcome.replyNoChange.reason), at: yield* Clock.currentTimeMillis
      })
    }
  }
  if (outcome.idea !== null || event.type === 'ideaClosed' || event.type === 'deleted') {
    // The evaluation is over: its candidates are forgotten (the next start chooses again).
    yield* ideas.setCandidates(ideaId, null)
  }
  if (event.type === 'ideaClosed') {
    // A closed idea needs no forced project: a later Reopen sets its own.
    yield* ideas.clearForcedProject(ideaId)
  }
  if (outcome.idea !== null) {
    const to = nextIdeaState(idea.state, outcome.idea)
    if (to !== null) {
      const at = yield* Clock.currentTimeMillis
      yield* ideas.transition(ideaId, idea.state, to, { at, note: outcome.note, retryAt: resolveRetryAt(outcome.retryAt, at) })
    }
  }
  yield* announceIdea(idea.workspaceId, ideaId)
})
