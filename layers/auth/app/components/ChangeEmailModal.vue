<script setup lang="ts">
import { changeEmailFormSchema } from '#layers/auth/shared/schemas'

/** New address and current password. The change waits for the link mailed to the new address. */
const open = defineModel<boolean>('open', { default: false })

const { user } = useUserSession()
const toast = useToast()
const form = reactive({ email: '', password: '' })
const sending = ref(false)
// Where the link went, once it did.
const sentTo = ref('')

watch(open, (value) => {
  if (value) {
    Object.assign(form, { email: '', password: '' })
    sentTo.value = ''
  }
})

async function submit() {
  if (sending.value) {
    return
  }
  sending.value = true
  try {
    await $fetch('/api/auth/email-change', { method: 'POST', body: { ...form } })
    sentTo.value = form.email.trim().toLowerCase()
    form.password = ''
  } catch (cause) {
    const error = cause as { data?: { statusMessage?: string }, statusMessage?: string }
    toast.add({ title: 'Could not change your email', description: error.data?.statusMessage ?? error.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Change email"
    :description="`You sign in with ${user?.email}.`"
  >
    <template #body>
      <UAlert
        v-if="sentTo"
        color="neutral"
        variant="subtle"
        icon="i-lucide-mail"
        title="Check your new inbox"
        :description="`We sent a link to ${sentTo}. Your email changes when you open it, within 24 hours.`"
        :ui="{ description: 'break-words' }"
      />
      <UForm
        v-else
        id="change-email"
        :schema="changeEmailFormSchema"
        :state="form"
        class="space-y-4"
        @submit="submit"
      >
        <UFormField
          label="New email"
          name="email"
        >
          <UInput
            v-model="form.email"
            type="email"
            autocomplete="email"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Current password"
          name="password"
        >
          <UInput
            v-model="form.password"
            type="password"
            autocomplete="current-password"
            class="w-full"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          :label="sentTo ? 'Done' : 'Cancel'"
          color="neutral"
          :variant="sentTo ? 'solid' : 'ghost'"
          @click="open = false"
        />
        <UButton
          v-if="!sentTo"
          type="submit"
          form="change-email"
          label="Send link"
          :loading="sending"
        />
      </div>
    </template>
  </UModal>
</template>
