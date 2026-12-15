<script setup lang="ts">
import { wordDiff } from '#layers/ui/app/utils/word-diff'
import { GATE_LINE, fieldRows, readinessStatus } from '#layers/readiness/app/utils/readiness-display'

/**
 * The issue page's Readiness section (M5 S4, S5): the verdict and total, the nine fields with
 * their reasons (those holding it first), "Check readiness" for anyone who sees the issue, and,
 * for owners and admins below the gate, "Research this". A research session's proposed
 * description shows here as a diff to accept, edit or reject. Live `issue` changes refresh it.
 */
const props = defineProps<{ identifier: string, issueId: string }>()

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { data: readiness } = useIssueReadinessQuery(slug, () => props.identifier)
const { data: proposal } = useDescriptionProposalQuery(slug, () => props.identifier)
const { data: issue } = useIssueQuery(slug, () => props.identifier)
const { check, research, accept, reject } = useReadinessActions(slug, () => props.identifier)

const canManage = computed(() => shell.value?.role === 'owner' || shell.value?.role === 'admin')
const status = computed(() => readinessStatus(readiness.value ?? null))
const rows = computed(() => fieldRows(readiness.value ?? null))
const canResearch = computed(() => canManage.value && readiness.value?.verdict === 'needsInfo')
const expanded = ref(false)
const shownRows = computed(() => expanded.value ? rows.value : rows.value.filter(row => row.holding))

const editing = ref(false)
const draft = ref('')
const rejecting = ref(false)
const reason = ref('')
const diff = computed(() => proposal.value ? wordDiff(issue.value?.description ?? proposal.value.baseDescription, proposal.value.description) : null)
const stale = computed(() => !!proposal.value && !!issue.value && issue.value.description !== proposal.value.baseDescription)

function fail(title: string, cause: unknown) {
  const failure = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: failure.data?.statusMessage ?? failure.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function checkNow() {
  try {
    await check.mutateAsync()
  } catch (cause) {
    fail('Could not check readiness', cause)
  }
}

async function researchNow() {
  try {
    const { session } = await research.mutateAsync()
    toast.add({ title: 'Research started', description: 'Its proposed description will show here.', icon: 'i-lucide-search', actions: [{ label: 'Open session', to: `/${slug.value}/workbench?session=${session.id}` }] })
  } catch (cause) {
    fail('Could not start research', cause)
  }
}

function startEdit() {
  draft.value = proposal.value?.description ?? ''
  editing.value = true
}

async function acceptProposal(description?: string) {
  if (!proposal.value) return
  try {
    await accept.mutateAsync({ proposalId: proposal.value.id, ...description !== undefined && { description } })
    editing.value = false
    toast.add({ title: 'Description updated', icon: 'i-lucide-check' })
  } catch (cause) {
    fail('Could not update the description', cause)
  }
}

async function rejectProposal() {
  if (!proposal.value) return
  try {
    await reject.mutateAsync({ proposalId: proposal.value.id, reason: reason.value.trim() || undefined })
    rejecting.value = false
    reason.value = ''
  } catch (cause) {
    fail('Could not reject the proposal', cause)
  }
}

registerCommands('readiness:issue', () => ({
  id: 'readiness',
  label: 'Readiness',
  order: 6,
  items: [
    { id: 'check-readiness', label: 'Check readiness', icon: 'i-lucide-list-checks', onSelect: () => void checkNow(), disabled: check.isLoading.value, disabledReason: 'Checking already' },
    {
      id: 'research-issue',
      label: 'Research this issue',
      icon: 'i-lucide-search',
      onSelect: () => void researchNow(),
      disabled: !canResearch.value,
      disabledReason: canManage.value ? 'Only for an issue that needs info' : 'Only owners and admins can start research'
    }
  ]
}))
</script>

<template>
  <section
    class="space-y-3"
    aria-labelledby="readiness-title"
  >
    <div class="flex flex-wrap items-center gap-2">
      <h2
        id="readiness-title"
        class="text-small font-medium text-highlighted"
      >
        Readiness
      </h2>
      <UBadge
        :label="status.label"
        :color="status.tone"
        variant="subtle"
        size="sm"
      />
      <span
        v-if="readiness?.total != null"
        class="font-mono text-mini text-muted"
      >{{ readiness.total }} of 18</span>
      <span
        v-if="readiness?.outOfDate"
        class="text-mini text-dimmed"
      >Out of date: the text changed since</span>
      <UIcon
        v-if="status.busy"
        name="i-lucide-loader-circle"
        class="size-3.5 animate-spin text-dimmed"
        aria-label="Checking"
      />
      <span class="flex-1" />
      <UButton
        label="Check readiness"
        icon="i-lucide-list-checks"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="check.isLoading.value"
        @click="checkNow"
      />
      <UButton
        v-if="canResearch"
        label="Research this"
        icon="i-lucide-search"
        size="xs"
        color="neutral"
        variant="outline"
        :loading="research.isLoading.value"
        @click="researchNow"
      />
    </div>

    <p
      v-if="readiness?.abstainReason"
      class="text-mini text-muted"
    >
      The last check gave no score: {{ readiness.abstainReason }}.
    </p>
    <p
      v-if="!readiness"
      class="text-mini text-muted"
    >
      Backlog issues are checked after they're created or their text changes. {{ GATE_LINE }}
    </p>

    <dl
      v-if="shownRows.length"
      class="grid grid-cols-[10rem_2.5rem_1fr] gap-x-3 gap-y-1.5 text-small"
    >
      <template
        v-for="row in shownRows"
        :key="row.field"
      >
        <dt :class="row.holding ? 'text-highlighted' : 'text-muted'">
          {{ row.label }}
        </dt>
        <dd
          class="font-mono text-mini"
          :class="row.score === 0 ? 'text-warning' : 'text-muted'"
        >
          {{ row.score }}/2
        </dd>
        <dd class="text-toned">
          {{ row.reason }}
        </dd>
      </template>
    </dl>
    <UButton
      v-if="rows.length && rows.some(row => !row.holding)"
      :label="expanded ? 'Show only what holds it' : 'Show all nine'"
      size="xs"
      color="neutral"
      variant="link"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    />

    <div
      v-if="proposal"
      class="space-y-2 rounded-md border border-default p-3"
    >
      <div class="flex flex-wrap items-center gap-2">
        <UIcon
          name="i-lucide-file-pen-line"
          class="size-4 text-muted"
        />
        <span class="text-small font-medium text-highlighted">Proposed description</span>
        <NuxtLink
          v-if="proposal.researchDoc"
          :to="`/${slug}/doc/${proposal.researchDoc.id}`"
          class="text-mini text-muted underline hover:text-highlighted"
        >{{ proposal.researchDoc.title }}</NuxtLink>
      </div>
      <p class="text-small text-toned">
        {{ proposal.why }}
      </p>
      <p
        v-if="stale"
        class="text-mini text-warning"
        role="alert"
      >
        The description changed since this was proposed: accepting it is refused. Check readiness again, or reject it.
      </p>

      <UTextarea
        v-if="editing"
        v-model="draft"
        autoresize
        :rows="6"
        class="w-full"
        aria-label="Edit the proposed description"
      />
      <p
        v-else-if="diff && !diff.tooLong"
        class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 text-small text-toned"
      >
        <template
          v-for="(segment, index) in diff.segments"
          :key="index"
        >
          <del
            v-if="segment.type === 'removed'"
            class="text-muted line-through"
          >{{ segment.text }}</del>
          <ins
            v-else-if="segment.type === 'added'"
            class="bg-success/15 text-highlighted no-underline"
          >{{ segment.text }}</ins>
          <span v-else>{{ segment.text }}</span>
        </template>
      </p>
      <pre
        v-else
        class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-small text-toned"
      >{{ proposal.description }}</pre>

      <div
        v-if="rejecting"
        class="flex flex-wrap items-center gap-2"
      >
        <UInput
          v-model="reason"
          placeholder="Why not (optional)"
          size="sm"
          class="min-w-56 flex-1"
          aria-label="Why reject it"
          @keydown.enter="rejectProposal"
        />
        <UButton
          label="Reject"
          size="xs"
          color="neutral"
          variant="outline"
          :loading="reject.isLoading.value"
          @click="rejectProposal"
        />
        <UButton
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="rejecting = false"
        />
      </div>
      <div
        v-else-if="canManage"
        class="flex flex-wrap items-center gap-2"
      >
        <UButton
          :label="editing ? 'Accept my edit' : 'Accept'"
          icon="i-lucide-check"
          size="xs"
          :disabled="stale"
          :loading="accept.isLoading.value"
          @click="acceptProposal(editing ? draft : undefined)"
        />
        <UButton
          v-if="!editing"
          label="Edit"
          icon="i-lucide-pencil"
          size="xs"
          color="neutral"
          variant="outline"
          :disabled="stale"
          @click="startEdit"
        />
        <UButton
          v-else
          label="Cancel"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="editing = false"
        />
        <UButton
          v-if="!editing"
          label="Reject"
          icon="i-lucide-x"
          size="xs"
          color="neutral"
          variant="ghost"
          @click="rejecting = true"
        />
      </div>
    </div>
  </section>
</template>
