<script setup lang="ts">
import { loginFormSchema } from '#layers/auth/shared/schemas'

definePageMeta({ layout: 'focus' })
useHead({ title: 'Log in · knbun' })

const state = reactive({ email: '', password: '' })
const { submit, pending, error, keepRedirect } = useAuthForm('/api/auth/login')
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-center text-lg font-medium text-highlighted">
      Log in to knbun
    </h1>

    <UForm
      :schema="loginFormSchema"
      :state="state"
      class="space-y-3"
      @submit="submit(state)"
    >
      <UFormField name="email">
        <UInput
          v-model="state.email"
          type="email"
          placeholder="Email address"
          autocomplete="email"
          autofocus
          class="w-full"
        />
      </UFormField>
      <UFormField name="password">
        <UInput
          v-model="state.password"
          type="password"
          placeholder="Password"
          autocomplete="current-password"
          class="w-full"
        />
      </UFormField>

      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="error"
      />

      <UButton
        type="submit"
        block
        size="md"
        :loading="pending"
        label="Continue"
      />
    </UForm>

    <p class="text-center text-mini text-muted">
      No account?
      <ULink
        :to="keepRedirect('/signup')"
        class="text-highlighted"
      >
        Sign up
      </ULink>
    </p>
  </div>
</template>
