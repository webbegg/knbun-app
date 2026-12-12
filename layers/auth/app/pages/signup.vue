<script setup lang="ts">
import { signupFormSchema } from '#layers/auth/shared/schemas'

definePageMeta({ layout: 'focus' })
useHead({ title: 'Sign up · knbun' })

const state = reactive({ name: '', email: '', password: '' })
const { submit, pending, error, keepRedirect } = useAuthForm('/api/auth/signup')
</script>

<template>
  <div class="space-y-6">
    <h1 class="text-center text-lg font-medium text-highlighted">
      Create your account
    </h1>

    <UForm
      :schema="signupFormSchema"
      :state="state"
      class="space-y-3"
      @submit="submit(state)"
    >
      <UFormField name="name">
        <UInput
          v-model="state.name"
          placeholder="Full name"
          autocomplete="name"
          autofocus
          class="w-full"
        />
      </UFormField>
      <UFormField name="email">
        <UInput
          v-model="state.email"
          type="email"
          placeholder="Email address"
          autocomplete="email"
          class="w-full"
        />
      </UFormField>
      <UFormField
        name="password"
        hint="At least 8 characters"
      >
        <UInput
          v-model="state.password"
          type="password"
          placeholder="Password"
          autocomplete="new-password"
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
        label="Create account"
      />
    </UForm>

    <p class="text-center text-mini text-muted">
      Already have an account?
      <ULink
        :to="keepRedirect('/login')"
        class="text-highlighted"
      >
        Log in
      </ULink>
    </p>
  </div>
</template>
