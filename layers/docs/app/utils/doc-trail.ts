import type { Crumb } from '#layers/core/app/utils/breadcrumb'
import { ancestorsOf } from '#layers/docs/shared/tree'

interface TrailDoc { id: string, title: string, parentId: string | null }

/**
 * A document's breadcrumb: where it lives (its project under Projects, or Documents),
 * every parent document from the top one down, then the document. Parents show once the
 * scope list (`scopeDocs`) is in.
 */
export function docTrail({ slug, project, scopeDocs, doc }: {
  slug: string
  project?: { id: string, name: string }
  scopeDocs: readonly TrailDoc[] | undefined
  doc: TrailDoc
}): Crumb[] {
  const root: Crumb[] = project
    ? [{ label: 'Projects', to: `/${slug}/projects` }, { label: project.name, to: `/${slug}/project/${project.id}` }]
    : [{ label: 'Documents', to: `/${slug}/docs` }]
  // The walk starts from `doc` itself (fresher than its row in the list, or not in it yet).
  const parents = scopeDocs ? ancestorsOf([...scopeDocs.filter(d => d.id !== doc.id), doc], doc.id) : []
  return [
    ...root,
    ...parents.map(parent => ({ label: parent.title, to: `/${slug}/doc/${parent.id}` })),
    { label: doc.title }
  ]
}
