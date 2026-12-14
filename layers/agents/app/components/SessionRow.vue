<script setup lang="ts">
import type { Session } from '#layers/agents/shared/sessions'

/** One session in a list: state, target, agent and tool, last activity. Opens it in the Workbench. */
const props = defineProps<{ session: Session }>()
const { slug } = useCurrentWorkspace()
const state = computed(() => SESSION_STATE_DISPLAY[props.session.state])
const when = computed(() => formatRelativeTime(props.session.lastActivity?.createdAt ?? props.session.createdAt))
/** "Claude in Codex", or for a session knbun runs, "knbun chat" / "knbun research" (M3). */
const where = computed(() => props.session.tool === 'knbun'
  ? `knbun ${props.session.kind}${props.session.running ? ' · working…' : ''}`
  : `${props.session.agent.name} in ${TOOL_NAMES[props.session.tool]}`)
</script>

<template>
  <NuxtLink
    :to="`/${slug}/workbench?session=${session.id}`"
    class="flex min-w-0 items-center gap-3 rounded-md px-2 py-2 hover:bg-elevated/60"
  >
    <UBadge
      :color="state.color"
      variant="subtle"
      :icon="state.icon"
      :label="state.label"
      size="sm"
      class="shrink-0"
    />
    <span class="min-w-0 flex-1 truncate">
      <span class="text-highlighted">{{ session.targetLabel }}</span>
      <span class="text-muted"> · {{ where }}</span>
      <span
        v-if="session.state === 'awaitingInput' && session.lastActivity"
        class="text-muted"
      > · “{{ session.lastActivity.body }}”</span>
    </span>
    <span
      v-if="session.artifactCount"
      class="flex shrink-0 items-center gap-1 text-small text-muted"
      :title="`${session.artifactCount} artifacts`"
    >
      <UIcon
        name="i-lucide-paperclip"
        class="size-3.5"
      />{{ session.artifactCount }}
    </span>
    <span class="shrink-0 text-small text-dimmed">{{ when }}</span>
  </NuxtLink>
</template>
