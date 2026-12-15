<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { PROPOSAL_KIND_DISPLAY } from '#layers/ideas/app/utils/idea-display'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { AXES } from '#layers/ideas/shared/ideas'
import type { Axis } from '#layers/ideas/shared/ideas'
import { docKeys } from '#layers/docs/app/composables/useDocs'
import { decisionReady } from '#layers/ideas/app/utils/doc-load'

/**
 * A proposal (M4 S8, milestone D18): its idea, kind, why, what changes, the four axes as levels
 * (never a total), the evidence, and the kind's body. Owners and admins accept, edit then accept,
 * or reject; members read. The deck and the idea's panel both show it.
 */
const props = defineProps<{
  idea: { id: string, title: string }
  proposal: IdeaProposal
  researchDoc: { id: string, title: string } | null
  canDecide: boolean
  /** Show the idea's title above the proposal (the deck does; the idea's own panel does not). */
  showIdea?: boolean
  /** An earlier evaluation's proposal: read-only, never decided. */
  history?: boolean
}>()
const emit = defineEmits<{ decided: [], openIdea: [id: string] }>()

const { slug } = useCurrentWorkspace()
const toast = useToast()
const queryCache = useQueryCache()
const { accept, reject, refresh } = useIdeaActions(slug)

const AXIS_LABELS: Record<Axis, string> = { fit: 'Fit', evidence: 'Evidence', effort: 'Effort', reversibility: 'Reversibility' }
const kind = computed(() => PROPOSAL_KIND_DISPLAY[props.proposal.kind])
const pending = computed(() => props.proposal.state === 'pending')
const actionable = computed(() => props.canDecide && pending.value)

// The document versions the diffs showed: accepting names them, so a document that moved on is refused.
const shown = reactive(new Map<string, number | null>())
const wantedDocs = computed(() => props.proposal.kind === 'enrich_project'
  ? (props.proposal.payload as unknown as { documents: { documentId: string | null }[] }).documents.flatMap(d => d.documentId === null ? [] : [d.documentId])
  : [])
watch(() => props.proposal.id, () => shown.clear())
const ready = computed(() => decisionReady(wantedDocs.value, shown))
const baseVersions = computed(() => Object.fromEntries([...shown].flatMap(([id, version]) => version === null ? [] : [[id, version] as const])))

const editing = ref(false)
const rejecting = ref(false)
const busy = computed(() => accept.isLoading.value || reject.isLoading.value)

function reload() {
  void refresh()
  void queryCache.invalidateQueries({ key: docKeys.root(slug.value) })
}

function fail(title: string, cause: unknown, again?: () => void) {
  const failure = ideaFailure(cause)
  toast.add({
    title: failure.retry ? failure.title : title,
    description: failure.description,
    color: 'error',
    icon: 'i-lucide-circle-alert',
    ...failure.retry && again ? { actions: [{ label: 'Accept again', onClick: again }] } : {},
    ...failure.reload ? { actions: [{ label: 'Reload', onClick: reload }] } : {}
  })
}

async function doAccept(edits?: Record<string, unknown>) {
  if (!actionable.value || busy.value || !ready.value) return
  const input = { ...edits && { edits }, ...Object.keys(baseVersions.value).length > 0 && { baseVersions: baseVersions.value } }
  try {
    await accept.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id, input })
    editing.value = false
    toast.add({ title: edits ? 'Accepted with your changes' : 'Proposal accepted', icon: 'i-lucide-circle-check' })
    emit('decided')
  } catch (cause) {
    fail('Could not accept the proposal', cause, () => void doAccept(edits))
  }
}

async function doReject(reason: string) {
  if (!actionable.value || busy.value) return
  try {
    await reject.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id, input: reason === '' ? {} : { reason } })
    rejecting.value = false
    toast.add({ title: 'Proposal rejected', icon: 'i-lucide-circle-x' })
    emit('decided')
  } catch (cause) {
    fail('Could not reject the proposal', cause)
  }
}

// The deck's keys call these.
defineExpose({
  accept: () => doAccept(),
  edit: () => { if (actionable.value && ready.value) editing.value = true },
  reject: () => { if (actionable.value) rejecting.value = true }
})

const STATE_LABELS = { pending: 'Pending', accepted: 'Accepted', edited: 'Accepted with changes', rejected: 'Rejected' } as const
</script>

<template>
  <article
    class="space-y-4 rounded-lg border border-default bg-default p-4"
    :aria-label="`${kind.label}: ${proposal.why}`"
  >
    <header class="space-y-1">
      <button
        v-if="showIdea"
        type="button"
        class="block max-w-full truncate text-start text-small text-muted hover:text-highlighted hover:underline"
        @click="emit('openIdea', idea.id)"
      >
        {{ idea.title }}
      </button>
      <div class="flex flex-wrap items-center gap-2">
        <UBadge
          :label="kind.label"
          :icon="kind.icon"
          color="neutral"
          variant="subtle"
        />
        <UBadge
          v-if="!pending"
          :label="STATE_LABELS[proposal.state]"
          :color="proposal.state === 'rejected' ? 'error' : 'success'"
          variant="subtle"
        />
        <UBadge
          v-if="proposal.revisedAt"
          label="Revised"
          color="neutral"
          variant="outline"
        />
      </div>
      <p class="text-regular font-medium text-highlighted">
        {{ proposal.why }}
      </p>
    </header>

    <section aria-labelledby="what-changes">
      <h3
        id="what-changes"
        class="pb-1 text-mini font-medium text-muted"
      >
        What changes
      </h3>
      <ul class="list-disc space-y-0.5 ps-5 text-small text-toned">
        <li
          v-for="(change, index) in proposal.changes"
          :key="index"
        >
          {{ change }}
        </li>
      </ul>
    </section>

    <section aria-label="How it rates">
      <dl class="grid gap-2 sm:grid-cols-2">
        <div
          v-for="axis in AXES"
          :key="axis"
          class="rounded-md border border-default p-2"
        >
          <dt class="flex items-center justify-between gap-2 text-mini text-muted">
            {{ AXIS_LABELS[axis] }}
            <UBadge
              :label="proposal.axes[axis].level"
              color="neutral"
              variant="subtle"
              size="sm"
              class="capitalize"
            />
          </dt>
          <dd class="text-mini text-toned">
            {{ proposal.axes[axis].reason }}
          </dd>
        </div>
      </dl>
    </section>

    <section aria-labelledby="evidence">
      <h3
        id="evidence"
        class="pb-1 text-mini font-medium text-muted"
      >
        Evidence
      </h3>
      <NuxtLink
        v-if="researchDoc"
        :to="`/${slug}/doc/${researchDoc.id}`"
        target="_blank"
        class="inline-flex items-center gap-1 text-small text-toned underline hover:text-highlighted"
      >
        <UIcon
          name="i-lucide-file-search"
          class="size-4"
        />
        {{ researchDoc.title }}
      </NuxtLink>
      <p
        v-else
        class="text-small text-muted"
      >
        No research document is attached.
      </p>
    </section>

    <IdeaProposalBody
      :proposal="proposal"
      @shown="(id, version) => shown.set(id, version)"
    />

    <UAlert
      v-if="pending && proposal.applyError"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="The last attempt did not finish"
      :description="`${proposal.applyError}. Accept again to apply what is missing.`"
    />
    <p
      v-if="proposal.state === 'rejected' && proposal.rejectReason"
      class="text-small text-muted"
    >
      Reason: {{ proposal.rejectReason }}
    </p>

    <footer
      v-if="actionable"
      class="flex flex-wrap items-center justify-end gap-2"
    >
      <UButton
        label="Reject"
        color="neutral"
        variant="ghost"
        :disabled="busy"
        @click="rejecting = true"
      >
        <template #trailing>
          <UKbd value="X" />
        </template>
      </UButton>
      <UButton
        label="Edit"
        color="neutral"
        variant="subtle"
        :disabled="busy || !ready"
        @click="editing = true"
      >
        <template #trailing>
          <UKbd value="E" />
        </template>
      </UButton>
      <UButton
        label="Accept"
        :disabled="!ready"
        :loading="accept.isLoading.value"
        @click="doAccept()"
      >
        <template #trailing>
          <UKbd value="enter" />
        </template>
      </UButton>
    </footer>
    <p
      v-else-if="pending && !history"
      class="text-mini text-muted"
    >
      Owners and admins decide proposals.
    </p>

    <IdeaEditDialog
      v-if="actionable"
      v-model:open="editing"
      :proposal="proposal"
      :busy="accept.isLoading.value"
      @save="edits => doAccept(edits)"
    />
    <IdeaRejectDialog
      v-if="actionable"
      v-model:open="rejecting"
      :busy="reject.isLoading.value"
      @confirm="doReject"
    />
  </article>
</template>
