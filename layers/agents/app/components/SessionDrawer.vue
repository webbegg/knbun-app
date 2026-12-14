<script setup lang="ts">
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { SessionArtifact } from '#layers/agents/shared/sessions'

/** One session (M2 S9): its state, the question it waits on, summary, activity and artifacts; revoke for owners and admins. */
const sessionId = defineModel<string | null>('sessionId', { required: true })

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { data: session, isPending, error } = useSessionQuery(slug, sessionId)
const { revoke } = useSessionActions(slug)
const open = computed({
  get: () => sessionId.value !== null,
  set: (value) => {
    if (!value) {
      sessionId.value = null
    }
  }
})
const canRevoke = computed(() => shell.value?.role !== 'member' && session.value !== undefined && !isFinalSessionState(session.value.state))
const state = computed(() => session.value ? SESSION_STATE_DISPLAY[session.value.state] : null)
const question = computed(() => session.value?.state === 'awaitingInput' ? session.value.lastActivity : null)
const projectName = computed(() => shell.value?.projects.find(p => p.id === session.value?.projectId)?.name)

const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function artifactLink(artifact: SessionArtifact): { to: string, external: boolean } | null {
  if (artifact.url) {
    return { to: artifact.url, external: true }
  }
  if (artifact.issue) {
    return { to: `/${slug.value}/issue/${artifact.issue}`, external: false }
  }
  if (artifact.documentId) {
    return { to: `/${slug.value}/doc/${artifact.documentId}`, external: false }
  }
  return null
}

async function confirmRevoke() {
  if (!session.value) {
    return
  }
  try {
    await revoke.mutateAsync(session.value.id)
    toast.add({ title: 'Session revoked', description: 'Its token stops working now.', icon: 'i-lucide-key-round' })
  } catch (cause) {
    const failure = cause as { data?: { message?: string } }
    toast.add({ title: 'Could not revoke the session', description: failure.data?.message, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="session ? session.targetLabel : 'Session'"
    :description="session ? `${session.agent.name} in ${TOOL_NAMES[session.tool]}${projectName ? ` · ${projectName}` : ''}` : undefined"
  >
    <template #body>
      <p
        v-if="error"
        class="text-muted"
      >
        This session isn't there, or you can't see it.
      </p>
      <div
        v-else-if="isPending || !session"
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
            v-if="state"
            :color="state.color"
            variant="subtle"
            :icon="state.icon"
            :label="state.label"
          />
          <span class="text-small text-muted">
            Opened {{ formatRelativeTime(session.createdAt) }}{{ session.createdBy ? ` by ${session.createdBy.name}` : '' }}
          </span>
          <NuxtLink
            v-if="session.issue"
            :to="`/${slug}/issue/${session.issue}`"
            class="text-small text-muted underline hover:text-highlighted"
          >Open {{ session.issue }}</NuxtLink>
          <NuxtLink
            v-else-if="session.targetKind === 'project' && session.projectId"
            :to="`/${slug}/project/${session.projectId}`"
            class="text-small text-muted underline hover:text-highlighted"
          >Open the project</NuxtLink>
        </div>

        <UAlert
          v-if="question"
          color="warning"
          variant="subtle"
          icon="i-lucide-message-circle-question"
          :title="`Waiting for you in ${TOOL_NAMES[session.tool]}`"
          :description="question.body"
        />

        <section
          v-if="session.summary"
          aria-label="Summary"
        >
          <h3 class="pb-1 text-small font-medium text-highlighted">
            {{ session.state === 'complete' ? `Summary${session.outcome === 'failed' ? ' (failed)' : ''}` : 'Why it ended' }}
          </h3>
          <p class="whitespace-pre-wrap">
            {{ session.summary }}
          </p>
        </section>

        <section
          v-if="session.artifacts.length"
          aria-label="Artifacts"
        >
          <h3 class="pb-1 text-small font-medium text-highlighted">
            Artifacts
          </h3>
          <ul class="space-y-1">
            <li
              v-for="artifact in session.artifacts"
              :key="artifact.id"
              class="flex min-w-0 items-center gap-2"
            >
              <UIcon
                :name="ARTIFACT_ICONS[artifact.kind]"
                class="size-4 shrink-0 text-muted"
              />
              <NuxtLink
                v-if="artifactLink(artifact)"
                :to="artifactLink(artifact)!.to"
                :external="artifactLink(artifact)!.external"
                :target="artifactLink(artifact)!.external ? '_blank' : undefined"
                rel="noopener noreferrer"
                class="truncate hover:underline"
              >{{ artifact.title ?? artifact.url ?? artifact.issue ?? 'Document' }}</NuxtLink>
            </li>
          </ul>
        </section>

        <section aria-label="Activity">
          <h3 class="pb-1 text-small font-medium text-highlighted">
            Activity
          </h3>
          <p
            v-if="session.activities.length === 0"
            class="text-small text-muted"
          >
            {{ session.state === 'pending' ? 'Nothing yet: the agent hasn\'t connected.' : 'No activity reported.' }}
          </p>
          <ol
            v-else
            class="space-y-3"
          >
            <li
              v-for="activity in session.activities"
              :key="activity.id"
              class="flex gap-2"
            >
              <UIcon
                :name="ACTIVITY_DISPLAY[activity.kind].icon"
                class="mt-0.5 size-4 shrink-0 text-muted"
                :aria-label="ACTIVITY_DISPLAY[activity.kind].label"
              />
              <div class="min-w-0">
                <p class="whitespace-pre-wrap break-words">
                  {{ activity.body }}
                </p>
                <p class="text-mini text-dimmed">
                  {{ ACTIVITY_DISPLAY[activity.kind].label }} · {{ time.format(activity.createdAt) }}
                </p>
              </div>
            </li>
          </ol>
        </section>

        <div
          v-if="canRevoke"
          class="flex justify-end"
        >
          <UButton
            icon="i-lucide-octagon-x"
            label="Revoke session"
            color="error"
            variant="subtle"
            :loading="revoke.isLoading.value"
            @click="confirmRevoke"
          />
        </div>
      </div>
    </template>
  </USlideover>
</template>
