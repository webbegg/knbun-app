<script setup lang="ts">
defineOptions({ name: 'WorkbenchPage' })

/**
 * The Workbench (M2 S9): every agent session you can see, live. Those waiting for you come
 * first, then the rest by project. `?session=<id>` opens one in the drawer.
 */
const { slug, data: shell } = useCurrentWorkspace()
const route = useRoute()
// isPending: only before the first data; live updates refetch quietly.
const { data: sessions, isPending } = useSessionsQuery(slug)
const layout = computed(() => groupSessions(sessions.value ?? [], shell.value?.projects ?? []))

useHead({ title: 'Workbench' })

/** The session in the drawer, kept in the URL so a link (and a reload) opens it. */
const selectedId = computed<string | null>({
  get: () => typeof route.query.session === 'string' ? route.query.session : null,
  set: value => navigateTo({ query: { ...route.query, session: value ?? undefined } }, { replace: true })
})
const selected = computed(() => sessions.value?.find(s => s.id === selectedId.value))
const trail = computed(() => [
  { label: 'Workbench', to: `/${slug.value}/workbench` },
  ...selectedId.value ? [{ label: selected.value?.targetLabel ?? 'Session' }] : []
])
</script>

<template>
  <UDashboardPanel id="workbench">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <AppBreadcrumb :items="trail" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-8 py-8">
        <p class="text-small text-muted">
          Agent sessions opened from issues and projects, as they happen. An agent asking for something waits for you in its own tool; it shows up here first.
        </p>

        <div
          v-if="isPending"
          class="space-y-2"
        >
          <USkeleton
            v-for="i in 3"
            :key="i"
            class="h-10 w-full"
          />
        </div>

        <p
          v-else-if="!sessions?.length"
          class="rounded-md border border-dashed border-default px-4 py-10 text-center text-muted"
        >
          No agent sessions yet. Open one from an issue or a project.
        </p>

        <template v-else>
          <section
            v-if="layout.needsInput.length"
            aria-labelledby="needs-input"
          >
            <h2
              id="needs-input"
              class="flex items-center gap-2 pb-2 text-small font-medium text-highlighted"
            >
              <UIcon
                name="i-lucide-message-circle-question"
                class="size-4 text-warning"
              />
              Needs input · {{ layout.needsInput.length }}
            </h2>
            <SessionRow
              v-for="session in layout.needsInput"
              :key="session.id"
              :session="session"
            />
          </section>

          <section
            v-for="group in layout.groups"
            :key="group.id ?? 'none'"
            :aria-label="group.name"
          >
            <h2 class="pb-2 text-small font-medium text-highlighted">
              <NuxtLink
                v-if="group.id"
                :to="`/${slug}/project/${group.id}`"
                class="hover:underline"
              >{{ group.name }}</NuxtLink>
              <template v-else>
                {{ group.name }}
              </template>
              <span class="text-muted"> · {{ group.sessions.length }}</span>
            </h2>
            <SessionRow
              v-for="session in group.sessions"
              :key="session.id"
              :session="session"
            />
          </section>
        </template>
      </div>

      <SessionDrawer v-model:session-id="selectedId" />
    </template>
  </UDashboardPanel>
</template>
