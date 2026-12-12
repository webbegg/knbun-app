<script setup lang="ts">
import { COMMENT_MAX } from '#layers/issues/shared/detail'
import type { Issue, TimelineEntry } from '#layers/issues/shared/types'

// Activity: creation, property changes and comments in time order, then the comment box.
const props = defineProps<{
  issue: Issue
  /** The team's issues, to name parents in "made this a sub-issue of …". */
  teamIssues: readonly Issue[]
}>()

const { slug, team, memberById, labelById, projectById, milestoneById } = useIssueContext()
const { user } = useUserSession()
const { data: entries } = useIssueTimelineQuery(slug, () => props.issue.identifier)
const { add, edit, remove } = useCommentMutations(slug, () => props.issue.identifier)

const lookup = computed<ActivityLookup>(() => {
  const states = new Map(team.value.states.map(s => [s.id, s.name]))
  const identifiers = new Map(props.teamIssues.map(i => [i.id, i.identifier]))
  return {
    stateName: id => states.get(id),
    memberName: id => memberById.value.get(id)?.name,
    issueIdentifier: id => identifiers.get(id),
    labelName: id => labelById.value.get(id)?.name,
    projectName: id => projectById.value.get(id)?.name,
    milestoneName: id => milestoneById.value.get(id)?.name
  }
})

const actorName = (id: string) => memberById.value.get(id)?.name ?? 'Former member'

function sentence(entry: TimelineEntry) {
  return entry.kind === 'activity' ? describeActivity(entry, lookup.value) : 'created the issue'
}

const composer = ref('')
const composerKey = ref(0)
const tooLong = computed(() => composer.value.trim().length > COMMENT_MAX)
const canSubmit = computed(() => composer.value.trim().length > 0 && !tooLong.value)

function resetComposer(body: string) {
  composer.value = body
  composerKey.value++ // remount: an editor's content and selection don't follow a reset model
}

function submit() {
  const body = composer.value.trim()
  if (!canSubmit.value || !user.value) {
    return
  }
  const now = Date.now()
  resetComposer('')
  add({ input: { body }, draft: { kind: 'comment', id: `draft-${crypto.randomUUID()}`, authorId: user.value.id, body, createdAt: now, updatedAt: now } })
    .catch(() => {
      // The toast explains the failure; give the text back unless something new was typed.
      if (!composer.value.trim()) {
        resetComposer(body)
      }
    })
}
</script>

<template>
  <section
    aria-label="Activity"
    class="space-y-3"
  >
    <h2 class="text-small font-medium text-muted">
      Activity
    </h2>

    <ol class="space-y-3">
      <li
        v-for="entry in entries ?? []"
        :key="entry.id"
      >
        <IssueComment
          v-if="entry.kind === 'comment'"
          :comment="entry"
          @edit="edit({ id: entry.id, input: { body: $event } })"
          @delete="remove(entry.id)"
        />
        <p
          v-else
          class="flex items-center gap-2 ps-1 text-mini text-muted"
        >
          <IssueAssigneeAvatar :member="memberById.get(entry.actorId)" />
          <span>
            <span class="font-medium text-default">{{ actorName(entry.actorId) }}</span>
            {{ sentence(entry) }}
            <span class="text-dimmed">· {{ formatRelativeTime(entry.createdAt) }}</span>
          </span>
        </p>
      </li>
    </ol>

    <form
      class="rounded-lg border border-default px-3 py-2 focus-within:border-accented"
      @submit.prevent="submit"
      @keydown.meta.enter.prevent="submit"
      @keydown.ctrl.enter.prevent="submit"
    >
      <IssueMarkdownEditor
        :key="composerKey"
        v-model="composer"
        placeholder="Leave a comment…"
        class="min-h-10"
      />
      <div class="flex items-center justify-end gap-2">
        <span
          v-if="tooLong"
          class="text-mini text-error"
        >Comments are limited to {{ COMMENT_MAX.toLocaleString('en-US') }} characters</span>
        <UButton
          type="submit"
          icon="i-lucide-arrow-up"
          size="xs"
          square
          aria-label="Comment"
          :disabled="!canSubmit"
        />
      </div>
    </form>
  </section>
</template>
