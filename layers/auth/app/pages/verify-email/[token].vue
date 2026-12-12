<script setup lang="ts">
defineOptions({ name: 'VerifyEmailPage' })
definePageMeta({ layout: 'focus' })
// The link itself is the secret: never send it to another site as a Referer.
useHead({ title: 'Verify email · knbun', meta: [{ name: 'referrer', content: 'no-referrer' }] })

const route = useRoute()
const { loggedIn, fetch: refreshSession } = useUserSession()

const state = ref<'verifying' | 'verified' | 'failed'>('verifying')
const problem = ref('')
// Set when the link changed the account's address.
const changedTo = ref('')

onMounted(async () => {
  try {
    const { signedIn, email } = await $fetch<{ signedIn: boolean, email?: string }>('/api/auth/verify-email', {
      method: 'POST',
      body: { token: String(route.params.token ?? '') }
    })
    if (signedIn) {
      await refreshSession()
    }
    changedTo.value = email ?? ''
    state.value = 'verified'
  } catch (cause) {
    const error = cause as { data?: { statusMessage?: string }, statusMessage?: string }
    problem.value = error.data?.statusMessage ?? error.statusMessage ?? 'Something went wrong'
    state.value = 'failed'
  }
})
</script>

<template>
  <div class="space-y-6 text-center">
    <template v-if="state === 'verifying'">
      <UIcon
        name="i-lucide-loader-circle"
        class="mx-auto size-6 animate-spin text-muted"
      />
      <p class="text-muted">
        Verifying your email…
      </p>
    </template>

    <template v-else-if="state === 'verified'">
      <UIcon
        name="i-lucide-badge-check"
        class="mx-auto size-8 text-primary"
      />
      <h1 class="text-lg font-medium text-highlighted">
        {{ changedTo ? 'Your email is changed' : 'Your email is verified' }}
      </h1>
      <p
        v-if="changedTo"
        class="break-words text-muted"
      >
        You now sign in with {{ changedTo }}.
      </p>
      <UButton
        block
        size="md"
        :to="loggedIn ? '/' : '/login'"
        :label="loggedIn ? 'Continue' : 'Log in'"
      />
    </template>

    <template v-else>
      <UAlert
        color="error"
        variant="subtle"
        :title="problem"
        :description="loggedIn ? 'Ask for a new link below.' : 'Log in to ask for a new link.'"
      />
      <VerifyEmailNotice
        v-if="loggedIn"
        compact
      />
      <UButton
        v-else
        block
        to="/login"
        label="Log in"
      />
    </template>
  </div>
</template>
