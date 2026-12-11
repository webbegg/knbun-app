<script setup lang="ts">
import type { InvitePreview } from '#layers/members/shared/invites'
import { workspaceKeys } from '#layers/workspace/app/composables/useWorkspaceQueries'

defineOptions({ name: 'InvitePage' })
definePageMeta({ layout: 'focus' })
// The link itself is the secret: never send it to another site as a Referer.
useHead({ title: 'Invitation · knbun', meta: [{ name: 'referrer', content: 'no-referrer' }] })

const route = useRoute()
const token = computed(() => String(route.params.token ?? ''))
const { user, clear } = useUserSession()
const queryCache = useQueryCache()

const { data: invite, error, isLoading, refetch } = useQuery({
  key: () => ['invite', token.value],
  query: () => $fetch<InvitePreview>(`/api/invites/${encodeURIComponent(token.value)}`),
  // They may verify their email in another tab, then come back here.
  refetchOnWindowFocus: 'always'
})
watch(() => user.value?.emailVerified, () => refetch())

const notFound = computed(() => (error.value as { statusCode?: number } | null)?.statusCode === 404)
const accepting = ref(false)
const acceptError = ref<string>()

async function accept() {
  accepting.value = true
  acceptError.value = undefined
  try {
    const { slug } = await $fetch<{ slug: string }>(`/api/invites/${encodeURIComponent(token.value)}/accept`, { method: 'POST' })
    await queryCache.invalidateQueries({ key: workspaceKeys.root })
    await navigateTo(`/${slug}`)
  } catch (cause) {
    const message = cause as { data?: { statusMessage?: string }, statusMessage?: string }
    acceptError.value = message.data?.statusMessage ?? message.statusMessage ?? 'Something went wrong'
  } finally {
    accepting.value = false
  }
}

async function switchAccount() {
  await clear()
  // A full reload drops every cached query that belonged to this account.
  reloadNuxtApp({ path: `/login?redirect=${encodeURIComponent(route.fullPath)}` })
}

const roleLabel = (role: InvitePreview['role']) => role === 'admin' ? 'an admin' : 'a member'
</script>

<template>
  <div class="space-y-6 text-center">
    <USkeleton
      v-if="isLoading"
      class="mx-auto h-24 w-full"
    />

    <template v-else-if="invite">
      <div class="space-y-2">
        <h1 class="text-lg font-medium text-highlighted">
          Join {{ invite.workspace.name }}
        </h1>
        <p class="text-muted">
          {{ invite.invitedBy }} invited <span class="text-highlighted">{{ invite.email }}</span> to join as {{ roleLabel(invite.role) }}.
        </p>
      </div>

      <template v-if="invite.alreadyMember">
        <p class="text-muted">
          You're already a member of this workspace.
        </p>
        <UButton
          block
          :to="`/${invite.workspace.slug}`"
          :label="`Open ${invite.workspace.name}`"
        />
      </template>

      <UAlert
        v-else-if="invite.status !== 'pending'"
        color="warning"
        variant="subtle"
        :title="invite.status === 'expired' ? 'This invite has expired' : invite.status === 'revoked' ? 'This invite was revoked' : 'This invite has already been used'"
        description="Ask someone in the workspace for a new link."
      />

      <template v-else-if="!invite.forYou">
        <UAlert
          color="warning"
          variant="subtle"
          title="This invite is for another account"
          :description="`You're logged in as ${user?.email}. Log in as ${invite.email} to accept it.`"
        />
        <UButton
          block
          color="neutral"
          variant="subtle"
          label="Log in with another account"
          @click="switchAccount"
        />
      </template>

      <VerifyEmailNotice
        v-else-if="!invite.verified"
        compact
        reason="to join"
      />

      <template v-else>
        <UAlert
          v-if="acceptError"
          color="error"
          variant="subtle"
          :title="acceptError"
        />
        <UButton
          block
          size="md"
          :loading="accepting"
          :label="`Join ${invite.workspace.name}`"
          @click="accept"
        />
      </template>
    </template>

    <UAlert
      v-else-if="notFound"
      color="error"
      variant="subtle"
      title="This invite link is not valid"
      description="Check that you copied the whole link, or ask for a new one."
    />

    <UAlert
      v-else-if="error"
      color="error"
      variant="subtle"
      title="Could not load the invite"
    />
  </div>
</template>
