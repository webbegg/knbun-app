<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { MEMBER_ROLES } from '#layers/workspace/shared/domain'
import type { MemberRole } from '#layers/workspace/shared/domain'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'
import { removalRefusal, roleChangeRefusal } from '#layers/members/shared/members'
import type { WorkspaceMember } from '#layers/members/shared/members'

/** Everyone in the workspace. Owners and admins change roles and remove people; anyone can leave. */
const props = defineProps<{ slug: string, myRole: MemberRole }>()

const toast = useToast()
const queryCache = useQueryCache()
const { user } = useUserSession()
const { query, changeRole, remove } = useMembers(() => props.slug)
const { data: members, isLoading } = query

const roleLabels: Record<MemberRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' }
const me = computed(() => ({ id: user.value?.id ?? '', role: props.myRole }))

/** The server refuses this too; the UI just doesn't offer it. */
const isLastOwner = (member: WorkspaceMember) =>
  member.role === 'owner' && (members.value ?? []).filter(m => m.role === 'owner').length === 1

/** The roles the actor may give this person; just their own when it isn't theirs to change. */
function roleChoices(member: WorkspaceMember) {
  if (isLastOwner(member)) {
    return [{ label: roleLabels.owner, value: 'owner' as const }]
  }
  return MEMBER_ROLES
    .filter(role => role === member.role || !roleChangeRefusal(me.value, member, role))
    .map(role => ({ label: roleLabels[role], value: role }))
}

/** Who is about to be removed (or leaving), waiting for confirmation. */
const removing = ref<WorkspaceMember | null>(null)
const leaving = computed(() => removing.value?.id === me.value.id)

function actions(member: WorkspaceMember): DropdownMenuItem[] {
  if (member.kind === 'agent') {
    return [{ label: 'Manage agents', icon: 'i-lucide-bot', to: `/${props.slug}/settings/agents` }]
  }
  if (removalRefusal(me.value, member)) {
    return []
  }
  const self = member.id === me.value.id
  if (isLastOwner(member)) {
    return [{ label: 'Leave workspace', description: 'Make someone else an owner first', icon: 'i-lucide-log-out', disabled: true }]
  }
  return [{
    label: self ? 'Leave workspace' : 'Remove from workspace',
    icon: self ? 'i-lucide-log-out' : 'i-lucide-user-minus',
    color: 'error',
    onSelect: () => { removing.value = member }
  }]
}

function fail(title: string, cause: unknown) {
  const message = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: message.data?.statusMessage ?? message.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function setRole(member: WorkspaceMember, role: MemberRole) {
  if (role === member.role) {
    return
  }
  try {
    await changeRole.mutateAsync({ userId: member.id, role })
    toast.add({ title: `${member.name}'s role is now ${roleLabels[role]}`, icon: 'i-lucide-shield-check' })
  } catch (cause) {
    fail('Could not change the role', cause)
  }
}

async function confirmRemove() {
  const member = removing.value
  if (!member) {
    return
  }
  const self = leaving.value
  try {
    await remove.mutateAsync(member.id)
    removing.value = null
    if (self) {
      // Out of the workspace: its cached shell and lists are no longer ours to see.
      await navigateTo('/')
      await queryCache.invalidateQueries({ key: workspaceKeys.root })
      return
    }
    toast.add({ title: `${member.name} was removed`, description: 'Their issues here are now unassigned.', icon: 'i-lucide-user-minus' })
  } catch (cause) {
    fail(self ? 'Could not leave the workspace' : 'Could not remove them', cause)
  }
}
</script>

<template>
  <section class="space-y-3">
    <h2 class="text-xs font-medium text-muted">
      Members{{ members ? ` · ${members.length}` : '' }}
    </h2>

    <div
      v-if="isLoading"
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
      aria-label="Members"
    >
      <li
        v-for="member in members"
        :key="member.id"
        class="flex items-center gap-3 px-4 py-2.5"
      >
        <UAvatar
          :alt="member.name"
          :icon="member.kind === 'agent' ? 'i-lucide-bot' : undefined"
          size="sm"
        />
        <div class="min-w-0 flex-1">
          <p class="truncate text-highlighted">
            {{ member.name }}
            <span
              v-if="member.id === me.id"
              class="text-dimmed"
            >(you)</span>
          </p>
          <p class="truncate text-mini text-dimmed">
            {{ member.kind === 'agent' ? 'Agent' : member.email }}
          </p>
        </div>
        <USelect
          v-if="roleChoices(member).length > 1"
          :model-value="member.role"
          :items="roleChoices(member)"
          :aria-label="`Role of ${member.name}`"
          size="xs"
          class="w-24"
          @update:model-value="role => setRole(member, role as MemberRole)"
        />
        <span
          v-else
          class="w-24 px-2 text-mini text-muted"
        >{{ roleLabels[member.role] }}</span>
        <UDropdownMenu
          :items="actions(member)"
          :disabled="!actions(member).length"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Actions for ${member.name}`"
            :class="{ invisible: !actions(member).length }"
          />
        </UDropdownMenu>
      </li>
    </ul>

    <UModal
      :open="removing !== null"
      :title="leaving ? 'Leave this workspace?' : `Remove ${removing?.name}?`"
      :description="leaving
        ? 'You lose access to its teams and issues. Your issues here become unassigned. To come back, you need a new invite.'
        : 'They lose access to its teams and issues, and their issues here become unassigned. To come back, they need a new invite.'"
      @update:open="value => { if (!value) removing = null }"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="removing = null"
          />
          <UButton
            :label="leaving ? 'Leave workspace' : 'Remove'"
            color="error"
            :loading="remove.isLoading.value"
            @click="confirmRemove"
          />
        </div>
      </template>
    </UModal>
  </section>
</template>
