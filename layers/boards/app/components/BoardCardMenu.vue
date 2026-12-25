<script setup lang="ts">
import type { Card, CardOf, NewCard } from '#layers/boards/shared/card'
import { makeCardId } from '#layers/boards/shared/ids'
import { CanvasKey } from '#layers/boards/app/engine/controller'
import type { DropdownMenuItem } from '@nuxt/ui'
import { CARD_COLORS } from '#layers/boards/app/utils/card-registry'
import { BoardPromoteKey } from '#layers/boards/app/composables/useBoardPromote'

/** The ⋯ hover menu: color, duplicate, promote a note (phase 2 S9), delete. */
const props = defineProps<{ card: Card }>()
const canvas = inject(CanvasKey)!
const promoter = inject(BoardPromoteKey, null)

const setColor = (color: string | null) =>
  canvas.apply([{ _tag: 'update', id: props.card.id, rev: props.card.rev, set: { color } }])

const duplicate = () => {
  const { rev: _r, createdAt: _c, updatedAt: _u, deletedAt: _d, ...rest } = props.card
  const copy = { ...rest, id: makeCardId(), x: rest.x + 24, y: rest.y + 24, z: canvas.nextZ() } as NewCard
  canvas.createCards([copy])
}

const remove = () => {
  canvas.select([props.card.id])
  canvas.deleteSelection()
}

const items = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Color',
      icon: 'i-lucide-palette',
      children: CARD_COLORS.map(c => ({
        label: c.name,
        icon: c.value ? 'i-lucide-circle' : 'i-lucide-circle-off',
        ui: c.value ? { itemLeadingIcon: 'fill-current' } : undefined,
        style: c.value ? { color: c.value } : undefined,
        onSelect: () => setColor(c.value)
      }))
    },
    { label: 'Duplicate', icon: 'i-lucide-copy', kbd: ['alt', 'drag'], onSelect: duplicate },
    ...promoter && props.card.type === 'note' && promoter.offered(props.card)
      ? [{ label: 'Promote to document', icon: 'i-lucide-file-up', onSelect: () => void promoter.promote(props.card as CardOf<'note'>) }]
      : []
  ],
  [{ label: 'Move to trash', icon: 'i-lucide-trash-2', color: 'error', kbd: ['delete'], onSelect: remove }]
])
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end' }"
    :modal="false"
  >
    <UButton
      data-card-menu
      icon="i-lucide-ellipsis"
      size="xs"
      color="neutral"
      variant="soft"
      class="rounded-full bg-elevated/90 shadow-xs ring ring-default"
      aria-label="Card options"
      @pointerdown.stop
      @dblclick.stop
    />
  </UDropdownMenu>
</template>
