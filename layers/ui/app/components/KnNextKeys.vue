<script setup lang="ts">
// After the first key of a two-key shortcut (G), a strip lists what can follow (D Go to docs).
// Nuxt UI keeps its chain state private, so this listens on its own, with the same guards as
// the shortcuts: never while typing, never inside a menu, listbox or dialog.
const groups = useCommandGroups()

const first = ref<string>()
const keys = computed(() => first.value ? nextKeys(groups.value, first.value) : [])
let timer: ReturnType<typeof setTimeout> | undefined

function hide() {
  clearTimeout(timer)
  first.value = undefined
}

function onKeydown(event: KeyboardEvent) {
  if (event.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
    return
  }
  const wasShown = !!first.value
  hide()
  if (wasShown || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.key.length !== 1) {
    return
  }
  const active = document.activeElement
  if (typingTarget(active) || insideOverlay(active)) {
    return
  }
  const key = event.key.toLowerCase()
  if (nextKeys(groups.value, key).length) {
    first.value = key
    timer = setTimeout(hide, SEQUENCE_WINDOW_MS)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pointerdown', hide)
})

onBeforeUnmount(() => {
  hide()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pointerdown', hide)
})
</script>

<template>
  <Transition
    enter-active-class="transition-opacity duration-(--kn-dur-surface) ease-snappy"
    leave-active-class="transition-opacity duration-(--kn-dur-quick) ease-snappy"
    enter-from-class="opacity-0"
    leave-to-class="opacity-0"
  >
    <div
      v-if="first && keys.length"
      role="status"
      aria-live="polite"
      class="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center"
    >
      <div class="flex max-w-[90vw] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-default bg-elevated px-3 py-2 text-small shadow-lg">
        <span class="flex items-center gap-1 text-muted">
          <UKbd :value="first.toUpperCase()" />
          then
        </span>
        <span
          v-for="next in keys"
          :key="next.key"
          class="flex items-center gap-1.5"
        >
          <UKbd :value="next.key" />
          <span class="text-default">{{ next.label }}</span>
        </span>
      </div>
    </div>
  </Transition>
</template>
