<script setup lang="ts">
import type { Member } from '#layers/workspace/shared/types'

defineProps<{ member?: Member | null }>()
</script>

<template>
  <UAvatar
    v-if="member?.kind === 'agent'"
    :alt="member.name"
    icon="i-lucide-bot"
    size="2xs"
    class="shrink-0"
  />
  <UAvatar
    v-else-if="member"
    :alt="member.name"
    size="2xs"
    class="shrink-0"
  />
  <UIcon
    v-else
    name="i-lucide-circle-dashed"
    class="size-4 shrink-0 text-dimmed"
  />
</template>
