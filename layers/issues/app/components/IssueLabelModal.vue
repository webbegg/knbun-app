<script setup lang="ts">
import type { Issue } from '#layers/issues/shared/types'

// Keyboard entry point for labels (L): a centred picker that toggles a label on every target.
const open = defineModel<boolean>('open', { default: false })
const props = defineProps<{ targets: Issue[] }>()

const { slug, team, update, labelById } = useIssueContext()

// The targets as they are now: the ones passed in are a snapshot from when the picker
// opened, but toggles, undos and other people's changes land in the team's issue list.
const { data: teamIssues } = useTeamIssuesQuery(slug, () => team.value.key)
const live = computed(() => {
  const current = new Map((teamIssues.value ?? []).map(issue => [issue.id, issue]))
  return props.targets.map(issue => current.get(issue.id) ?? issue)
})

const selected = computed(() => labelsOnAll(live.value))
const partial = computed(() => labelsOnSome(live.value))

const title = computed(() => props.targets.length === 1 ? props.targets[0]!.identifier : `${props.targets.length} issues`)

closeOnEscape(open)

function toggle(labelId: string) {
  const changes = toggleLabelPatches(live.value, labelId)
  if (changes.length === 0) {
    return
  }
  const patches = new Map(changes.map(change => [change.issue.id, change.patch]))
  const name = labelById.value.get(labelId)?.name ?? 'label'
  const removed = changes[0]!.issue.labelIds.includes(labelId)
  const subject = changes.length === 1 ? changes[0]!.issue.identifier : `${changes.length} issues`
  update(changes.map(change => change.issue), issue => patches.get(issue.id) ?? null, {
    title: removed ? `Removed ${name} from ${subject}` : `Added ${name} to ${subject}`
  })
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add labels"
    :ui="{ content: 'max-w-lg top-[20%] translate-y-0 sm:top-[20%]', header: 'hidden' }"
  >
    <template #content>
      <div class="contents">
        <div class="px-3 pt-3">
          <UBadge
            color="neutral"
            variant="soft"
            size="sm"
            :label="title"
          />
        </div>
        <IssueLabelMenu
          :selected="selected"
          :partial="partial"
          @toggle="toggle"
        />
      </div>
    </template>
  </UModal>
</template>
