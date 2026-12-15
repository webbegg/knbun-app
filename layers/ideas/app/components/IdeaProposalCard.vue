<script setup lang="ts">
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { PROPOSAL_KIND_DISPLAY } from '#layers/ideas/app/utils/idea-display'
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import { AXES } from '#layers/ideas/shared/ideas'
import type { Axis } from '#layers/ideas/shared/ideas'
import { docKeys } from '#layers/docs/app/composables/useDocs'
import { decisionReady } from '#layers/ideas/app/utils/doc-load'
import { keepOfferFor } from '#layers/ideas/app/utils/keep-offer'
import { asideRequest, canReply, restoredDraft, threadState } from '#layers/ideas/app/utils/proposal-thread'

/**
 * A proposal (M4 S8, milestone D18): its idea, kind, why, what changes, the four axes as levels
 * (never a total), the evidence, and the kind's body. Owners and admins accept, edit then accept,
 * or reject; members read. The deck and the idea's panel both show it. Under it: the reply thread
 * (S9), and "Keep this for future work?" after an edited accept or a reject with a reason (S10, which
 * outlives the card). `A` puts the card aside, carrying the reply or edits begun.
 */
const props = defineProps<{
  idea: { id: string, title: string, replyingProposalId: string | null }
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
const { accept, reject, aside, unaside, refresh } = useIdeaActions(slug)
const keepOffers = useKeepOffers()
const restored = useRestoredDrafts()

const AXIS_LABELS: Record<Axis, string> = { fit: 'Fit', evidence: 'Evidence', effort: 'Effort', reversibility: 'Reversibility' }
const kind = computed(() => PROPOSAL_KIND_DISPLAY[props.proposal.kind])
const pending = computed(() => props.proposal.state === 'pending')
// A proposal put aside is decided from the Aside tray first: bring it back.
const actionable = computed(() => props.canDecide && pending.value && !props.proposal.aside)
// While a reply run is going on the idea, the server refuses every decision on it.
const thread = computed(() => threadState(props.idea, props.proposal.id))
const decidable = computed(() => actionable.value && !thread.value.locked)

// The reply being written, and edits carried over from the Aside tray.
const reply = ref('')
const carriedEdits = ref<Record<string, unknown> | null>(null)
function takeRestored() {
  const draft = restored.take(props.proposal.id)
  if (!draft) return
  const { reply: text, edits } = restoredDraft(draft)
  if (text !== '') reply.value = text
  carriedEdits.value = edits
}
takeRestored()
// A card already open (the idea's panel) gets its draft back when the proposal returns.
watch(() => props.proposal.aside, (isAside, wasAside) => {
  if (wasAside && !isAside) takeRestored()
})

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
const busy = computed(() => accept.isLoading.value || reject.isLoading.value || aside.isLoading.value)

/** The keep card for a proposal that was just decided, when there is something to keep. */
function offerKeep(decided: { proposals: readonly IdeaProposal[] }) {
  const proposal = decided.proposals.find(p => p.id === props.proposal.id)
  const offer = proposal ? keepOfferFor(props.idea, proposal) : null
  if (offer) keepOffers.add(offer)
}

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
  if (!decidable.value || busy.value || !ready.value) return
  const input = { ...edits && { edits }, ...Object.keys(baseVersions.value).length > 0 && { baseVersions: baseVersions.value } }
  try {
    const decided = await accept.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id, input })
    editing.value = false
    toast.add({ title: edits ? 'Accepted with your changes' : 'Proposal accepted', icon: 'i-lucide-circle-check' })
    offerKeep(decided)
    emit('decided')
  } catch (cause) {
    fail('Could not accept the proposal', cause, () => void doAccept(edits))
  }
}

async function doReject(reason: string) {
  if (!decidable.value || busy.value) return
  try {
    const decided = await reject.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id, input: reason === '' ? {} : { reason } })
    rejecting.value = false
    toast.add({ title: 'Proposal rejected', icon: 'i-lucide-circle-x' })
    offerKeep(decided)
    emit('decided')
  } catch (cause) {
    fail('Could not reject the proposal', cause)
  }
}

/** Takes the card out of the deck, with the reply or edits begun (`edits` from the edit dialog, else those carried over). */
async function putAside(edits: Record<string, unknown> | null = carriedEdits.value) {
  if (!decidable.value || busy.value) return
  try {
    await aside.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id, input: asideRequest(reply.value, edits) })
    editing.value = false
    reply.value = ''
    carriedEdits.value = null
    toast.add({ title: 'Put aside', description: 'It waits in the Aside tray.', icon: 'i-lucide-inbox' })
    emit('decided')
  } catch (cause) {
    fail('Could not put the proposal aside', cause)
  }
}

/** From the idea's panel, where an aside proposal still shows: back to the deck, draft kept. */
async function bringBack() {
  if (!props.canDecide || unaside.isLoading.value) return
  const draft = props.proposal.asideDraft
  if (draft) restored.put(props.proposal.id, draft)
  try {
    await unaside.mutateAsync({ ideaId: props.idea.id, proposalId: props.proposal.id })
    toast.add({ title: 'Back on the deck', icon: 'i-lucide-undo-2' })
  } catch (cause) {
    restored.take(props.proposal.id)
    fail('Could not bring it back', cause)
  }
}

// The deck's keys call these.
defineExpose({
  accept: () => doAccept(),
  edit: () => { if (decidable.value && ready.value) editing.value = true },
  reject: () => { if (decidable.value) rejecting.value = true },
  aside: () => putAside()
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
        <UBadge
          v-if="pending && proposal.aside"
          label="Put aside"
          icon="i-lucide-inbox"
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

    <IdeaProposalThread
      v-model:reply="reply"
      :idea-id="idea.id"
      :proposal="proposal"
      :can-reply="canReply(proposal, canDecide, thread) && !history"
      :running="thread.running"
    />

    <p
      v-if="actionable && thread.locked && !thread.running"
      class="text-mini text-muted"
    >
      knbun is revising another proposal of this idea. You can decide this one when it is done.
    </p>
    <p
      v-if="carriedEdits && actionable"
      class="text-mini text-muted"
    >
      Your edits from before are kept. Press Edit to continue with them.
    </p>

    <footer
      v-if="canDecide && pending && proposal.aside && !history"
      class="flex items-center justify-between gap-2"
    >
      <p class="text-mini text-muted">
        This proposal is in the Aside tray.
      </p>
      <UButton
        label="Bring back"
        icon="i-lucide-undo-2"
        color="neutral"
        variant="subtle"
        :loading="unaside.isLoading.value"
        @click="bringBack"
      />
    </footer>
    <footer
      v-else-if="actionable"
      class="flex flex-wrap items-center justify-end gap-2"
    >
      <UButton
        label="Put aside"
        color="neutral"
        variant="ghost"
        class="me-auto"
        :disabled="busy || thread.locked"
        @click="putAside()"
      >
        <template #trailing>
          <UKbd value="A" />
        </template>
      </UButton>
      <UButton
        label="Reject"
        color="neutral"
        variant="ghost"
        :disabled="busy || thread.locked"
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
        :disabled="busy || !ready || thread.locked"
        @click="editing = true"
      >
        <template #trailing>
          <UKbd value="E" />
        </template>
      </UButton>
      <UButton
        label="Accept"
        :disabled="!ready || thread.locked"
        :loading="accept.isLoading.value"
        @click="doAccept()"
      >
        <template #trailing>
          <UKbd value="enter" />
        </template>
      </UButton>
    </footer>
    <p
      v-else-if="pending && !history && !canDecide"
      class="text-mini text-muted"
    >
      Owners and admins decide proposals.
    </p>

    <IdeaEditDialog
      v-if="actionable"
      v-model:open="editing"
      :proposal="proposal"
      :busy="accept.isLoading.value || aside.isLoading.value"
      :initial-edits="carriedEdits"
      @save="edits => doAccept(edits)"
      @aside="edits => putAside(edits)"
    />
    <IdeaRejectDialog
      v-if="actionable"
      v-model:open="rejecting"
      :busy="reject.isLoading.value"
      @confirm="doReject"
    />
  </article>
</template>
