/** What the tree needs of a document. */
export interface TreeDoc {
  id: string
  title: string
  parentId: string | null
}

export interface DocNode<D extends TreeDoc> {
  doc: D
  children: DocNode<D>[]
}

const byTitle = (a: TreeDoc, b: TreeDoc) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

/**
 * The documents as a tree, each level by title. A document whose parent isn't in `docs`
 * (not visible, or deleted meanwhile) shows at the top level. A cycle (never written by
 * the server) is left out rather than looping.
 */
export function buildDocTree<D extends TreeDoc>(docs: readonly D[]): DocNode<D>[] {
  const ids = new Set(docs.map(doc => doc.id))
  const children = new Map<string | null, D[]>()
  for (const doc of docs) {
    const parent = doc.parentId !== null && ids.has(doc.parentId) ? doc.parentId : null
    children.set(parent, [...children.get(parent) ?? [], doc])
  }
  const seen = new Set<string>()
  const build = (parent: string | null): DocNode<D>[] => (children.get(parent) ?? [])
    .filter(doc => !seen.has(doc.id))
    .sort(byTitle)
    .map((doc) => {
      seen.add(doc.id)
      return { doc, children: build(doc.id) }
    })
  return build(null)
}

/** The document's ancestors in `docs`, from the top down; stops at one that's missing or at a cycle. */
export function ancestorsOf<D extends TreeDoc>(docs: readonly D[], id: string): D[] {
  const byId = new Map(docs.map(doc => [doc.id, doc]))
  const chain: D[] = []
  const seen = new Set([id])
  let parentId = byId.get(id)?.parentId ?? null
  while (parentId !== null && !seen.has(parentId)) {
    const parent = byId.get(parentId)
    if (!parent) {
      break
    }
    seen.add(parentId)
    chain.unshift(parent)
    parentId = parent.parentId
  }
  return chain
}
