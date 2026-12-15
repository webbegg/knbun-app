import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { KEEP_TEXT_MAX } from '#layers/ideas/shared/ideas'

// "Keep this for future work?" (M4 S10, D20): after an edited accept or a reject with a reason, the
// person may keep one line they wrote as guidance. Nothing is kept without a click.

/** What the keep card asks about: the decided proposal, its project if it has one, and the line to keep. */
export interface KeepOffer {
  ideaId: string
  ideaTitle: string
  proposalId: string
  /** Project scope only applies when the proposal has a project. */
  projectId: string | null
  /** The line: the reject reason, or empty after an edit. */
  text: string
}

type Decided = Pick<IdeaProposal, 'id' | 'kind' | 'state' | 'rejectReason' | 'payload'>

/** The project an `enrich_project` or `create_issues` proposal works in; the other kinds have none. */
function projectOf(proposal: Decided): string | null {
  if (proposal.kind !== 'enrich_project' && proposal.kind !== 'create_issues') return null
  const { projectId } = proposal.payload as unknown as { projectId?: string }
  return typeof projectId === 'string' ? projectId : null
}

/** The offer for a just-decided proposal, or null when it is not keepable (an unedited accept, a reject without a reason). */
export function keepOfferFor(idea: { id: string, title: string }, proposal: Decided): KeepOffer | null {
  const reason = proposal.rejectReason?.trim() ?? ''
  const keepable = proposal.state === 'edited' || (proposal.state === 'rejected' && reason !== '')
  if (!keepable) return null
  return { ideaId: idea.id, ideaTitle: idea.title, proposalId: proposal.id, projectId: projectOf(proposal), text: proposal.state === 'rejected' ? reason : '' }
}

export interface KeepButtons {
  /** `null`: no project button (no project, or one the person cannot see). Otherwise whether it can be clicked. */
  project: boolean | null
  workspace: boolean
  projectLabel: string | null
}

/** The buttons of the keep card: the keep buttons are disabled while the line is empty (or too long). */
export function keepButtons(input: { text: string, projectId: string | null, projectName: string | null }): KeepButtons {
  const text = input.text.trim()
  const ready = text.length > 0 && text.length <= KEEP_TEXT_MAX
  const hasProject = input.projectId !== null && input.projectName !== null
  return { project: hasProject ? ready : null, workspace: ready, projectLabel: hasProject ? `Keep for ${input.projectName}` : null }
}
