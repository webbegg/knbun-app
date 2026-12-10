<script setup lang="ts">
import { slugify, workspaceFormSchema } from '#layers/workspace/shared/domain'

definePageMeta({ layout: 'focus' })
useHead({ title: 'Create a workspace · knbun' })

const state = reactive({ name: '', slug: '' })
const slugTouched = ref(false)

// Keep the URL in sync with the name until the user edits it by hand.
watch(() => state.name, (name) => {
  if (!slugTouched.value) {
    state.slug = slugify(name)
  }
})

const { mutateAsync, isLoading } = useCreateWorkspaceMutation()
const error = ref<string>()

async function onSubmit() {
  error.value = undefined
  try {
    const { workspace } = await mutateAsync({ name: state.name, slug: state.slug })
    await navigateTo(`/${workspace.slug}`)
  } catch (e) {
    const err = e as { data?: { statusMessage?: string } }
    error.value = err.data?.statusMessage ?? 'Could not create the workspace'
  }
}
</script>

<template>
  <div class="space-y-6">
    <div class="space-y-1 text-center">
      <h1 class="text-lg font-medium text-highlighted">
        Create a new workspace
      </h1>
      <p class="text-muted">
        Workspaces are shared environments where teams track their work.
      </p>
    </div>

    <UForm
      :schema="workspaceFormSchema"
      :state="state"
      class="space-y-3"
      @submit="onSubmit"
    >
      <UFormField
        label="Workspace name"
        name="name"
      >
        <UInput
          v-model="state.name"
          autofocus
          class="w-full"
        />
      </UFormField>
      <UFormField
        label="Workspace URL"
        name="slug"
      >
        <UInput
          v-model="state.slug"
          class="w-full"
          :ui="{ base: 'ps-15' }"
          @input="slugTouched = true"
        >
          <template #leading>
            <span class="text-dimmed">knbun/</span>
          </template>
        </UInput>
      </UFormField>

      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="error"
      />

      <UButton
        type="submit"
        block
        size="md"
        :loading="isLoading"
        label="Create workspace"
      />
    </UForm>
  </div>
</template>
