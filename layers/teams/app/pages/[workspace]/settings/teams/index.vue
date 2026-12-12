<script setup lang="ts">
import { canManageTeams } from '#layers/teams/shared/teams'
import type { TeamSummary } from '#layers/teams/shared/teams'

defineOptions({ name: 'TeamsSettingsPage' })

/** Every team in the workspace. Anyone joins or leaves; owners and admins create them. */
const { slug, data: shell } = useCurrentWorkspace()
const { user } = useUserSession()
const toast = useToast()
const { query, addMember, removeMember } = useTeams(slug)
const { data: teams, isPending } = query

const canCreate = computed(() => shell.value !== undefined && canManageTeams(shell.value.role))
const creating = ref(false)

// "Create team" in the palette lands here with ?new=1.
const route = useRoute()
watch([() => route.query.new, canCreate], ([value, allowed]) => {
  if (value && allowed) {
    creating.value = true
    navigateTo({ query: { ...route.query, new: undefined } }, { replace: true })
  }
}, { immediate: true })
const myId = computed(() => user.value?.id ?? '')
const isIn = (team: TeamSummary) => team.memberIds.includes(myId.value)
/** The team whose join/leave request is in flight, so only its button spins. */
const busy = ref<string | null>(null)

async function toggle(team: TeamSummary) {
  busy.value = team.key
  const joining = !isIn(team)
  try {
    await (joining ? addMember : removeMember).mutateAsync({ key: team.key, userId: myId.value })
    toast.add({
      title: joining ? `You joined ${team.name}` : `You left ${team.name}`,
      description: joining ? undefined : 'Your issues in it are now unassigned.',
      icon: joining ? 'i-lucide-log-in' : 'i-lucide-log-out'
    })
  } catch (cause) {
    const message = cause as { data?: { statusMessage?: string } }
    toast.add({ title: joining ? 'Could not join' : 'Could not leave', description: message.data?.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <UDashboardPanel id="teams">
    <template #header>
      <UDashboardNavbar title="Teams">
        <template #right>
          <UButton
            v-if="canCreate"
            icon="i-lucide-plus"
            label="New team"
            size="sm"
            @click="creating = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl space-y-3 py-8">
        <h2 class="text-xs font-medium text-muted">
          Teams{{ teams ? ` · ${teams.length}` : '' }}
        </h2>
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
        <ul
          v-else
          class="divide-y divide-default rounded-md border border-default"
          aria-label="Teams"
        >
          <li
            v-for="team in teams"
            :key="team.id"
            class="flex items-center gap-3 px-4 py-2.5"
          >
            <UIcon
              name="i-lucide-box"
              class="size-4 text-dimmed"
            />
            <NuxtLink
              :to="`/${slug}/settings/teams/${team.key}`"
              class="min-w-0 flex-1 hover:underline"
            >
              <p class="flex items-center gap-2 truncate text-highlighted">
                {{ team.name }}
                <UBadge
                  v-if="team.archived"
                  label="Archived"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </p>
              <p class="text-mini text-dimmed">
                {{ team.key }} · {{ team.memberIds.length }} {{ team.memberIds.length === 1 ? 'member' : 'members' }}
              </p>
            </NuxtLink>
            <UButton
              v-if="!team.archived"
              :label="isIn(team) ? 'Leave' : 'Join'"
              :color="isIn(team) ? 'neutral' : 'primary'"
              :variant="isIn(team) ? 'ghost' : 'soft'"
              size="xs"
              :loading="busy === team.key"
              :aria-label="`${isIn(team) ? 'Leave' : 'Join'} ${team.name}`"
              @click="toggle(team)"
            />
          </li>
        </ul>
      </div>

      <TeamCreateModal
        v-model:open="creating"
        :slug="slug"
      />
    </template>
  </UDashboardPanel>
</template>
