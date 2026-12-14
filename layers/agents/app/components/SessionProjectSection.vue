<script setup lang="ts">
/**
 * The project page's "Agent sessions" section (M2 S7): the project's latest sessions, "Open
 * session" for owners and admins, and the repository snippet that lets agents brief themselves.
 */
const props = defineProps<{ projectId: string }>()
const SHOWN = 5

const { slug, data: shell } = useCurrentWorkspace()
const toast = useToast()
const { data: sessions, isPending } = useSessionsQuery(slug, () => props.projectId)
const project = computed(() => shell.value?.projects.find(p => p.id === props.projectId))
const canOpen = computed(() => shell.value !== undefined && shell.value.role !== 'member')
const opening = ref(false)
const setupOpen = ref(false)

registerCommands('agents:project-session', () => ({
  id: 'project-session',
  label: 'Project',
  order: 15,
  items: canOpen.value && project.value
    ? [{ id: 'open-project-session', label: `Open an agent session for ${project.value.name}`, icon: 'i-lucide-terminal', onSelect: () => (opening.value = true) }]
    : []
}))

async function copySnippet() {
  await navigator.clipboard.writeText(AGENTS_MD_SNIPPET)
  toast.add({ title: 'Copied', description: 'Paste it into the repository\'s AGENTS.md.', icon: 'i-lucide-copy-check' })
}
</script>

<template>
  <section aria-label="Agent sessions">
    <div class="flex items-center justify-between pb-2">
      <h2 class="text-small font-medium text-highlighted">
        Agent sessions
      </h2>
      <div class="flex items-center gap-1">
        <UButton
          icon="i-lucide-book-open"
          label="Agent setup"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-expanded="setupOpen"
          @click="setupOpen = !setupOpen"
        />
        <UButton
          v-if="canOpen"
          icon="i-lucide-terminal"
          label="Open session"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="opening = true"
        />
      </div>
    </div>

    <div
      v-if="setupOpen"
      class="mb-3 space-y-2 rounded-md border border-default p-3"
    >
      <p class="text-small text-muted">
        Add this to the repository's <code>AGENTS.md</code>, so agents connected to knbun brief themselves from the branch's issue key. A Claude Code hook can load the briefing at startup: see <code>docs/agent-setup.md</code>.
      </p>
      <pre class="max-h-56 overflow-auto rounded-md bg-elevated p-3 font-mono text-mini whitespace-pre-wrap text-highlighted">{{ AGENTS_MD_SNIPPET }}</pre>
      <div class="flex justify-end">
        <UButton
          icon="i-lucide-copy"
          label="Copy snippet"
          color="neutral"
          variant="subtle"
          size="xs"
          @click="copySnippet"
        />
      </div>
    </div>

    <USkeleton
      v-if="isPending"
      class="h-8 w-full"
    />
    <p
      v-else-if="!sessions?.length"
      class="text-small text-muted"
    >
      No agent sessions yet{{ canOpen ? ': open one to start an agent here, already briefed.' : '.' }}
    </p>
    <div v-else>
      <SessionRow
        v-for="session in sessions.slice(0, SHOWN)"
        :key="session.id"
        :session="session"
      />
      <NuxtLink
        v-if="sessions.length > SHOWN"
        :to="`/${slug}/workbench`"
        class="block px-2 py-1 text-small text-muted hover:text-highlighted"
      >
        {{ sessions.length - SHOWN }} more in the Workbench
      </NuxtLink>
    </div>

    <SessionOpenModal
      v-if="canOpen && project"
      v-model:open="opening"
      :target="{ project: projectId }"
      :label="project.name"
    />
  </section>
</template>
