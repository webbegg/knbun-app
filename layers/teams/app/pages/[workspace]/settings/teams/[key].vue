<script setup lang="ts">
import { canManageTeams, teamMembershipRefusal } from '#layers/teams/shared/teams'
import type { Member } from '#layers/workspace/shared/types'

defineOptions({ name: 'TeamSettingsPage' })

/**
 * One team: its name, who is in it, and archiving. Owners and admins rename, move anyone and
 * archive; anyone joins or leaves. An archived team is frozen until it is unarchived.
 */
const route = useRoute()
const { slug, data: shell } = useCurrentWorkspace()
const { user } = useUserSession()
const toast = useToast()
const { query, rename, addMember, removeMember, setArchived } = useTeams(slug)

const key = computed(() => String(route.params.key ?? '').toUpperCase())
const team = computed(() => query.data.value?.find(t => t.key === key.value))
const missing = computed(() => query.data.value !== undefined && !team.value)
const me = computed(() => ({ id: user.value?.id ?? '', role: shell.value?.role ?? 'member' as const }))
const canManage = computed(() => canManageTeams(me.value.role))
const archived = computed(() => team.value?.archived ?? false)
const confirmingArchive = ref(false)

const name = ref('')
watch(team, (value) => {
  if (value) {
    name.value = value.name
  }
}, { immediate: true })

const people = computed(() => shell.value?.members ?? [])
const inTeam = computed(() => people.value.filter(p => team.value?.memberIds.includes(p.id)))
/** Who could be added: everyone else in the workspace for managers, only themselves for members. */
const addable = computed(() => people.value
  .filter(p => !team.value?.memberIds.includes(p.id) && !teamMembershipRefusal(me.value, p.id))
  .map(p => ({ label: p.id === me.value.id ? `${p.name} (you)` : p.name, value: p.id, icon: p.kind === 'agent' ? 'i-lucide-bot' : 'i-lucide-user' })))

function fail(title: string, cause: unknown) {
  const message = cause as { data?: { statusMessage?: string } }
  toast.add({ title, description: message.data?.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function saveName() {
  const current = team.value
  if (!current || !name.value.trim() || name.value.trim() === current.name) {
    return
  }
  try {
    await rename.mutateAsync({ key: current.key, name: name.value })
    toast.add({ title: 'Team renamed', icon: 'i-lucide-check' })
  } catch (cause) {
    fail('Could not rename the team', cause)
  }
}

/** The picker is an action, not a field: it empties again after each pick. */
const picked = ref<string | undefined>()
watch(picked, (userId) => {
  if (userId) {
    picked.value = undefined
    add(userId)
  }
})

async function add(userId: string) {
  const person = people.value.find(p => p.id === userId)
  try {
    await addMember.mutateAsync({ key: key.value, userId })
    toast.add({ title: userId === me.value.id ? `You joined ${team.value?.name}` : `Added ${person?.name}`, icon: 'i-lucide-user-plus' })
  } catch (cause) {
    fail('Could not add them', cause)
  }
}

async function archive(value: boolean) {
  const current = team.value
  if (!current) {
    return
  }
  try {
    await setArchived.mutateAsync({ key: current.key, archived: value })
    confirmingArchive.value = false
    toast.add({
      title: value ? `${current.name} archived` : `${current.name} unarchived`,
      description: value ? 'It\'s hidden from the sidebar and its issues are read-only.' : undefined,
      icon: value ? 'i-lucide-archive' : 'i-lucide-archive-restore'
    })
  } catch (cause) {
    fail(value ? 'Could not archive the team' : 'Could not unarchive the team', cause)
  }
}

async function remove(person: Member) {
  const self = person.id === me.value.id
  try {
    await removeMember.mutateAsync({ key: key.value, userId: person.id })
    toast.add({
      title: self ? `You left ${team.value?.name}` : `Removed ${person.name}`,
      description: self ? 'Your issues in it are now unassigned.' : 'Their issues in it are now unassigned.',
      icon: 'i-lucide-user-minus'
    })
  } catch (cause) {
    fail(self ? 'Could not leave the team' : 'Could not remove them', cause)
  }
}
</script>

<template>
  <UDashboardPanel id="team-settings">
    <template #header>
      <UDashboardNavbar :title="team?.name ?? 'Team'">
        <template #leading>
          <UButton
            :to="`/${slug}/settings/teams`"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="All teams"
          />
        </template>
        <template #right>
          <UButton
            v-if="team && me.id && team.memberIds.includes(me.id)"
            :to="`/${slug}/team/${team.key}`"
            icon="i-lucide-layers"
            label="Issues"
            color="neutral"
            variant="ghost"
            size="sm"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div
        v-if="missing"
        class="py-16 text-center text-muted"
      >
        No team with the key {{ key }}.
      </div>
      <div
        v-else-if="team"
        class="mx-auto w-full max-w-2xl space-y-8 py-8"
      >
        <UAlert
          v-if="archived"
          color="warning"
          variant="subtle"
          icon="i-lucide-archive"
          title="This team is archived"
          :description="canManage ? 'Its issues are read-only, and it can\'t be renamed or joined. Unarchive it to change anything.' : 'Its issues are read-only. Owners and admins can unarchive it.'"
          :actions="canManage ? [{ label: 'Unarchive', color: 'neutral', variant: 'outline', icon: 'i-lucide-archive-restore', loading: setArchived.isLoading.value, onClick: () => archive(false) }] : []"
        />
        <section class="space-y-3">
          <h2 class="text-xs font-medium text-muted">
            Team
          </h2>
          <form
            class="flex items-end gap-2"
            @submit.prevent="saveName"
          >
            <UFormField
              label="Name"
              class="flex-1"
            >
              <UInput
                v-model="name"
                :disabled="!canManage || archived"
                aria-label="Team name"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Key">
              <UInput
                :model-value="team.key"
                disabled
                aria-label="Team key"
                class="w-20"
              />
            </UFormField>
            <UButton
              v-if="canManage && !archived"
              type="submit"
              label="Save"
              :disabled="!name.trim() || name.trim() === team.name"
              :loading="rename.isLoading.value"
            />
          </form>
          <p class="text-mini text-dimmed">
            The key is the prefix of the team's issue IDs ({{ team.key }}-1), so it stays as it is.
          </p>
        </section>

        <section class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h2 class="text-xs font-medium text-muted">
              Members · {{ inTeam.length }}
            </h2>
            <USelectMenu
              v-if="addable.length && !archived"
              v-model="picked"
              :items="addable"
              value-key="value"
              :placeholder="canManage ? 'Add someone' : 'Join'"
              :search-input="canManage ? { placeholder: 'Search people' } : false"
              icon="i-lucide-user-plus"
              size="xs"
              class="w-44"
              aria-label="Add to team"
            />
          </div>
          <p
            v-if="!inTeam.length"
            class="rounded-md border border-dashed border-default px-4 py-6 text-center text-muted"
          >
            Nobody is in this team yet.
          </p>
          <ul
            v-else
            class="divide-y divide-default rounded-md border border-default"
            aria-label="Team members"
          >
            <li
              v-for="person in inTeam"
              :key="person.id"
              class="flex items-center gap-3 px-4 py-2.5"
            >
              <UAvatar
                :alt="person.name"
                :icon="person.kind === 'agent' ? 'i-lucide-bot' : undefined"
                size="sm"
              />
              <p class="min-w-0 flex-1 truncate text-highlighted">
                {{ person.name }}
                <span
                  v-if="person.id === me.id"
                  class="text-dimmed"
                >(you)</span>
              </p>
              <UButton
                v-if="!archived && !teamMembershipRefusal(me, person.id)"
                :label="person.id === me.id ? 'Leave' : 'Remove'"
                color="neutral"
                variant="ghost"
                size="xs"
                :aria-label="person.id === me.id ? 'Leave team' : `Remove ${person.name}`"
                @click="remove(person)"
              />
            </li>
          </ul>
        </section>

        <section
          v-if="canManage && !archived"
          class="space-y-3"
        >
          <h2 class="text-xs font-medium text-muted">
            Archive
          </h2>
          <div class="flex items-center justify-between gap-4 rounded-md border border-default px-4 py-3">
            <p class="text-small text-muted">
              Hides the team from the sidebar and makes its issues read-only. Nothing is deleted, and you can unarchive it anytime.
            </p>
            <UButton
              label="Archive team"
              icon="i-lucide-archive"
              color="neutral"
              variant="outline"
              size="sm"
              @click="confirmingArchive = true"
            />
          </div>
        </section>
      </div>
      <div
        v-else
        class="mx-auto max-w-2xl space-y-2 py-8"
      >
        <USkeleton
          v-for="i in 4"
          :key="i"
          class="h-10 w-full"
        />
      </div>
      <UModal
        v-model:open="confirmingArchive"
        :title="`Archive ${team?.name}?`"
        description="Its issues stay readable from their links and the teams settings, but nobody can change them until it's unarchived."
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              label="Cancel"
              color="neutral"
              variant="ghost"
              @click="confirmingArchive = false"
            />
            <UButton
              label="Archive team"
              icon="i-lucide-archive"
              color="warning"
              :loading="setArchived.isLoading.value"
              @click="archive(true)"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
