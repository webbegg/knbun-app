import { CUT_CRUMB } from '#layers/core/app/utils/breadcrumb'
import type { Crumb } from '#layers/core/app/utils/breadcrumb'
import { ancestorsOfIssue } from '#layers/issues/shared/detail'

interface TrailIssue { id: string, identifier: string, title: string, parentId: string | null }

/**
 * An issue's breadcrumb: its team, its project (if any), every parent issue from the top
 * one down, then the issue. A deleted parent shows as a cut. Parents show once the team
 * list (`teamIssues`) is in, so a loading page never shows a false cut.
 */
export function issueTrail({ slug, team, project, teamIssues, issue }: {
  slug: string
  team: { key: string, name: string }
  project?: { id: string, name: string }
  teamIssues: readonly TrailIssue[] | undefined
  issue: TrailIssue
}): Crumb[] {
  const { chain, cut } = teamIssues ? ancestorsOfIssue(teamIssues, issue) : { chain: [], cut: false }
  return [
    { label: team.name, to: `/${slug}/team/${team.key}` },
    ...project ? [{ label: project.name, to: `/${slug}/project/${project.id}`, title: `Project ${project.name}` }] : [],
    ...cut ? [CUT_CRUMB('A deleted parent issue')] : [],
    ...chain.map(parent => ({ label: parent.identifier, to: `/${slug}/issue/${parent.identifier}`, title: `${parent.identifier} ${parent.title}` })),
    { label: issue.identifier }
  ]
}
