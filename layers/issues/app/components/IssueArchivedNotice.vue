<script setup lang="ts">
import type { TeamWithStates } from '#layers/workspace/shared/types'

// Says why an archived team's issues can't be changed, and where to unarchive it.
const props = defineProps<{ slug: string, team: TeamWithStates }>()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-archive"
    :title="`${props.team.name} is archived`"
    description="Its issues can be read but not changed. Owners and admins can unarchive it in the team's settings."
    :actions="[{ label: 'Team settings', color: 'neutral', variant: 'outline', to: `/${props.slug}/settings/teams/${props.team.key}` }]"
  />
</template>
