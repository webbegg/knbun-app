/**
 * One step of a breadcrumb trail. A step with `to` links to that item; the last step is
 * the page itself. A `cut` step stands for parents that can't be shown (deleted).
 */
export type Crumb
  = | { label: string, to?: string, title?: string, cut?: false }
    | { cut: true, label: string }

/** The cut marker's screen-reader text and tooltip. */
export const CUT_CRUMB = (label: string): Crumb => ({ cut: true, label })
