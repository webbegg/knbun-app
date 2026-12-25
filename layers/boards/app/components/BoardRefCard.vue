<script setup lang="ts">
import type { CardOf } from '#layers/boards/shared/card'
import { BoardRefsKey } from '#layers/boards/app/composables/useBoardRefs'
import { refDisplay, refKeyOf } from '#layers/boards/app/utils/ref-display'

/** A ref card (phase 2 S8): its issue, document or idea as the viewer sees it, live; the arrow opens it. */
const props = defineProps<{ card: CardOf<'ref'> }>()
const { slug } = useCurrentWorkspace()
const refs = inject(BoardRefsKey, ref(undefined))
const look = computed(() => refDisplay(slug.value, props.card.content, refs.value?.get(refKeyOf(props.card.content))))
</script>

<template>
  <div
    data-ref-card
    :data-ref-state="look.state"
    class="flex min-h-[72px] items-center gap-2.5 py-2 pr-9 pl-3"
  >
    <span class="flex size-8 shrink-0 items-center justify-center rounded-md bg-accented/60 text-muted">
      <UIcon
        :name="look.icon"
        class="size-4"
      />
    </span>
    <div class="min-w-0 flex-1">
      <p class="text-micro font-medium uppercase tracking-wide text-dimmed">
        {{ look.kindLabel }}
      </p>
      <p
        class="truncate text-small font-medium"
        :class="look.state === 'found' ? 'text-highlighted' : 'text-muted italic'"
        :title="look.label"
      >
        <USkeleton
          v-if="look.state === 'loading'"
          class="h-4 w-32"
        />
        <template v-else>
          {{ look.label }}
        </template>
      </p>
      <p
        v-if="look.detail"
        class="truncate text-mini text-muted"
      >
        {{ look.detail }}
      </p>
    </div>
    <UButton
      v-if="look.to"
      data-ref-open
      :to="look.to"
      icon="i-lucide-arrow-up-right"
      size="xs"
      color="neutral"
      variant="ghost"
      class="absolute right-1 bottom-1"
      :aria-label="`Open ${look.label}`"
      @pointerdown.stop
      @dblclick.stop
    />
  </div>
</template>
