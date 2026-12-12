<script setup lang="ts">
// The filterable label list behind every label picker (L, chips, the create modal).
// Picking a label toggles it and keeps the list open, so several can be set in a row.
// Typing a name no label has offers to create it, then toggles it on like a pick.
const props = defineProps<{
  /** Labels every target has (checked). */
  selected: readonly string[]
  /** Labels only some targets have (shown with a dash). */
  partial?: readonly string[]
}>()
const emit = defineEmits<{ toggle: [labelId: string] }>()

const { slug, labels } = useIssueContext()
const toast = useToast()
const searchTerm = ref('')
const creating = ref(false)

const labelItems = computed(() => labels.value.map(label => ({
  id: label.id,
  label: label.name,
  color: label.color,
  onSelect: () => {
    emit('toggle', label.id)
    // Ready for the next label, like Linear.
    searchTerm.value = ''
  }
})))

const create = labelCreator()
const toCreate = computed(() => create && labelToCreate(searchTerm.value, labels.value))

async function createAndToggle(name: string) {
  if (!create || creating.value) {
    return
  }
  creating.value = true
  try {
    const label = await create(slug.value, name)
    emit('toggle', label.id)
    searchTerm.value = ''
  } catch (cause) {
    const description = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
    toast.add({ title: `Could not create ${name}`, description, color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    creating.value = false
  }
}

const groups = computed(() => [
  { id: 'labels', items: labelItems.value },
  ...toCreate.value
    ? [{
        id: 'create',
        ignoreFilter: true,
        items: [{
          id: 'create-label',
          label: `Create label "${toCreate.value}"`,
          icon: 'i-lucide-plus',
          loading: creating.value,
          onSelect: (event: Event) => {
            // Not a pick: keep it out of the palette's selection.
            event.preventDefault()
            void createAndToggle(toCreate.value!)
          }
        }]
      }]
    : [],
  {
    id: 'manage',
    ignoreFilter: true,
    items: [{ id: 'manage', label: labels.value.length ? 'Manage labels' : 'Create labels in settings', icon: 'i-lucide-settings-2', to: `/${slug.value}/settings/labels` }]
  }
])

// The palette's own check marks follow this (multiple selection, controlled here).
const checked = computed(() => labelItems.value.filter(item => props.selected.includes(item.id)))
</script>

<template>
  <UCommandPalette
    v-model:search-term="searchTerm"
    :model-value="checked"
    multiple
    by="id"
    :groups="groups"
    placeholder="Add labels…"
    :fuse="{ fuseOptions: { keys: ['label'] } }"
    class="h-auto max-h-80"
  >
    <template #item-leading="{ item }">
      <span class="flex size-5 shrink-0 items-center justify-center">
        <IssueLabelDot
          v-if="'color' in item"
          :color="String(item.color)"
        />
        <UIcon
          v-else-if="item.loading"
          name="i-lucide-loader-circle"
          class="size-4 animate-spin text-dimmed"
        />
        <UIcon
          v-else-if="item.icon"
          :name="item.icon"
          class="size-4 text-dimmed"
        />
      </span>
    </template>
    <template #item-trailing="{ item }">
      <UIcon
        v-if="partial?.includes(String(item.id))"
        name="i-lucide-minus"
        class="size-4 text-dimmed"
      />
    </template>
  </UCommandPalette>
</template>
