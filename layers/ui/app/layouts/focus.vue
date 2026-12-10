<!-- Single-task screens (sign in, onboarding): one centred column, nothing else. -->
<template>
  <div class="flex min-h-svh items-center justify-center bg-canvas px-4">
    <div class="w-full max-w-sm">
      <div class="mb-8 flex justify-center">
        <div class="flex size-10 items-center justify-center rounded-lg bg-primary text-mini font-semibold text-white">
          kb
        </div>
      </div>
      <slot />
    </div>
  </div>
</template>
