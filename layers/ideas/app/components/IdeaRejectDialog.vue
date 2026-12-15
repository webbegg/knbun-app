<script setup lang="ts">
import { DISCARD_REASON_MAX } from '#layers/ideas/shared/proposals'

/** Reject a proposal with an optional reason (M4 S6, S8). */
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ busy?: boolean }>()
const emit = defineEmits<{ confirm: [reason: string] }>()

const reason = ref('')
watch(open, (isOpen) => {
  if (isOpen) reason.value = ''
})

function confirm() {
  if (!open.value || props.busy) return
  emit('confirm', reason.value.trim())
}
defineShortcuts({ meta_enter: { usingInput: true, handler: confirm } })
</script>

<template>
  <UModal
    v-model:open="open"
    title="Reject this proposal?"
    description="Nothing changes in your projects. You can say why, if you like."
  >
    <template #body>
      <UFormField label="Reason (optional)">
        <UTextarea
          v-model="reason"
          autofocus
          autoresize
          :rows="3"
          :maxlength="DISCARD_REASON_MAX"
          class="w-full"
          placeholder="Why not?"
          aria-label="Reason"
        />
      </UFormField>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="open = false"
        />
        <UButton
          color="error"
          label="Reject"
          :loading="busy"
          @click="confirm"
        />
      </div>
    </template>
  </UModal>
</template>
