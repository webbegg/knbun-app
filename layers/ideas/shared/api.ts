import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { SessionMessagePayload } from '#layers/agents/shared/sessions'
import {
  AcceptProposalPayload, AsideProposalPayload, CaptureIdeaPayload, IdeaDetail, IdeaStateSchema, IdeaSuggestions, IdeaSummaries, KeepGuidancePayload, KeepGuidanceResult, RejectProposalPayload, ReplyProposalPayload
} from './domain'

const base = '/api/workspaces/:slug/ideas'
const workspace = { slug: Schema.String }
const idea = { ...workspace, ideaId: Schema.String }
const proposal = { ...idea, proposalId: Schema.String }
const projectBase = '/api/workspaces/:slug/projects/:projectId/idea-suggestions'
const suggestion = { ...workspace, projectId: Schema.String, ideaId: Schema.String }

/**
 * A workspace's ideas (M4 S2). Any member captures and reads them; non-members get 404.
 * `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class IdeasApi extends HttpApiGroup.make('ideas').add(
  /** Newest first, archived included. `q` searches the title, the note and the references. */
  HttpApiEndpoint.get('list', base, {
    params: workspace,
    query: { state: Schema.optionalKey(IdeaStateSchema), q: Schema.optionalKey(Schema.String) },
    success: IdeaSummaries
  }),
  /** 201 with the new idea; a repeated `clientKey` answers 200 with the stored one. Over the hourly limit: 429 `CaptureLimit`. */
  HttpApiEndpoint.post('capture', base, { params: workspace, payload: CaptureIdeaPayload, success: IdeaDetail.pipe(HttpApiSchema.status(201)) }),
  HttpApiEndpoint.get('get', `${base}/:ideaId`, { params: idea, success: IdeaDetail }),
  /** The capturer, owners and admins. Stops a running evaluation first. */
  HttpApiEndpoint.delete('delete', `${base}/:ideaId`, { params: idea, success: HttpApiSchema.NoContent }),
  /** "Evaluate now" (owners and admins): 409 unless the idea is `new`. The evaluation starts in the background. */
  HttpApiEndpoint.post('evaluate', `${base}/:ideaId/evaluate`, { params: idea, success: IdeaDetail }),
  /** "Evaluate again" (owners and admins): 409 unless the idea is `resolved` or `archived`; it is reopened and evaluated. */
  HttpApiEndpoint.post('reopen', `${base}/:ideaId/reopen`, { params: idea, success: IdeaDetail }),
  /** Answers the question an evaluation asked (owners and admins): 409 unless its session is awaiting input. */
  HttpApiEndpoint.post('answer', `${base}/:ideaId/answer`, { params: idea, payload: SessionMessagePayload, success: IdeaDetail }),
  /**
   * Accepts a current-round proposal (owners and admins) and applies it as the approver. 409
   * `ProposalRevising` while the evaluation session runs, `ProposalStale`, `IdeaAlreadyUsed`,
   * `ApplyFailed` (the proposal stays pending; accepting again applies what is missing).
   */
  HttpApiEndpoint.post('accept', `${base}/:ideaId/proposals/:proposalId/accept`, { params: proposal, payload: AcceptProposalPayload, success: IdeaDetail }),
  /** Rejects a current-round proposal, with an optional reason (owners and admins); 409 `ProposalRevising` while the session runs. */
  HttpApiEndpoint.post('reject', `${base}/:ideaId/proposals/:proposalId/reject`, { params: proposal, payload: RejectProposalPayload, success: IdeaDetail }),
  /**
   * Replies to a pending current-round proposal (owners and admins): stores the message and
   * resumes the idea's evaluation session, which answers by revising or settling the proposal
   * (M4 S9). 409 `ProposalRevising` while the session runs, `EvaluationClosed`, `SessionFull`,
   * `ProposalDecided`; M3's refusals (busy, budget, not configured) store nothing.
   */
  HttpApiEndpoint.post('reply', `${base}/:ideaId/proposals/:proposalId/replies`, { params: proposal, payload: ReplyProposalPayload, success: IdeaDetail }),
  /** Puts a pending current-round proposal aside, with the draft the person had begun (owners and admins). */
  HttpApiEndpoint.put('aside', `${base}/:ideaId/proposals/:proposalId/aside`, { params: proposal, payload: AsideProposalPayload, success: IdeaDetail }),
  /** Brings an aside proposal back to the deck (owners and admins). */
  HttpApiEndpoint.delete('unaside', `${base}/:ideaId/proposals/:proposalId/aside`, { params: proposal, success: IdeaDetail }),
  /**
   * Keeps a correction as guidance (owners and admins), by consent (M4 S10): appends `- <text>`
   * to the oldest guidance document at that scope, or creates "Guidance". Only for an `edited`
   * proposal or one rejected with a reason (409 `NotKeepable`); `project` scope needs a proposal
   * with a project (400).
   */
  HttpApiEndpoint.post('keep', `${base}/:ideaId/proposals/:proposalId/keep`, { params: proposal, payload: KeepGuidancePayload, success: KeepGuidanceResult }),
  /**
   * The archived ideas resurfaced for a project (M4 S11), newest suggestion first: those not
   * dismissed whose idea is still archived. Any member who can see the project.
   */
  HttpApiEndpoint.get('suggestions', projectBase, { params: { ...workspace, projectId: Schema.String }, success: IdeaSuggestions }),
  /**
   * Reopens a suggested idea for the project (owners and admins): S4's "Evaluate again", with
   * the project kept among its candidates and the note "Reopened for <project>". 404 unless
   * the idea is suggested for the project; 409 unless it is `resolved` or `archived`.
   */
  HttpApiEndpoint.post('reopenSuggestion', `${projectBase}/:ideaId/reopen`, { params: suggestion, success: IdeaDetail }),
  /** Dismisses a suggestion for good (owners and admins; 403 for a member): it is never suggested for the project again. */
  HttpApiEndpoint.post('dismissSuggestion', `${projectBase}/:ideaId/dismiss`, { params: suggestion, success: HttpApiSchema.NoContent })
).middleware(JsonBody).middleware(Authentication) {}
