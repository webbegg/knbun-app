// What a refused idea request says, in plain words (M4 S6, S8). Reads the error the API client
// throws (`ApiError`: `statusCode`, `statusMessage`, `data.data.reason`).

export interface IdeaFailure {
  title: string
  description: string
  /** Applying failed partway: accepting again applies what is missing. */
  retry: boolean
  /** The data moved on: reload it before trying again. */
  reload: boolean
}

interface Thrown {
  statusCode?: number
  statusMessage?: string
  data?: { statusMessage?: string, data?: { reason?: string, issues?: { message?: string }[] } }
}

const STALE = 'The document changed since you read it; reload'

const BY_REASON: Record<string, { title: string, description: string, reload?: boolean }> = {
  ProposalStale: { title: 'This proposal is out of date', description: STALE, reload: true },
  IdeaAlreadyUsed: { title: 'Could not discard', description: 'Another proposal of this idea was already accepted, so it can no longer be discarded.', reload: true },
  ProposalDeciding: { title: 'Wait a moment', description: 'A proposal of this idea is being decided. Try again when it is done.' },
  ProposalRevising: { title: 'Wait a moment', description: 'The agent is revising this idea\'s proposals. Try again when it is done.' },
  ProposalDecided: { title: 'Already decided', description: 'This proposal was already decided.', reload: true },
  ProposalNotCurrent: { title: 'Earlier evaluation', description: 'This proposal belongs to an earlier evaluation.', reload: true },
  IdeaNotProposed: { title: 'Nothing to decide', description: 'This idea has no proposals to decide.', reload: true },
  IdeaNotNew: { title: 'Could not evaluate', description: 'This idea is not waiting to be evaluated.', reload: true },
  IdeaNotClosed: { title: 'Could not evaluate again', description: 'This idea is still being evaluated or decided.', reload: true },
  NotAwaitingAnswer: { title: 'Could not send the answer', description: 'This evaluation is not waiting for an answer.', reload: true },
  EvaluationRunning: { title: 'Already running', description: 'An evaluation of this idea is already running.', reload: true },
  EvaluationClosed: { title: 'Evaluation closed', description: 'This evaluation is closed; evaluate again to continue', reload: true },
  SessionFull: { title: 'Conversation full', description: 'This evaluation\'s conversation is full; evaluate again to continue' },
  NotKeepable: { title: 'Could not keep this', description: 'Only an edited proposal, or one rejected with a reason, can be kept for future work.', reload: true },
  ProposalsSubmitted: { title: 'Already evaluated', description: 'This idea already has proposals.', reload: true },
  agent_busy: { title: 'The agent is busy', description: 'The built-in agent is busy with other work. Try again in a few minutes.' },
  agent_budget_reached: { title: 'Daily budget reached', description: 'The built-in agent\'s daily budget is spent. It tries again after midnight UTC.' },
  agent_not_configured: { title: 'The built-in agent is not set up', description: 'The built-in agent is not set up. An owner can set it up in the agent settings.' },
  agent_secret_missing: { title: 'The built-in agent is not set up', description: 'The built-in agent is not set up. An owner can set it up in the agent settings.' }
}

const failure = (title: string, description: string, extra: Partial<Pick<IdeaFailure, 'retry' | 'reload'>> = {}): IdeaFailure =>
  ({ title, description, retry: false, reload: false, ...extra })

/** The failure to show for whatever a request threw. */
export function ideaFailure(cause: unknown): IdeaFailure {
  const thrown = (typeof cause === 'object' && cause !== null ? cause : {}) as Thrown
  const server = thrown.data?.statusMessage ?? thrown.statusMessage
  const reason = thrown.data?.data?.reason

  if (reason === 'ApplyFailed') {
    // The server's message says how far it got and why; its first clause is the title.
    const message = server ?? 'Nothing could be applied. Accept again to retry what is missing.'
    return failure(message.split(':')[0]!.replace(/\s*\(.*\)$/, ''), message, { retry: true })
  }
  const known = reason === undefined ? undefined : BY_REASON[reason]
  if (known) return failure(known.title, known.description, { reload: known.reload ?? false })

  switch (thrown.statusCode) {
    case undefined: return failure('Could not reach knbun', 'knbun is unreachable. Try again in a moment.')
    case 400: return failure('Could not save', thrown.data?.data?.issues?.[0]?.message ?? server ?? 'Check the fields and try again.')
    case 401: return failure('Logged out', 'Log in again and retry.')
    case 403: return failure('Not allowed', 'Only owners and admins can do this.')
    case 404: return failure('Not found', 'This idea or proposal no longer exists.', { reload: true })
    default: return failure('Something went wrong', server ?? 'Try again in a moment.')
  }
}
