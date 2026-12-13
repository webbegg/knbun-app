<script setup lang="ts">
import type { Crumb } from '#layers/core/app/utils/breadcrumb'

/**
 * The trail from where an item lives down to it (the last crumb, the page itself). Every
 * page that shows one item uses it, so its parents, project and team stay one click away.
 */
const props = defineProps<{ items: Crumb[] }>()
// A crumb whose label hasn't loaded yet is left out, never shown as an empty step.
const crumbs = computed(() => props.items.filter(crumb => crumb.label !== ''))
</script>

<template>
  <nav
    aria-label="Breadcrumb"
    class="flex min-w-0 items-center gap-1.5 text-small"
  >
    <template
      v-for="(crumb, index) in crumbs"
      :key="index"
    >
      <UIcon
        v-if="index > 0"
        name="i-lucide-chevron-right"
        class="size-3.5 shrink-0 text-dimmed"
      />
      <span
        v-if="crumb.cut"
        class="shrink-0 text-dimmed"
        :title="crumb.label"
      ><span aria-hidden="true">…</span><span class="sr-only">{{ crumb.label }}</span></span>
      <span
        v-else-if="index === crumbs.length - 1"
        class="truncate text-highlighted"
        aria-current="page"
      >{{ crumb.label }}</span>
      <NuxtLink
        v-else-if="crumb.to"
        :to="crumb.to"
        :title="crumb.title"
        class="truncate text-muted hover:text-highlighted"
      >{{ crumb.label }}</NuxtLink>
      <span
        v-else
        class="truncate text-muted"
      >{{ crumb.label }}</span>
    </template>
  </nav>
</template>
