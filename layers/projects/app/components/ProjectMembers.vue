<script setup lang="ts">
import type { Member } from '#layers/workspace/shared/types'

// The people on a project besides its lead: their avatars, and a picker to add or take
// them off. Each pick saves at once and leaves the picker open for the next one.
const props = defineProps<{
  projectId: string
  memberIds: readonly string[]
}>()

const { slug, data: shell } = useCurrentWorkspace()
const { add, remove } = useProjectMemberMutations(slug, () => props.projectId)
const toast = useToast()
const open = ref(false)

const byId = computed(() => new Map((shell.value?.members ?? []).map(m => [m.id, m])))
// Someone who left the workspace meanwhile has no member to show.
const members = computed(() => props.memberIds.map(id => byId.value.get(id)).filter((m): m is Member => m !== undefined))
const SHOWN = 4

const items = computed(() => (shell.value?.members ?? []).map(member => ({
  id: member.id,
  label: member.name,
  member,
  onSelect: (event: Event) => {
    // Keep the palette open: people are usually added a few at a time.
    event.preventDefault()
    void toggle(member)
  }
})))

async function toggle(member: Member) {
  const on = props.memberIds.includes(member.id)
  try {
    await (on ? remove : add).mutateAsync(member.id)
  } catch (cause) {
    const description = (cause as { data?: { statusMessage?: string } }).data?.statusMessage
    toast.add({ title: on ? `Could not take ${member.name} off` : `Could not add ${member.name}`, description, color: 'error', icon: 'i-lucide-circle-alert' })
  }
}

const label = computed(() => members.value.length === 0
  ? 'Members'
  : members.value.length === 1 ? members.value[0]!.name : `${members.value.length} members`)

function openPicker() {
  open.value = true
}

defineExpose({ openPicker })
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'start', side: 'bottom', sideOffset: 4 }"
    :ui="{ content: 'w-64 p-0' }"
  >
    <UButton
      color="neutral"
      variant="outline"
      size="xs"
      class="rounded-full text-mini"
      :class="members.length === 0 && 'text-dimmed'"
      :aria-label="`Members: ${members.map(m => m.name).join(', ') || 'none'}`"
    >
      <UIcon
        v-if="members.length === 0"
        name="i-lucide-users-round"
        class="size-3.5"
      />
      <span
        v-else
        class="flex -space-x-1"
      >
        <IssueAssigneeAvatar
          v-for="member in members.slice(0, SHOWN)"
          :key="member.id"
          :member="member"
          class="ring-1 ring-default"
        />
      </span>
      <span class="truncate">{{ label }}</span>
      <span
        v-if="members.length > SHOWN"
        class="text-dimmed"
      >+{{ members.length - SHOWN }}</span>
    </UButton>

    <template #content>
      <UCommandPalette
        :groups="[{ id: 'members', items }]"
        placeholder="Add or remove members…"
        :fuse="{ fuseOptions: { keys: ['label'] } }"
        class="h-auto max-h-80"
      >
        <template #item-leading="{ item }">
          <IssueAssigneeAvatar :member="(item as { member: Member }).member" />
        </template>
        <template #item-trailing="{ item }">
          <UIcon
            v-if="memberIds.includes(item.id as string)"
            name="i-lucide-check"
            class="size-4 text-muted"
          />
        </template>
        <template #empty>
          <p class="px-3 py-4 text-center text-small text-muted">
            No one matches.
          </p>
        </template>
      </UCommandPalette>
    </template>
  </UPopover>
</template>
