import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from 'effect/http-api'
import { JsonBody } from '#layers/core/shared/http'
import { Authentication } from '#layers/auth/shared/session'
import { BoardSummaries, BoardSummary, BoardView, CreateBoardPayload } from './domain'
import { OpsRequest, OpsResult } from './ops'
import { RefSearchHits, ResolvedRefs } from './refs'

const base = '/api/workspaces/:slug/boards'
const workspace = { slug: Schema.String }
const board = { ...workspace, boardId: Schema.String }

/** `projectId`: a project's id, or `none` for workspace-level boards; absent for all. */
const filter = { projectId: Schema.optionalKey(Schema.String) }

/**
 * A workspace's boards: the top-level ones, one board with its cards, and the batched ops that
 * change them. Non-members, and boards of other workspaces, get 404. Every endpoint needs a
 * session, checked first: `JsonBody` is listed before `Authentication` so it runs after it.
 */
export class BoardsApi extends HttpApiGroup.make('boards').add(
  /** Live top-level boards, by title. */
  HttpApiEndpoint.get('list', base, { params: workspace, query: filter, success: BoardSummaries }),
  /** Any member; the only way to make a top-level board (cards, nested boards included, come from ops). */
  HttpApiEndpoint.post('create', base, { params: workspace, payload: CreateBoardPayload, success: BoardSummary.pipe(HttpApiSchema.status(201)) }),
  /**
   * Ref targets as the caller sees them (phase 2 S2): `targets` is 1-100 `kind:targetId` pairs,
   * comma-separated (400 otherwise); one answer per pair, in order.
   */
  HttpApiEndpoint.get('refs', `${base}/refs`, { params: workspace, query: { targets: Schema.String }, success: ResolvedRefs }),
  /** Issues (title or identifier), documents and ideas to point a ref at: `q` 1-100 characters, at most 20. */
  HttpApiEndpoint.get('refSearch', `${base}/ref-search`, { params: workspace, query: { q: Schema.String }, success: RefSearchHits }),
  /** The board, its breadcrumb (top-level board first) and its cards that are not trashed. */
  HttpApiEndpoint.get('get', `${base}/:boardId`, { params: board, success: BoardView }),
  /**
   * Applies a batch of create, update, move, delete and restore ops, all or nothing. A stale
   * `rev` is 409 (`data.reason: 'revision_conflict'`, the stale cards in `data.ids`), a taken
   * card id 409 (`id_conflict`), a missing card or board 404, a rejected op, a cycle or a batch
   * over a limit 400. A `batchId` makes a retry of the same member's batch safe.
   */
  HttpApiEndpoint.post('applyOps', `${base}/ops`, { params: workspace, payload: OpsRequest, success: OpsResult })
).middleware(JsonBody).middleware(Authentication) {}
