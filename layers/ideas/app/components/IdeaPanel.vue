<script setup lang="ts">
import { IDEA_GROUPS } from '#layers/ideas/app/utils/idea-groups'
import { evaluationStatus, formatReferenceTime, REFERENCE_ICONS, REFERENCE_KIND_LABELS, splitRounds } from '#layers/ideas/app/utils/idea-display'
import { ideaFailure } from '#layers/ideas/app/utils/idea-errors'
import { canDecide, canDeleteIdea, ideaActions } from '#layers/ideas/app/utils/idea-rights'

/**
 * One idea (M4 S8): the note and its references, the answer, the research document, the
 * evaluation's cost and state, the question while it waits, the actions (Evaluate now, Evaluate
 * again, delete) and its proposals, the earlier rounds folded under "Earlier evaluations".
 */
const ideaId = defineModel<string | null>('ideaId', { required: true })

const { slug, data: shell } = useCurrentWorkspace()
const { user } = useUserSession()
const toast = useToast()
const { data: idea, isPending, error } = useIdeaQuery(slug, ideaId)
const { evaluate, reopen, answer, remove } = useIdeaActions(slug)

const open = computed({
  get: () => ideaId.value !== null,
  set: (value) => {
    if (!value) ideaId.value = null
  }
})

const role = computed(() => shell.value?.role)
const manage = computed(() => canDecide(role.value))
const stateDisplay = computed(() => IDEA_GROUPS.find(g => g.key === idea.value?.state))
const status = computed(() => idea.value ? evaluationStatus(idea.value) : null)
const question = computed(() => idea.value?.evaluation?.state === 'awaitingInput' ? idea.value.evaluation.question : null)
const actions = computed(() => idea.value ? ideaActions(idea.value.state, idea.value.evaluation?.state === 'awaitingInput', role.value) : null)
const mayDelete = computed(() => idea.value ? canDeleteIdea(role.value, idea.value.createdBy?.id ?? null, user.value?.id) : false)
const rounds = computed(() => idea.value ? splitRounds(idea.value) : { current: [], earlier: [] })

function fail(title: string, cause: unknown) {
  const failure = ideaFailure(cause)
  toast.add({ title, description: failure.description, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function evaluateNow() {
  if (!idea.value) return
  try {
    await evaluate.mutateAsync(idea.value.id)
    toast.add({ title: 'Evaluation started', icon: 'i-lucide-sparkles' })
  } catch (cause) {
    fail('Could not evaluate the idea', cause)
  }
}

async function evaluateAgain() {
  if (!idea.value) return
  try {
    await reopen.mutateAsync(idea.value.id)
    toast.add({ title: 'Evaluating again', icon: 'i-lucide-sparkles' })
  } catch (cause) {
    fail('Could not evaluate again', cause)
  }
}

const reply = ref('')
watch(ideaId, () => {
  reply.value = ''
  confirmingDelete.value = false
})
async function sendAnswer() {
  if (!idea.value || reply.value.trim() === '') return
  try {
    await answer.mutateAsync({ ideaId: idea.value.id, body: reply.value.trim() })
    reply.value = ''
    toast.add({ title: 'Answer sent', icon: 'i-lucide-send' })
  } catch (cause) {
    fail('Could not send the answer', cause)
  }
}

const confirmingDelete = ref(false)
async function confirmDelete() {
  if (!idea.value) return
  try {
    await remove.mutateAsync(idea.value.id)
    confirmingDelete.value = false
    ideaId.value = null
    toast.add({ title: 'Idea deleted', icon: 'i-lucide-trash-2' })
  } catch (cause) {
    fail('Could not delete the idea', cause)
  }
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="idea ? idea.title : 'Idea'"
    description="An idea, what knbun found and what it proposes."
    :ui="{ content: 'max-w-2xl' }"
  >
    <template #body>
      <p
        v-if="error"
        class="text-muted"
      >
        This idea isn't there, or you can't see it.
      </p>
      <div
        v-else-if="isPending || !idea"
        class="space-y-2"
      >
        <USkeleton class="h-6 w-1/3" />
        <USkeleton class="h-24 w-full" />
      </div>
      <div
        v-else
        class="space-y-6"
      >
        <div class="flex flex-wrap items-center gap-2">
          <UBadge
            v-if="stateDisplay"
            :label="stateDisplay.label"
            :icon="stateDisplay.icon"
            color="neutral"
            variant="subtle"
          />
          <span class="text-small text-muted">
            Captured {{ formatRelativeTime(idea.createdAt) }}{{ idea.createdBy ? ` by ${idea.createdBy.name}` : '' }}
          </span>
        </div>

        <UAlert
          v-if="idea.state === 'new' && idea.evaluationNote"
          color="neutral"
          variant="subtle"
          icon="i-lucide-info"
          :description="idea.evaluationNote"
        />
        <UAlert
          v-if="idea.state === 'archived' && idea.archivedReason"
          color="neutral"
          variant="subtle"
          icon="i-lucide-archive"
          title="Archived"
          :description="idea.archivedReason"
        />

        <section
          v-if="idea.state === 'evaluating' && question"
          aria-label="Question from the evaluation"
          class="space-y-2"
        >
          <UAlert
            color="warning"
            variant="subtle"
            icon="i-lucide-message-circle-question"
            title="knbun needs your answer"
            :description="question"
          />
          <form
            v-if="actions?.answer"
            class="space-y-2"
            @submit.prevent="sendAnswer"
          >
            <UTextarea
              v-model="reply"
              autoresize
              :rows="3"
              class="w-full"
              placeholder="Your answer"
              aria-label="Your answer"
              @keydown.meta.enter.prevent="sendAnswer"
              @keydown.ctrl.enter.prevent="sendAnswer"
            />
            <div class="flex justify-end">
              <UButton
                type="submit"
                label="Send answer"
                icon="i-lucide-send"
                :disabled="reply.trim() === ''"
                :loading="answer.isLoading.value"
              />
            </div>
          </form>
          <p
            v-else
            class="text-mini text-muted"
          >
            Owners and admins answer questions.
          </p>
        </section>

        <section aria-labelledby="idea-note">
          <h3
            id="idea-note"
            class="pb-1 text-mini font-medium text-muted"
          >
            Note
          </h3>
          <p class="whitespace-pre-wrap text-small text-highlighted">
            {{ idea.note }}
          </p>
        </section>

        <section
          v-if="idea.references.length"
          aria-labelledby="idea-refs"
        >
          <h3
            id="idea-refs"
            class="pb-1 text-mini font-medium text-muted"
          >
            References
          </h3>
          <ul class="space-y-1">
            <li
              v-for="reference in idea.references"
              :key="reference.id"
              class="flex items-center gap-2 text-small"
            >
              <UIcon
                :name="REFERENCE_ICONS[reference.kind]"
                class="size-4 shrink-0 text-muted"
                :aria-label="REFERENCE_KIND_LABELS[reference.kind]"
              />
              <a
                :href="reference.url"
                target="_blank"
                rel="noopener noreferrer"
                class="min-w-0 truncate text-toned underline hover:text-highlighted"
              >{{ reference.title ?? reference.url }}</a>
              <span
                v-if="reference.timestampSeconds !== null"
                class="shrink-0 font-mono text-mini text-muted"
              >at {{ formatReferenceTime(reference.timestampSeconds) }}</span>
            </li>
          </ul>
        </section>

        <section
          v-if="idea.answer || idea.researchDoc || status"
          aria-labelledby="idea-research"
          class="space-y-2"
        >
          <h3
            id="idea-research"
            class="text-mini font-medium text-muted"
          >
            Evaluation
          </h3>
          <p
            v-if="idea.answer"
            class="text-regular text-highlighted"
          >
            {{ idea.answer }}
          </p>
          <NuxtLink
            v-if="idea.researchDoc"
            :to="`/${slug}/doc/${idea.researchDoc.id}`"
            class="inline-flex items-center gap-1 text-small text-toned underline hover:text-highlighted"
          >
            <UIcon
              name="i-lucide-file-search"
              class="size-4"
            />
            {{ idea.researchDoc.title }}
          </NuxtLink>
          <p
            v-if="status"
            class="flex items-center gap-1.5 text-small text-muted"
          >
            <UIcon
              v-if="status.running"
              name="i-lucide-loader-circle"
              class="size-4 animate-spin"
            />
            {{ status.label }} · <span class="font-mono">{{ status.cost }}</span>
          </p>
        </section>

        <div class="flex flex-wrap items-center gap-2">
          <UButton
            v-if="actions?.evaluate"
            label="Evaluate now"
            icon="i-lucide-sparkles"
            :loading="evaluate.isLoading.value"
            @click="evaluateNow"
          />
          <UButton
            v-if="actions?.evaluateAgain"
            label="Evaluate again"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="subtle"
            :loading="reopen.isLoading.value"
            @click="evaluateAgain"
          />
          <UButton
            v-if="mayDelete"
            label="Delete"
            icon="i-lucide-trash-2"
            color="neutral"
            variant="ghost"
            @click="confirmingDelete = true"
          />
        </div>

        <section
          v-if="rounds.current.length"
          aria-labelledby="idea-proposals"
          class="space-y-3"
        >
          <h3
            id="idea-proposals"
            class="text-mini font-medium text-muted"
          >
            Proposals
          </h3>
          <IdeaProposalCard
            v-for="proposal in rounds.current"
            :key="proposal.id"
            :idea="idea"
            :proposal="proposal"
            :research-doc="idea.researchDoc"
            :can-decide="manage"
          />
        </section>

        <IdeaKeepList :idea-id="idea.id" />

        <details
          v-if="rounds.earlier.length"
          class="rounded-md border border-default p-3"
        >
          <summary class="cursor-pointer text-small font-medium text-highlighted">
            Earlier evaluations · {{ rounds.earlier.length }}
          </summary>
          <div class="space-y-4 pt-3">
            <section
              v-for="earlier in rounds.earlier"
              :key="earlier.round"
              :aria-label="`Evaluation ${earlier.round}`"
              class="space-y-3"
            >
              <h4 class="text-mini font-medium text-muted">
                Evaluation {{ earlier.round }}
              </h4>
              <IdeaProposalCard
                v-for="proposal in earlier.proposals"
                :key="proposal.id"
                :idea="idea"
                :proposal="proposal"
                :research-doc="null"
                :can-decide="false"
                history
              />
            </section>
          </div>
        </details>

        <p class="text-mini text-dimmed">
          Last changed {{ dateTime.format(idea.updatedAt) }}
        </p>
      </div>

      <UModal
        v-model:open="confirmingDelete"
        title="Delete this idea?"
        description="Its references and proposals are deleted with it, and a running evaluation is stopped. Documents and issues already created stay. This can't be undone."
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              label="Cancel"
              @click="confirmingDelete = false"
            />
            <UButton
              color="error"
              label="Delete idea"
              :loading="remove.isLoading.value"
              @click="confirmDelete"
            />
          </div>
        </template>
      </UModal>
    </template>
  </USlideover>
</template>
