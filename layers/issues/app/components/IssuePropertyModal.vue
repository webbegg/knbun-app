<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'
import type { IssuePropertyKind } from '../utils/properties'

// Keyboard entry point for a property (S / P / A): a centred picker applied to every target.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{
  kind: IssuePropertyKind
  targets: Issue[]
}>()

const { update } = useIssueContext()

const current = computed(() => {
  const values = new Set(props.targets.map(issue => propertyValue(issue, props.kind)))
  return values.size === 1 ? [...values][0] : undefined
})

const title = computed(() => props.targets.length === 1
  ? props.targets[0]!.identifier
  : `${props.targets.length} issues`)

function select(value: string | number | null) {
  open.value = false
  update(props.targets.filter(issue => propertyValue(issue, props.kind) !== value), propertyPatch(props.kind, value))
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="PROPERTY_META[kind].label"
    :ui="{ content: 'max-w-lg top-[20%] translate-y-0 sm:top-[20%]', header: 'hidden' }"
  >
    <template #content>
      <div class="px-3 pt-3">
        <UBadge
          color="neutral"
          variant="soft"
          size="sm"
          :label="title"
        />
      </div>
      <IssuePropertyMenu
        :kind="kind"
        :current="current"
        @select="select"
      />
    </template>
  </UModal>
</template>
