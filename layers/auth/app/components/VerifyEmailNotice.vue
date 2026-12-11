<script setup lang="ts">
withDefaults(defineProps<{
  /** Why it matters here, e.g. "to join this workspace". */
  reason?: string
  compact?: boolean
}>(), { reason: '', compact: false })

const { user } = useUserSession()
const { resend, sending } = useEmailVerification()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-mail"
    :title="`Verify your email${reason ? ` ${reason}` : ''}`"
    :description="`We sent a link to ${user?.email}.`"
    :orientation="compact ? 'vertical' : 'horizontal'"
    :actions="[{ label: 'Resend email', color: 'neutral', variant: 'outline', size: 'xs', loading: sending, onClick: resend }]"
    :ui="{ description: 'break-words' }"
    :class="compact ? 'text-left' : ''"
  />
</template>
