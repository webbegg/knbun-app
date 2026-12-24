import { nextTick, type Ref, watch } from 'vue'

/** Focuses (and selects) an input whenever `when` turns true: `autofocus` only works on page load. */
export const useFocusWhen = (el: Readonly<Ref<HTMLInputElement | null | undefined>>, when: () => boolean) => {
  watch(when, (now) => {
    if (!now) return
    nextTick(() => {
      el.value?.focus()
      el.value?.select()
    })
  }, { immediate: true, flush: 'post' })
}
