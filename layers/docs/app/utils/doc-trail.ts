import { CUT_CRUMB } from '#layers/core/app/utils/breadcrumb'
import type { Crumb } from '#layers/core/app/utils/breadcrumb'
import { ancestorsOf } from '#layers/docs/shared/tree'

interface TrailDoc { id: string, title: string, parentId: string | null, projectId: string | null }

/**
 * A document's breadcrumb: where it lives (its project under Projects, or Documents),
 * every parent document from the top one down, then the document. Parents show once the
 * scope list (`scopeDocs`) is in; a parent missing from it shows as a cut. A project
 * document whose project isn't loaded yet starts at Projects, never at Documents.
 */
export function docTrail({ slug, project, scopeDocs, doc }: {
  slug: string
  project?: { id: string, name: string }
  scopeDocs: readonly Omit<TrailDoc, 'projectId'>[] | undefined
  doc: TrailDoc
}): Crumb[] {
  const projects: Crumb = { label: 'Projects', to: `/${slug}/projects` }
  const root: Crumb[] = doc.projectId
    ? [projects, ...project ? [{ label: project.name, to: `/${slug}/project/${project.id}` }] : []]
    : [{ label: 'Documents', to: `/${slug}/docs` }]
  // The walk starts from `doc` itself (fresher than its row in the list, or not in it yet).
  const parents = scopeDocs ? ancestorsOf([...scopeDocs.filter(d => d.id !== doc.id), doc], doc.id) : []
  const top = parents[0] ?? doc
  const cut = scopeDocs !== undefined && top.parentId !== null && !parents.some(p => p.id === top.parentId)
  return [
    ...root,
    ...cut ? [CUT_CRUMB('A missing parent document')] : [],
    ...parents.map(parent => ({ label: parent.title, to: `/${slug}/doc/${parent.id}` })),
    { label: doc.title }
  ]
}
