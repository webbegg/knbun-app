<script setup lang="ts">
import { TRASH_DAYS } from '#layers/issues/shared/domain'
import type { Issue } from '#layers/issues/shared/types'

defineOptions({ name: 'TrashPage' })

/** Deleted issues of your teams: open one to read it, or restore it. */
const { slug, data: shell } = useCurrentWorkspace()
const { data: issues, isPending } = useTrashQuery(slug)
const { restore } = useTrashMutations(slug)
const toast = useToast()

useHead({ title: 'Recently deleted' })

const teamOf = (issue: Issue) => shell.value?.teams.find(t => t.id === issue.teamId)
const teamKey = (issue: Issue) => teamOf(issue)?.name ?? ''
/** An archived team's trash can't be restored, and isn't purged, until it's unarchived. */
const inArchivedTeam = (issue: Issue) => teamOf(issue)?.archived ?? false
const memberName = (id: string | null) => (id && shell.value?.members.find(m => m.id === id)?.name) || 'a former member'
const DAY = 86_400_000
/** Whole days left before the purge, at least 0. */
const daysLeft = (issue: Issue) => Math.max(0, Math.ceil((issue.deletedAt! + TRASH_DAYS * DAY - Date.now()) / DAY))

/** The issue whose restore is in flight, so only its button spins. */
const busy = ref<string | null>(null)
async function restoreOne(issue: Issue) {
  busy.value = issue.id
  try {
    await restore(issue)
    toast.add({
      title: `Restored ${issue.identifier}`,
      description: issue.title,
      icon: 'i-lucide-archive-restore',
      actions: [{ label: 'Open', color: 'neutral', variant: 'outline', to: `/${slug.value}/issue/${issue.identifier}` }]
    })
  } catch {
    // The mutation already showed an error toast.
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="trash">
    <template #header>
      <UDashboardNavbar title="Recently deleted" />
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl space-y-3 py-8">
        <p class="text-small text-muted">
          Deleted issues of your teams stay here for {{ TRASH_DAYS }} days, then they are gone for good. Their numbers are never reused.
        </p>
        <div
          v-if="isPending"
          class="space-y-2"
        >
          <USkeleton
            v-for="i in 3"
            :key="i"
            class="h-12 w-full"
          />
        </div>
        <p
          v-else-if="!issues?.length"
          class="rounded-md border border-dashed border-default px-4 py-10 text-center text-muted"
        >
          Nothing has been deleted.
        </p>
        <ul
          v-else
          class="divide-y divide-default rounded-md border border-default"
          aria-label="Deleted issues"
        >
          <li
            v-for="issue in issues"
            :key="issue.id"
            class="flex items-center gap-3 px-4 py-2.5"
          >
            <NuxtLink
              :to="`/${slug}/issue/${issue.identifier}`"
              class="min-w-0 flex-1 hover:underline"
            >
              <p class="truncate text-highlighted">
                <span class="text-muted">{{ issue.identifier }}</span> {{ issue.title }}
              </p>
              <p class="text-mini text-dimmed">
                {{ teamKey(issue) }} · deleted by {{ memberName(issue.deletedBy) }} ·
                <template v-if="inArchivedTeam(issue)">
                  team archived, kept until it's unarchived
                </template>
                <template v-else>
                  {{ daysLeft(issue) }} {{ daysLeft(issue) === 1 ? 'day' : 'days' }} left
                </template>
              </p>
            </NuxtLink>
            <UButton
              v-if="!inArchivedTeam(issue)"
              label="Restore"
              icon="i-lucide-archive-restore"
              color="neutral"
              variant="ghost"
              size="xs"
              :loading="busy === issue.id"
              :aria-label="`Restore ${issue.identifier}`"
              @click="restoreOne(issue)"
            />
          </li>
        </ul>
      </div>
    </template>
  </UDashboardPanel>
</template>
