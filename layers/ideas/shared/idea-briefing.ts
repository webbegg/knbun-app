import { oneLine, UNTRUSTED_NOTE, untrusted } from '#layers/agents/shared/briefing'
import type { GuidanceRef } from '#layers/docs/shared/domain'
import type { ReferenceKind } from './ideas'

/**
 * An idea evaluation's briefing (M4 S4): the idea's note and references fenced as untrusted
 * data, each candidate project's goal, guidance and document titles with ids (as M2's project
 * briefing gives them), and a line about `search_ideas`. Pure: the ideas layer gathers the data.
 */

/** The longest idea briefing, in characters. */
export const IDEA_BRIEFING_MAX = 24_000

export interface IdeaBriefingData {
  workspace: string
  idea: {
    id: string
    note: string
    references: { url: string, kind: ReferenceKind, title: string | null, timestampSeconds: number | null }[]
  }
  /** The teams the acting agent is in, for `create_issues`. */
  teams: { key: string, name: string }[]
  candidates: {
    id: string
    name: string
    status: string
    /** The project's goal. */
    description: string
    guidance: GuidanceRef[]
    documents: { id: string, title: string, kind: string }[]
  }[]
}

const NAME_MAX = 80
const TITLE_MAX = 200

interface Caps { description: number, guidance: number, documents: number }
const CAPS: Caps = { description: 1500, guidance: 10, documents: 30 }
const SHRINKS: Partial<Caps>[] = [{ documents: 10 }, { description: 500 }, { guidance: 4 }, { documents: 3 }, { description: 150 }]

const more = (hidden: number, text: string) => hidden > 0 ? [`… ${hidden} ${text}`] : []

function timestamp(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds % 3600 / 60)
  const s = seconds % 60
  return `${h > 0 ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`
}

function candidateBlock(candidate: IdeaBriefingData['candidates'][number], caps: Caps): string {
  const goal = candidate.description.trim()
  const guidance = candidate.guidance.slice(0, caps.guidance)
  const documents = candidate.documents.slice(0, caps.documents)
  return [
    `### ${oneLine(candidate.name, NAME_MAX)} (project id: ${candidate.id}, ${oneLine(candidate.status, NAME_MAX)})`,
    goal === ''
      ? 'Goal: none written.'
      : `Goal:\n${untrusted(`${candidate.name} goal`, goal.length > caps.description ? goal.slice(0, caps.description) : goal)}${goal.length > caps.description ? '\n(truncated: use get_project for the rest)' : ''}`,
    guidance.length === 0
      ? 'Guidance: none.'
      : [
          'Guidance (read each with get_doc; the project\'s wins over the workspace\'s):',
          untrusted(`${candidate.name} guidance titles`, guidance.map(g => `- ${oneLine(g.title, TITLE_MAX)} (id: ${g.id}, ${g.origin})`).join('\n')),
          ...more(candidate.guidance.length - guidance.length, 'more: use list_docs')
        ].join('\n'),
    documents.length === 0
      ? 'Documents: none.'
      : [
          'Documents (titles only: read one with get_doc):',
          untrusted(`${candidate.name} document titles`, documents.map(d => `- [${d.kind}] ${oneLine(d.title, TITLE_MAX)} (id: ${d.id})`).join('\n')),
          ...more(candidate.documents.length - documents.length, 'more: use list_docs')
        ].join('\n')
  ].join('\n')
}

function blocksOf(data: IdeaBriefingData, caps: Caps): string[] {
  const references = data.idea.references.map((ref, i) =>
    `${i + 1}. [${ref.kind}] ${ref.url}${ref.title ? ` (${oneLine(ref.title, TITLE_MAX)})` : ''}${ref.timestampSeconds === null ? '' : ` from ${timestamp(ref.timestampSeconds)}`}`)
  return [
    `# Idea briefing\nWorkspace: ${oneLine(data.workspace, NAME_MAX)}\nIdea: ${data.idea.id}`,
    UNTRUSTED_NOTE,
    `## The idea\nThe person's note:\n${untrusted('idea note', data.idea.note)}`,
    references.length === 0
      ? 'References: none.'
      : `References (read them with WebFetch; say which you could not read):\n${untrusted('idea references', references.join('\n'))}`,
    data.teams.length === 0
      ? '## Teams\nYou are in no team, so create_issues is not available to you.'
      : `## Teams\nTeam keys for create_issues proposals: ${data.teams.map(t => `${oneLine(t.key, NAME_MAX)} (${oneLine(t.name, NAME_MAX)})`).join(', ')}.`,
    data.candidates.length === 0
      ? '## Candidate projects\nThere are no active projects to compare with.'
      : ['## Candidate projects', 'Compare the idea with these active projects. Use each project\'s id in proposals.', ...data.candidates.map(c => candidateBlock(c, caps))].join('\n\n'),
    '## Related ideas\nUse search_ideas to find related ideas captured before, archived ones included, so you do not repeat or contradict them.'
  ]
}

const join = (blocks: string[]) => blocks.join('\n\n')

/** The briefing's Markdown, at most `maxChars` characters (the candidates' lists shrink first, then whole candidates go). */
export function renderIdeaBriefing(data: IdeaBriefingData, { maxChars = IDEA_BRIEFING_MAX }: { maxChars?: number } = {}): string {
  let caps = CAPS
  let current = data
  let blocks = blocksOf(current, caps)
  for (const shrink of SHRINKS) {
    if (join(blocks).length <= maxChars) return join(blocks)
    caps = { ...caps, ...shrink }
    blocks = blocksOf(current, caps)
  }
  while (join(blocks).length > maxChars && current.candidates.length > 1) {
    current = { ...current, candidates: current.candidates.slice(0, -1) }
    blocks = blocksOf(current, caps)
  }
  return join(blocks)
}
