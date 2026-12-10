import type { MaybeRefOrGetter } from 'vue'
import type { ViewOptions } from '../utils/view'

/**
 * A team view's display options and filters, remembered per workspace and team
 * in localStorage. Stored values are re-validated on read, so stale or edited
 * entries fall back to defaults field by field.
 */
export function useViewOptions(slug: MaybeRefOrGetter<string>, teamKey: MaybeRefOrGetter<string>) {
  const storageKey = () => `knbun:view:${toValue(slug)}:${toValue(teamKey)}`

  function read(): ViewOptions {
    try {
      return parseViewOptions(JSON.parse(localStorage.getItem(storageKey()) ?? 'null'))
    } catch {
      return parseViewOptions(null)
    }
  }

  const view = ref<ViewOptions>(read())

  watch(view, (value) => {
    try {
      localStorage.setItem(storageKey(), JSON.stringify(value))
    } catch {
      // Storage full or disabled: the view still works for this session.
    }
  }, { deep: true })

  return view
}
