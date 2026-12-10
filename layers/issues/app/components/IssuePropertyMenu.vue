<script setup lang="ts">
import type { IssuePropertyKind, PropertyOption } from '../utils/properties'

// The filterable option list behind every property picker (chip popover and keyboard modal).
const props = defineProps<{
  kind: IssuePropertyKind
  /** Current value; undefined when several issues with different values are targeted. */
  current?: string | number | null
}>()
const emit = defineEmits<{ select: [value: string | number | null] }>()

const { team, members } = useIssueContext()

const items = computed(() => propertyOptions(props.kind, team.value, members.value).map((option, index) => ({
  ...option,
  // Number keys pick an option, like in Linear: 1 = first.
  kbds: index < 9 ? [String(index + 1)] : undefined,
  onSelect: () => emit('select', option.value)
})))

defineShortcuts(computed(() => Object.fromEntries(
  items.value.slice(0, 9).map((item, index) => [String(index + 1), { usingInput: true, handler: () => item.onSelect() }])
)))
</script>

<template>
  <UCommandPalette
    :groups="[{ id: kind, items }]"
    :placeholder="PROPERTY_META[kind].placeholder"
    :fuse="{ fuseOptions: { keys: ['label'] } }"
    class="h-auto max-h-80"
  >
    <template #item-leading="{ item }">
      <span class="flex size-5 shrink-0 items-center justify-center">
        <IssuePropertyIcon
          :kind="kind"
          :value="(item as PropertyOption).value"
        />
      </span>
    </template>
    <template #item-trailing="{ item }">
      <UIcon
        v-if="(item as PropertyOption).value === current"
        name="i-lucide-check"
        class="size-4 text-muted"
      />
      <UKbd
        v-for="kbd in (item.kbds as string[] | undefined)"
        :key="kbd"
        :value="kbd"
      />
    </template>
  </UCommandPalette>
</template>
