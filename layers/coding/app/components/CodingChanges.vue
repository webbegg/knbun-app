<script setup lang="ts">
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { SessionDetail } from '#layers/agents/shared/sessions'
import { DIFF_FILES_MAX, PR_BODY_MAX, PR_TITLE_MAX } from '#layers/coding/shared/api'
import { FILE_STATUS_DISPLAY, patchLines, unseenFilesNote } from '#layers/coding/app/utils/coding-display'
import { diffRefetcher } from '#layers/coding/app/utils/diff-refetch'

/**
 * A coding session's Changes (M6 S5, S6): its working copy against the commit it started from,
 * file by file; for owners and admins, Open PR (knbun commits, pushes and opens a draft PR) and
 * Discard. Once the PR is open, a link to it. Refetches as the agent's runs end.
 */
const props = defineProps<{ session: SessionDetail, canManage: boolean }>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { data: diff, isPending, error, refetch } = useCodingDiffQuery(slug, () => props.session.id)
const { openPr, discard } = useCodingActions(slug)

// Each activity may have changed the copy: refetched, throttled during a run; at once when it ends.
const refetcher = diffRefetcher(() => void refetch())
watch(() => props.session.activities.length, () => refetcher.activity())
watch(() => props.session.running, (running, was) => {
  if (was && !running) refetcher.runEnded()
})
onBeforeUnmount(refetcher.dispose)

const ended = computed(() => isFinalSessionState(props.session.state))
const unseenNote = computed(() => unseenFilesNote(diff.value?.files.length ?? 0))
const shownFiles = computed(() => diff.value?.files.slice(0, DIFF_FILES_MAX) ?? [])
const unseenFiles = computed(() => diff.value?.files.slice(DIFF_FILES_MAX) ?? [])
const canAct = computed(() => props.canManage && !ended.value && diff.value?.open === true)
const blocked = computed(() => props.session.running
  ? 'The agent is still working'
  : diff.value && diff.value.totals.files === 0 ? 'There are no changes yet' : null)

const composing = ref(false)
const title = ref('')
const body = ref('')
const confirmingDiscard = ref(false)
const defaultTitle = computed(() => props.session.issue ? `${props.session.issue}: …` : 'The issue\'s identifier and title')

async function submitPr() {
  try {
    const { prUrl } = await openPr.mutateAsync({ sessionId: props.session.id, title: title.value.trim() || undefined, body: body.value.trim() || undefined })
    composing.value = false
    toast.add({ title: 'Draft PR opened', description: prUrl, icon: 'i-lucide-git-pull-request', actions: [{ label: 'Open it', to: prUrl, target: '_blank' }] })
  } catch (cause) {
    toast.add({ title: 'Could not open the PR', description: failureOf(cause).message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

async function discardChanges() {
  try {
    await discard.mutateAsync(props.session.id)
    confirmingDiscard.value = false
    toast.add({ title: 'Changes discarded', description: 'The working copy and its branch are gone.', icon: 'i-lucide-trash-2' })
  } catch (cause) {
    toast.add({ title: 'Could not discard', description: failureOf(cause).message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

const LINE_CLASS = {
  hunk: 'text-info',
  add: 'bg-success/10 text-success',
  del: 'bg-error/10 text-error',
  context: 'text-default',
  meta: 'text-dimmed italic'
} as const

registerCommands('coding:session', () => ({
  id: 'coding-session',
  label: 'Coding session',
  order: 14,
  items: props.canManage
    ? [
        {
          id: 'open-pr',
          label: 'Open a draft PR from these changes',
          icon: 'i-lucide-git-pull-request',
          onSelect: () => (composing.value = true),
          disabled: !canAct.value || blocked.value !== null,
          disabledReason: blocked.value ?? 'This coding session has ended'
        },
        {
          id: 'discard-coding',
          label: 'Discard these changes',
          icon: 'i-lucide-trash-2',
          onSelect: () => (confirmingDiscard.value = true),
          disabled: !canAct.value || props.session.running,
          disabledReason: props.session.running ? 'The agent is still working' : 'This coding session has ended'
        }
      ]
    : []
}))
</script>

<template>
  <section
    aria-label="Changes"
    class="space-y-4"
  >
    <p
      v-if="error"
      class="text-small text-error"
    >
      Could not read the changes: {{ failureOf(error).message ?? 'try again' }}
    </p>
    <div
      v-else-if="isPending || !diff"
      class="space-y-2"
    >
      <USkeleton class="h-6 w-1/2" />
      <USkeleton class="h-24 w-full" />
    </div>

    <template v-else>
      <UAlert
        v-if="diff.prUrl"
        color="success"
        variant="subtle"
        icon="i-lucide-git-pull-request"
        title="Draft PR opened"
      >
        <template #description>
          <NuxtLink
            :to="diff.prUrl"
            external
            target="_blank"
            rel="noopener noreferrer"
            class="underline"
          >{{ diff.prUrl }}</NuxtLink>
        </template>
      </UAlert>
      <p
        v-else-if="!diff.open"
        class="text-small text-muted"
      >
        This session has ended: its working copy and branch are gone.
      </p>

      <div
        v-if="diff.open"
        class="flex flex-wrap items-center gap-2 text-small text-muted"
      >
        <UIcon
          name="i-lucide-git-branch"
          class="size-4"
        />
        <code class="text-highlighted">{{ diff.branch }}</code>
        <span>· {{ diff.totals.files }} file{{ diff.totals.files === 1 ? '' : 's' }}</span>
        <span class="text-success">+{{ diff.totals.insertions }}</span>
        <span class="text-error">−{{ diff.totals.deletions }}</span>
        <span class="flex-1" />
        <template v-if="canAct && !composing && !confirmingDiscard">
          <UButton
            icon="i-lucide-trash-2"
            label="Discard"
            color="neutral"
            variant="subtle"
            size="xs"
            :disabled="session.running"
            @click="confirmingDiscard = true"
          />
          <UButton
            icon="i-lucide-git-pull-request"
            label="Open PR"
            size="xs"
            :disabled="blocked !== null"
            :title="blocked ?? undefined"
            @click="composing = true"
          />
        </template>
      </div>

      <div
        v-if="confirmingDiscard && canAct"
        class="space-y-2 rounded-md border border-error/40 p-3"
        role="group"
        aria-labelledby="discard-question"
      >
        <p
          id="discard-question"
          class="text-small"
        >
          Discard these changes? The session ends, and its working copy and branch are deleted. This can't be undone.
        </p>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="subtle"
            @click="confirmingDiscard = false"
          />
          <UButton
            icon="i-lucide-trash-2"
            label="Discard"
            color="error"
            :loading="discard.isLoading.value"
            @click="discardChanges"
          />
        </div>
      </div>

      <form
        v-if="composing && canAct"
        class="space-y-3 rounded-md border border-default p-3"
        aria-label="Open a draft PR"
        @submit.prevent="submitPr"
      >
        <p class="text-small text-muted">
          knbun commits every change as you, pushes {{ diff.branch }} and opens a draft PR with this server's GitHub account. The session then ends.
        </p>
        <UFormField label="Title">
          <UInput
            v-model="title"
            :maxlength="PR_TITLE_MAX"
            :placeholder="defaultTitle"
            aria-label="PR title"
            class="w-full"
          />
        </UFormField>
        <UFormField
          label="Description"
          hint="Optional; the issue's link and the tests are added"
        >
          <UTextarea
            v-model="body"
            :maxlength="PR_BODY_MAX"
            :rows="3"
            autoresize
            aria-label="PR description"
            class="w-full"
          />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="subtle"
            @click="composing = false"
          />
          <UButton
            type="submit"
            icon="i-lucide-git-pull-request"
            label="Open draft PR"
            :loading="openPr.isLoading.value"
            :disabled="blocked !== null"
          />
        </div>
      </form>

      <UAlert
        v-if="diff.open && unseenNote"
        color="warning"
        variant="subtle"
        icon="i-lucide-eye-off"
        :description="unseenNote"
      />
      <p
        v-if="diff.open && diff.files.length === 0"
        class="text-small text-muted"
      >
        No changes yet.
      </p>
      <ul
        v-else-if="diff.open"
        class="space-y-2"
      >
        <li
          v-for="file in shownFiles"
          :key="file.path"
        >
          <details class="rounded-md border border-default">
            <summary class="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-small select-none hover:bg-elevated">
              <UIcon
                :name="FILE_STATUS_DISPLAY[file.status].icon"
                :class="['size-4 shrink-0', FILE_STATUS_DISPLAY[file.status].iconClass]"
                :aria-label="FILE_STATUS_DISPLAY[file.status].label"
              />
              <span class="min-w-0 flex-1 truncate font-mono text-mini">
                <template v-if="file.oldPath">{{ file.oldPath }} → </template>{{ file.path }}
              </span>
              <span
                v-if="!file.binary"
                class="shrink-0 text-mini"
              >
                <span class="text-success">+{{ file.insertions }}</span>
                <span class="text-error">−{{ file.deletions }}</span>
              </span>
            </summary>
            <p
              v-if="file.binary"
              class="px-3 py-2 text-small text-muted"
            >
              Binary file
            </p>
            <p
              v-else-if="file.tooLarge"
              class="px-3 py-2 text-small text-muted"
            >
              Too large to show
            </p>
            <pre
              v-else-if="file.patch"
              class="max-h-96 overflow-auto border-t border-default font-mono text-mini"
            ><div
              v-for="(line, index) in patchLines(file.patch)"
              :key="index"
              :class="['px-2 whitespace-pre', LINE_CLASS[line.kind]]"
            >{{ line.text }}</div></pre>
          </details>
        </li>
        <li v-if="unseenFiles.length > 0">
          <!-- Paths only: setup's untracked output can be thousands of files. -->
          <details class="rounded-md border border-default">
            <summary class="cursor-pointer px-2 py-1.5 text-small select-none hover:bg-elevated">
              {{ unseenFiles.length }} more file{{ unseenFiles.length === 1 ? '' : 's' }}
            </summary>
            <ul class="max-h-96 overflow-auto border-t border-default px-3 py-2 font-mono text-mini">
              <li
                v-for="file in unseenFiles"
                :key="file.path"
                class="truncate"
              >
                {{ FILE_STATUS_DISPLAY[file.status].label }} {{ file.oldPath ? `${file.oldPath} → ` : '' }}{{ file.path }}
              </li>
            </ul>
          </details>
        </li>
      </ul>
    </template>
  </section>
</template>
