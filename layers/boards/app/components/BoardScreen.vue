<script setup lang="ts">
import type { CardType } from '#layers/boards/shared/card'
import { DEFAULT_SIZE, newCard, newLine } from '#layers/boards/shared/defaults'
import type { CardId } from '#layers/boards/shared/ids'
import type { CanvasController, CanvasOptions } from '#layers/boards/app/engine/controller'
import { openingViewport, type Viewport } from '#layers/boards/app/engine/viewport'
import { CARD_DRAG_TYPE } from '#layers/boards/app/utils/card-registry'
import type { RefSearchHit } from '#layers/boards/shared/refs'
import { BoardRefsKey, useBoardRefs } from '#layers/boards/app/composables/useBoardRefs'
import { BoardPromoteKey, useBoardPromote } from '#layers/boards/app/composables/useBoardPromote'
import { refDisplay, refKeyOf } from '#layers/boards/app/utils/ref-display'

/** One board: breadcrumb, tool rail and the canvas, with its changes synced as optimistic batches. */
const props = defineProps<{ boardId: CardId }>()
const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { status, offline, load, retry, board, path, model, sync, cards, state } = useBoard(props.boardId)
// The top-level board says which project the whole tree belongs to.
const { data: topBoards } = useBoardsQuery(slug)
const project = computed(() => {
  const projectId = topBoards.value?.find(b => b.id === path.value[0]?.id)?.projectId
  return projectId ? shell.value?.projects.find(p => p.id === projectId) : undefined
})

/** Lines aren't counted as cards. */
const cardCount = computed(() => cards.value.filter(c => c.type !== 'line').length)
const canvasRef = useTemplateRef<{ canvas: CanvasController }>('canvasRef')
const canvas = () => canvasRef.value?.canvas

// Phase 2: ref cards resolve their targets in one query; notes can become documents.
const refs = useBoardRefs(slug, cards)
provide(BoardRefsKey, refs)
provide(BoardPromoteKey, useBoardPromote({
  slug: () => slug.value,
  projectId: () => (topBoards.value === undefined ? undefined : (project.value?.id ?? null)),
  sync,
  offline: () => offline.value,
  version: () => state.value,
  canvas
}))
const pickingRef = ref(false)
/** Places a ref to the picked item in the middle of the view. */
const addRef = (hit: RefSearchHit) => {
  const c = canvas()
  if (!c) return
  const { w, h } = DEFAULT_SIZE.ref
  const spot = c.freeSpot(w, h, c.viewportCenter())
  c.createCards([newCard('ref', { boardId: props.boardId, x: spot.x, y: spot.y, z: c.nextZ(), content: { kind: hit.kind, targetId: hit.id } })])
}

useHead({ title: () => board.value?.content.title ?? 'Board' })

const open = (id: CardId) => navigateTo(`/${slug.value}/board/${id}`)

/** Creates a card of `type` at a world point and starts editing it when that makes sense. */
const createAt = (type: CardType, point: { x: number, y: number }, c: CanvasController) => {
  if (type === 'line') {
    // a free arrow, ready to drag onto cards
    const x = Math.round(point.x)
    const y = Math.round(point.y)
    const line = newLine(props.boardId, { _tag: 'point', x: x - 110, y }, { _tag: 'point', x: x + 110, y }, { z: c.nextZ() })
    c.createCards([line])
    return line
  }
  const card = newCard(type, { boardId: props.boardId, x: point.x, y: point.y, z: c.nextZ() })
  c.createCards([card])
  c.startEditing(card.id)
  return card
}

const offlineToast = () => toast.add({
  title: 'You\'re offline',
  description: 'Moving cards into another board waits until the server is reachable.',
  color: 'warning',
  icon: 'i-lucide-cloud-off'
})

// The viewport is saved 250ms after it last moved; leaving earlier saves it at once.
const viewportKey = `knbun:board-viewport:${props.boardId}`
let viewportTimer: ReturnType<typeof setTimeout> | undefined
let pendingViewport: Viewport | null = null
const saveViewport = () => {
  clearTimeout(viewportTimer)
  if (pendingViewport) sessionStorage.setItem(viewportKey, JSON.stringify(pendingViewport))
  pendingViewport = null
}

const options: CanvasOptions = {
  onDispose: saveViewport,
  onCreateAt: (point, c) => {
    createAt('note', point, c)
  },
  onOpen: (card, c) => {
    if (card.type === 'board') void open(card.id)
    else if (card.type === 'ref') {
      const to = refDisplay(slug.value, card.content, refs.value?.get(refKeyOf(card.content))).to
      if (to) void navigateTo(to)
    } else c.startEditing(card.id)
  },
  onSpringLoad: async (target, ids, c) => {
    // Hovering a tile or breadcrumb for 1s opens it with the dragged cards inside.
    // Not while offline: the other board couldn't show cards that haven't reached the server.
    if (offline.value) {
      c.cancelDrag()
      offlineToast()
      return
    }
    // Lines go along when all their cards do (see moveToBoardOps).
    c.apply(c.moveToBoardOps(target.id, ids))
    c.cancelDrag()
    await sync.flush()
    if (sync.offline) {
      // the connection dropped during the move: put the cards back rather than strand them
      c.undo()
      offlineToast()
      return
    }
    await open(target.id)
  },
  onExternalDrop: (e, point, c) => {
    const type = e.dataTransfer?.getData(CARD_DRAG_TYPE) as CardType | ''
    if (type) createAt(type, point, c)
  }
}

const onRailCreate = (type: CardType) => {
  const c = canvas()
  if (!c) return
  const { w, h } = DEFAULT_SIZE[type]
  createAt(type, c.freeSpot(w, h, c.viewportCenter()), c)
}

// Remember where you were on each board (per tab), like Milanote.
let restored = false
watch(canvasRef, (ref) => {
  if (!ref || restored) return
  restored = true
  const c = ref.canvas
  let saved: unknown = null
  try {
    saved = JSON.parse(sessionStorage.getItem(viewportKey) ?? 'null')
  } catch {
    // ignore a malformed entry
  }
  if (saved && typeof (saved as { k?: unknown }).k === 'number') {
    nextTick(() => c.setViewport(saved as Viewport))
  } else {
    // First visit this session: frame the content once the canvas has a size.
    const stop = watch(c.size, (s) => {
      if (s.w <= 0) return
      queueMicrotask(() => stop())
      c.setViewport(openingViewport(c.topLevel.value.map(c.rectOf), s))
    }, { immediate: true })
  }
  watch(c.viewport, (v) => {
    clearTimeout(viewportTimer)
    pendingViewport = v
    viewportTimer = setTimeout(saveViewport, 250)
  })
})

const renameBoard = (title: string) => {
  const b = board.value
  if (!b || title === b.content.title) return
  sync.apply([{ _tag: 'update', id: b.id, rev: b.rev, set: { content: { ...b.content, title } } }])
}
</script>

<template>
  <UDashboardPanel
    id="board"
    :ui="{ body: 'gap-0 overflow-hidden p-0 sm:gap-0 sm:p-0' }"
  >
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <BoardBreadcrumbs
            :slug="slug"
            :path="path"
            :project="project"
            @rename="renameBoard"
          />
        </template>
        <template #right>
          <UButton
            v-if="offline"
            data-offline
            icon="i-lucide-cloud-off"
            size="sm"
            color="warning"
            variant="soft"
            label="Offline, retrying"
            title="Your changes are kept and will be saved when the server is reachable. Click to retry now."
            @click="retry"
          />
          <span
            v-else-if="status === 'ready'"
            class="hidden px-2 text-mini whitespace-nowrap tabular-nums text-dimmed sm:inline"
          >{{ cardCount }} {{ cardCount === 1 ? 'card' : 'cards' }}</span>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex min-h-0 flex-1">
        <BoardToolRail
          @create="onRailCreate"
          @reference="pickingRef = true"
        />
        <BoardRefPicker
          v-model:open="pickingRef"
          @pick="addRef"
        />
        <main class="relative min-w-0 flex-1">
          <BoardCanvas
            v-if="status === 'ready'"
            ref="canvasRef"
            :model="model"
            :options="options"
          >
            <template #card="{ card }">
              <BoardCardRenderer :card="card" />
            </template>
            <template #line-toolbar="{ line }">
              <BoardLineToolbar :line="line" />
            </template>
            <template #empty>
              <div
                data-empty-hint
                class="flex flex-col items-center gap-2 text-center text-muted"
              >
                <UIcon
                  name="i-lucide-mouse-pointer-click"
                  class="size-7 text-dimmed"
                />
                <p class="text-small">
                  Double-click to add a note
                </p>
                <p class="text-mini text-dimmed">
                  Drag cards from the left toolbar to get started
                </p>
              </div>
            </template>
          </BoardCanvas>

          <div
            v-else-if="status === 'missing'"
            class="flex h-full flex-col items-center justify-center gap-3 text-muted"
          >
            <UIcon
              name="i-lucide-folder-x"
              class="size-8"
            />
            <p>This board doesn't exist or is in the trash.</p>
            <UButton
              :to="`/${slug}/boards`"
              label="All boards"
              color="neutral"
              variant="soft"
            />
          </div>

          <div
            v-else-if="status === 'error'"
            data-load-error
            class="flex h-full flex-col items-center justify-center gap-3 text-muted"
          >
            <UIcon
              name="i-lucide-cloud-off"
              class="size-8"
            />
            <p>Couldn't reach the server.</p>
            <UButton
              label="Try again"
              color="neutral"
              variant="soft"
              @click="load"
            />
          </div>

          <div
            v-else
            class="flex h-full items-center justify-center"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-6 animate-spin text-dimmed"
            />
          </div>
        </main>
      </div>
    </template>
  </UDashboardPanel>
</template>
