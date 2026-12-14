<script setup lang="ts">
// Signal bars fill with importance; urgent is an orange alert square; none is three dashes.
const props = defineProps<{ priority: number }>()

const filledBars = computed(() => ({ 2: 3, 3: 2, 4: 1 } as Record<number, number>)[props.priority] ?? 0)
</script>

<template>
  <svg
    viewBox="0 0 16 16"
    class="size-4 shrink-0"
    aria-hidden="true"
  >
    <template v-if="priority === 0">
      <rect
        v-for="i in 3"
        :key="i"
        :x="1.5 + (i - 1) * 4.75"
        y="7.25"
        width="3"
        height="1.5"
        rx="0.5"
        class="fill-(--ui-text-dimmed)"
      />
    </template>
    <template v-else-if="priority === 1">
      <!-- design: urgent square, the same orange as the at-risk colour in PROJECT_HEALTHS (shared data, D10) -->
      <rect
        x="1"
        y="1"
        width="14"
        height="14"
        rx="3"
        fill="#f2994a"
      />
      <path
        d="M8 4v4.5"
        stroke="var(--ui-bg)"
        stroke-width="1.75"
        stroke-linecap="round"
      />
      <circle
        cx="8"
        cy="11.25"
        r="1"
        fill="var(--ui-bg)"
      />
    </template>
    <template v-else>
      <rect
        v-for="i in 3"
        :key="i"
        :x="1.5 + (i - 1) * 4.75"
        :y="10 - i * 3"
        width="3"
        :height="3 + i * 3"
        rx="1"
        :class="i <= filledBars ? 'fill-(--ui-text-muted)' : 'fill-(--ui-bg-accented)'"
      />
    </template>
  </svg>
</template>
