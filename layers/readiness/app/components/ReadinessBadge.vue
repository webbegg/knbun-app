<script setup lang="ts">
import { NEEDS_INFO, teamKeyOf } from '#layers/readiness/app/utils/readiness-display'

/**
 * "Needs info" on an issue row or card (M5 S4), when its readiness is below the gate. Nothing
 * otherwise. Every row of a team reads the same verdicts query, so a board makes one request.
 */
const props = defineProps<{ issueId: string, identifier: string }>()

const { slug } = useCurrentWorkspace()
const { data: verdicts } = useTeamVerdictsQuery(slug, () => teamKeyOf(props.identifier))
const needsInfo = computed(() => verdicts.value?.[props.issueId] === 'needsInfo')
</script>

<template>
  <UBadge
    v-if="needsInfo"
    :label="NEEDS_INFO"
    color="warning"
    variant="subtle"
    size="sm"
    icon="i-lucide-circle-help"
  />
</template>
