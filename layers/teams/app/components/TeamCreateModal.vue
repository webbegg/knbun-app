<script setup lang="ts">
import { deriveTeamKey } from '#layers/workspace/shared/domain'
import { createTeamFormSchema } from '#layers/teams/shared/teams'

/** Name and key for a new team. The key follows the name until it is edited by hand. */
const props = defineProps<{ slug: string }>()
const open = defineModel<boolean>('open', { default: false })

const toast = useToast()
const { create } = useTeams(() => props.slug)

const form = reactive({ name: '', key: '' })
const keyEdited = ref(false)

watch(() => form.name, (name) => {
  if (!keyEdited.value) {
    form.key = name.trim() ? deriveTeamKey(name) : ''
  }
})
watch(open, (value) => {
  if (value) {
    Object.assign(form, { name: '', key: '' })
    keyEdited.value = false
  }
})

function editKey(value: string) {
  keyEdited.value = true
  form.key = value.toUpperCase()
}

async function submit() {
  try {
    const team = await create.mutateAsync({ name: form.name, key: form.key })
    open.value = false
    toast.add({ title: `Created ${team.name}`, description: `Its issues are numbered ${team.key}-1, ${team.key}-2…`, icon: 'i-lucide-box' })
    await navigateTo(`/${props.slug}/settings/teams/${team.key}`)
  } catch (cause) {
    const message = cause as { data?: { statusMessage?: string } }
    toast.add({ title: 'Could not create the team', description: message.data?.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="New team"
    description="Teams have their own issues and statuses. You join it as you create it."
  >
    <template #body>
      <UForm
        id="team-create"
        :schema="createTeamFormSchema"
        :state="form"
        class="space-y-4"
        @submit="submit"
      >
        <UFormField
          label="Name"
          name="name"
        >
          <UInput
            v-model="form.name"
            placeholder="Design"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Key"
          name="key"
          help="The prefix of its issue IDs. It can't be changed later."
        >
          <UInput
            :model-value="form.key"
            placeholder="DES"
            maxlength="5"
            class="w-28"
            @update:model-value="value => editKey(String(value))"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="open = false"
        />
        <UButton
          type="submit"
          form="team-create"
          label="Create team"
          :loading="create.isLoading.value"
        />
      </div>
    </template>
  </UModal>
</template>
