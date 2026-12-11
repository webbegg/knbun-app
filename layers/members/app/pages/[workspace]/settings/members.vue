<script setup lang="ts">
import type { Invite, InviteRole } from '#layers/members/shared/invites'

defineOptions({ name: 'MembersSettingsPage' })

const { slug } = useCurrentWorkspace()
const toast = useToast()
const { query, create, revoke } = useInvites(slug)
const { data: invites, error, isLoading } = query

const forbidden = computed(() => (error.value as { statusCode?: number } | null)?.statusCode === 403)

const roles: { label: string, value: InviteRole }[] = [
  { label: 'Member', value: 'member' },
  { label: 'Admin', value: 'admin' }
]
const form = reactive({ email: '', role: 'member' as InviteRole })
/** The link just created: shown once, then gone. */
const revealed = ref<{ email: string, link: string } | null>(null)

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const formatDate = (ms: number) => dateFormat.format(ms)

function fail(title: string, cause: unknown) {
  const message = cause as { data?: { statusMessage?: string }, statusMessage?: string }
  toast.add({ title, description: message.data?.statusMessage ?? message.statusMessage, color: 'error', icon: 'i-lucide-circle-alert' })
}

async function submit() {
  if (!form.email.trim()) {
    return
  }
  try {
    const { invite, token } = await create.mutateAsync({ email: form.email, role: form.role })
    revealed.value = { email: invite.email, link: inviteLink(token) }
    form.email = ''
  } catch (cause) {
    fail('Could not create the invite', cause)
  }
}

async function cancel(invite: Invite) {
  try {
    await revoke.mutateAsync(invite.id)
    toast.add({ title: `Invite to ${invite.email} revoked`, description: 'The link no longer works.', icon: 'i-lucide-link-2-off' })
  } catch (cause) {
    fail('Could not revoke the invite', cause)
  }
}

async function copy(text: string) {
  await navigator.clipboard.writeText(text)
  toast.add({ title: 'Copied', icon: 'i-lucide-copy-check' })
}
</script>

<template>
  <UDashboardPanel id="members">
    <template #header>
      <UDashboardNavbar title="Members" />
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-2xl space-y-6 py-8">
        <p class="text-muted">
          Invite people with a link. Each link works once, only for the email it was made for, and expires after 7 days. People who join are added to every team.
        </p>

        <p
          v-if="forbidden"
          class="rounded-md border border-default p-4 text-muted"
        >
          Only workspace owners and admins can invite people.
        </p>

        <template v-else>
          <form
            class="flex gap-2"
            @submit.prevent="submit"
          >
            <UInput
              v-model="form.email"
              type="email"
              placeholder="name@example.com"
              aria-label="Email to invite"
              autocomplete="off"
              class="flex-1"
            />
            <USelect
              v-model="form.role"
              :items="roles"
              aria-label="Role"
              class="w-28"
            />
            <UButton
              type="submit"
              icon="i-lucide-user-plus"
              label="Create invite"
              :disabled="!form.email.trim()"
              :loading="create.isLoading.value"
            />
          </form>

          <section class="space-y-2">
            <h2 class="text-xs font-medium text-muted">
              Pending invites
            </h2>
            <div
              v-if="isLoading"
              class="space-y-2"
            >
              <USkeleton
                v-for="i in 2"
                :key="i"
                class="h-12 w-full"
              />
            </div>
            <p
              v-else-if="!invites?.length"
              class="rounded-md border border-dashed border-default p-6 text-center text-muted"
            >
              No pending invites.
            </p>
            <ul
              v-else
              class="divide-y divide-default rounded-md border border-default"
            >
              <li
                v-for="invite in invites"
                :key="invite.id"
                class="flex items-center gap-3 px-4 py-2.5"
              >
                <UIcon
                  name="i-lucide-mail"
                  class="text-dimmed"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-highlighted">
                    {{ invite.email }}
                  </p>
                  <p class="text-mini text-dimmed">
                    {{ invite.role === 'admin' ? 'Admin' : 'Member' }} · invited by {{ invite.invitedBy }} · expires {{ formatDate(invite.expiresAt) }}
                  </p>
                </div>
                <UButton
                  label="Revoke"
                  color="error"
                  variant="ghost"
                  size="xs"
                  @click="cancel(invite)"
                />
              </li>
            </ul>
            <p class="text-mini text-dimmed">
              Lost a link? Create a new invite for the same email: it replaces the old one.
            </p>
          </section>
        </template>
      </div>

      <UModal
        :open="revealed !== null"
        :title="`Invite link for ${revealed?.email}`"
        description="Send it to them however you like. It is shown only once."
        :dismissible="false"
        @update:open="value => { if (!value) revealed = null }"
      >
        <template #body>
          <div
            v-if="revealed"
            class="space-y-4"
          >
            <div class="flex gap-2">
              <UInput
                :model-value="revealed.link"
                readonly
                class="flex-1 font-mono"
                @focus="($event.target as HTMLInputElement).select()"
              />
              <UButton
                icon="i-lucide-copy"
                label="Copy"
                @click="copy(revealed.link)"
              />
            </div>
            <div class="flex justify-end">
              <UButton
                label="Done"
                color="neutral"
                variant="subtle"
                @click="revealed = null"
              />
            </div>
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
