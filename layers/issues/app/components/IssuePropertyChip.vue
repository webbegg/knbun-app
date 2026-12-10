<script setup lang="ts">
import type { IssuePropertyKind } from '../utils/properties'

// Inline property control: the current value as an icon (optionally with its label) that opens the picker.
const props = defineProps<{
  kind: IssuePropertyKind
  value: string | number | null
  withLabel?: boolean
}>()
const emit = defineEmits<{ select: [value: string | number | null] }>()

const open = ref(false)
const { team, members } = useIssueContext()

const label = computed(() => propertyOptions(props.kind, team.value, members.value).find(o => o.value === props.value)?.label ?? '')

function select(value: string | number | null) {
  open.value = false
  if (value !== props.value) {
    emit('select', value)
  }
}
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 4 }"
    :ui="{ content: 'w-64 p-0' }"
  >
    <UButton
      color="neutral"
      :variant="withLabel ? 'outline' : 'ghost'"
      size="xs"
      :square="!withLabel"
      :aria-label="`${PROPERTY_META[kind].label}: ${label}`"
      :class="withLabel ? 'rounded-full text-mini' : 'p-1'"
      @click.stop
    >
      <IssuePropertyIcon
        :kind="kind"
        :value="value"
      />
      <span
        v-if="withLabel"
        class="truncate"
      >{{ label }}</span>
    </UButton>

    <template #content>
      <IssuePropertyMenu
        :kind="kind"
        :current="value"
        @select="select"
      />
    </template>
  </UPopover>
</template>
