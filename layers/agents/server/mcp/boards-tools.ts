import { Effect, Layer, Schema } from 'effect'
import { Toolkit } from 'effect/ai'
import { Invalid } from '#layers/core/shared/errors'
import { liveUpdatesOn } from '#layers/core/server/realtime/live-updates'
import type { LiveUpdates } from '#layers/core/server/realtime/live-updates'
import type { Events } from '#layers/core/server/realtime/service'
import type { Workspaces } from '#layers/workspace/server/domain/ports'
import type { Projects } from '#layers/projects/server/domain/ports'
import type { Issues } from '#layers/issues/server/domain/ports'
import { getIssue } from '#layers/issues/server/usecases/issues'
import type { Boards, BoardsLimits, BoardStores, BoardWriteLock, ContentCodec, RefResolver, RefTargets } from '#layers/boards/server/domain/ports'
import { addCard, listBoards, readBoard, searchBoardCards } from '#layers/boards/server/usecases/boards'
import { asDomainFailures } from '#layers/boards/server/usecases/errors'
import type { RefTarget } from '#layers/boards/shared/refs'
import type { BoardFilter } from '#layers/boards/shared/domain'
import { untrusted } from '../../shared/briefing'
import { BOARD_MARKDOWN_MAX } from '#layers/boards/shared/board-markdown'
import { answer, load, McpUser, optional, text, tool } from './tooling'

/** What the board tools read and write through. */
export type BoardsToolServices = Events | Workspaces | Projects | Issues | Boards | BoardStores | BoardWriteLock | BoardsLimits | ContentCodec | RefTargets | RefResolver

/** The lines of the server instructions about boards. */
/** Room for a longer fence the wrapper picks when the board holds backtick runs. */
const FENCE_SLACK = 20

export const BOARDS_INSTRUCTIONS = `Boards are the team's canvases: notes, to-dos, columns, lines and references to issues, documents and ideas, for the workspace or one project. list_boards lists them; read_board reads one as Markdown (nested boards are read the same way); search_cards finds cards by their text.
add_card adds one note (Markdown) or reference to a board, or to the end of one of its columns; it never changes or removes other cards.`

const projectInput = Schema.NullOr(Schema.String).annotate({ description: 'Project name; null or "none" for workspace-level boards only. Omit for all.' })

export const BoardsTools = Toolkit.make(
  tool('list_boards', {
    title: 'List boards',
    description: 'Top-level boards by title, with their ids: every one of the workspace, workspace-level ones only (project null), or one project\'s. Read one with read_board.',
    parameters: Schema.Struct({ project: optional(projectInput) }),
    readOnly: true
  }),
  tool('read_board', {
    title: 'Read a board',
    description: 'A board as Markdown: its path, columns with their cards, notes, to-dos, references, nested boards (by id) and lines, at most 30000 characters.',
    parameters: Schema.Struct({ id: text('The board id, from list_boards, search_cards, read_board or the briefing') }),
    readOnly: true
  }),
  tool('search_cards', {
    title: 'Search board cards',
    description: 'Cards whose text contains the query (2-100 characters, any case), newest first, at most 20, each with its board (id and title) and a snippet.',
    parameters: Schema.Struct({ query: Schema.String }),
    readOnly: true
  }),
  tool('add_card', {
    title: 'Add a card to a board',
    description: 'Adds one card: a note (Markdown, at most 100000 characters) or a reference to an issue (identifier, e.g. "ENG-12"), a document or an idea (ids). Give exactly one of note, issue, doc, idea. With column (a column id on that board, from read_board) it goes at the end of the column; otherwise right of the board\'s cards. Returns the new card\'s id.',
    parameters: Schema.Struct({
      board: text('The board id'),
      column: optional(text('A column id on that board')),
      note: optional(text('Markdown')),
      issue: optional(text('An issue identifier, e.g. "ENG-12"')),
      doc: optional(text('A document id')),
      idea: optional(text('An idea id'))
    })
  })
)

/** The board tools' handlers, each acting as the request's `McpUser`. */
export const BoardsToolsLive = BoardsTools.toLayer(Effect.gen(function* () {
  const services = yield* Effect.context<BoardsToolServices>()
  // MCP clients have no tab, so their changes reach every open stream (origin null).
  const runtime = liveUpdatesOn(null).pipe(Layer.provideMerge(Layer.succeedContext(services)))
  const asUser = <A, E>(use: (userId: string) => Effect.Effect<A, E, BoardsToolServices | LiveUpdates>) =>
    answer(Effect.flatMap(McpUser, user => use(user.userId)).pipe(Effect.provide(runtime)))

  return {
    list_boards: ({ project }) => asUser(userId => asDomainFailures(Effect.gen(function* () {
      const { vocab, slug } = yield* load(userId)
      const filter: BoardFilter = project === undefined ? {} : { projectId: vocab.project(project) }
      return yield* listBoards(userId, slug, filter)
    }))),

    read_board: ({ id }) => asUser(userId => asDomainFailures(Effect.gen(function* () {
      const { slug } = yield* load(userId)
      // The whole answer stays within BOARD_MARKDOWN_MAX, the wrapper included.
      return untrusted('board', yield* readBoard(userId, slug, id.trim(), BOARD_MARKDOWN_MAX - untrusted('board', '').length - FENCE_SLACK))
    }))),

    search_cards: ({ query }) => asUser(userId => asDomainFailures(Effect.gen(function* () {
      const { slug } = yield* load(userId)
      return yield* searchBoardCards(userId, slug, query)
    }))),

    add_card: args => asUser(userId => asDomainFailures(Effect.gen(function* () {
      const { slug } = yield* load(userId)
      const given = [args.note, args.issue, args.doc, args.idea].filter(v => v !== undefined)
      if (given.length !== 1) {
        return yield* new Invalid({ message: 'Give exactly one of note, issue, doc or idea' })
      }
      let ref: RefTarget | undefined
      if (args.issue !== undefined) {
        const issue = yield* getIssue(userId, slug, args.issue.trim().toUpperCase())
        ref = { kind: 'issue', targetId: issue.id }
      } else if (args.doc !== undefined) {
        ref = { kind: 'doc', targetId: args.doc.trim() }
      } else if (args.idea !== undefined) {
        ref = { kind: 'idea', targetId: args.idea.trim() }
      }
      const id = yield* addCard(userId, slug, {
        boardId: args.board.trim(),
        ...args.column !== undefined && { columnId: args.column.trim() },
        ...args.note !== undefined && { note: args.note },
        ...ref && { ref }
      })
      return { id }
    })))
  }
}))
