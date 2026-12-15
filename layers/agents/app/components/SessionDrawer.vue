<script setup lang="ts">
import { isFinalSessionState } from '#layers/agents/shared/sessions'
import type { SessionArtifact } from '#layers/agents/shared/sessions'
import { sessionPanels } from '#layers/agents/app/utils/session-extensions'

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
const canRevoke = computed(() => shell.value !== undefined && shell.value.role !== 'member'
  && session.value !== undefined && !isFinalSessionState(session.value.state))
/** Revoking can't be undone and cuts a running agent off, so it takes a second click. */
const confirmingRevoke = ref(false)
watch(sessionId, () => {
  confirmingRevoke.value = false
})
// The two steps swap buttons, so focus follows: to Cancel when asked, back to Revoke on cancel.
const revokeButton = useTemplateRef<{ $el: HTMLElement }>('revokeButton')
const cancelButton = useTemplateRef<{ $el: HTMLElement }>('cancelButton')
async function askRevoke(asking: boolean) {
  confirmingRevoke.value = asking
  await nextTick()
  ;(asking ? cancelButton : revokeButton).value?.$el.focus()
}
const state = computed(() => session.value ? sessionStateDisplay(session.value) : null)
/** A session knbun runs shows a conversation instead of an activity log (M3 S8). */
const isServer = computed(() => session.value?.tool === 'knbun')
const canManage = computed(() => shell.value !== undefined && shell.value.role !== 'member')
const question = computed(() => !isServer.value && session.value?.state === 'awaitingInput' ? session.value.lastActivity : null)
const projectName = computed(() => shell.value?.projects.find(p => p.id === session.value?.projectId)?.name)
/** Tabs other layers add beside the conversation (a coding session's Changes, M6 S6). */
const panels = computed(() => isServer.value && session.value ? sessionPanels(session.value.kind) : [])
const tab = ref('conversation')
watch(sessionId, () => {
  tab.value = 'conversation'
})
const tabs = computed(() => [
  { label: 'Conversation', value: 'conversation', icon: 'i-lucide-messages-square' },
  ...panels.value.map(panel => ({ label: panel.label, value: panel.id, icon: panel.icon }))
])
const activePanel = computed(() => panels.value.find(panel => panel.id === tab.value))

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

async function revokeSession() {
  if (!session.value) {
    return
  }
  try {
    await revoke.mutateAsync(session.value.id)
    confirmingRevoke.value = false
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

        <!-- A running chat's summary is its last answer, already in the conversation. -->
        <section
          v-if="session.summary && (!isServer || isFinalSessionState(session.state))"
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

        <UTabs
          v-if="panels.length"
          v-model="tab"
          :items="tabs"
          :content="false"
          variant="link"
          size="sm"
        />

        <component
          :is="activePanel.component"
          v-if="activePanel"
          :key="`${session.id}-${activePanel.id}`"
          :session="session"
          :can-manage="canManage"
        />
        <SessionConversation
          v-else-if="isServer"
          :key="session.id"
          :session="session"
          :can-manage="canManage"
        />

        <section
          v-else
          aria-label="Activity"
        >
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
          v-if="canRevoke && !confirmingRevoke"
          class="flex justify-end"
        >
          <UButton
            ref="revokeButton"
            icon="i-lucide-octagon-x"
            label="Revoke session"
            color="error"
            variant="subtle"
            @click="askRevoke(true)"
          />
        </div>
        <div
          v-else-if="canRevoke"
          class="space-y-2 rounded-md border border-error/40 p-3"
          role="group"
          aria-labelledby="revoke-question"
        >
          <p
            id="revoke-question"
            class="text-small"
          >
            {{ isServer
              ? 'Revoke this session? A running answer stops at once and the session ends. This can\'t be undone.'
              : 'Revoke this session? Its token stops working at once and the agent is cut off. This can\'t be undone.' }}
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              ref="cancelButton"
              label="Cancel"
              color="neutral"
              variant="subtle"
              @click="askRevoke(false)"
            />
            <UButton
              icon="i-lucide-octagon-x"
              label="Revoke"
              color="error"
              :loading="revoke.isLoading.value"
              @click="revokeSession"
            />
          </div>
        </div>
      </div>
    </template>
  </USlideover>
</template>
