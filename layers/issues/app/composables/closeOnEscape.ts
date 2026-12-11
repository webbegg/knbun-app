import type { Ref } from 'vue'

/**
 * Esc closes this picker before anything else hears it. Pickers that stay open while
 * you pick show "Added …" toasts, and an open toast would otherwise take the Esc
 * (closing itself) and leave the picker open.
 */
export function closeOnEscape(open: Ref<boolean>) {
  function onKeydown(event: KeyboardEvent) {
    if (open.value && event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault()
      event.stopImmediatePropagation()
      open.value = false
    }
  }
  // Capture on window: the first listener of all.
  window.addEventListener('keydown', onKeydown, true)
  onScopeDispose(() => window.removeEventListener('keydown', onKeydown, true))
}
