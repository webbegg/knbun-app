<script setup lang="ts">
import type { IdeaProposal } from '#layers/ideas/shared/domain'
import type { ProposalPayload } from '#layers/ideas/shared/proposals'

/** What a proposal would do, by kind (M4 S8): documents as diffs, the issues, the new project, or the reason to set it aside. */
const props = defineProps<{ proposal: IdeaProposal }>()
const emit = defineEmits<{ shown: [documentId: string, version: number | null] }>()

const { data: shell } = useCurrentWorkspace()
type Payload<K extends string> = Extract<ProposalPayload, Record<K, unknown>>
const payload = computed(() => props.proposal.payload)
const enrich = computed(() => props.proposal.kind === 'enrich_project' ? payload.value as Payload<'documents'> : null)
const issues = computed(() => props.proposal.kind === 'create_issues' ? payload.value as Payload<'issues'> : null)
const project = computed(() => props.proposal.kind === 'new_project' ? payload.value as Payload<'pitch'> : null)
const discard = computed(() => props.proposal.kind === 'discard' ? payload.value as Payload<'reason'> : null)
const projectName = (id: string) => shell.value?.projects.find(p => p.id === id)?.name ?? 'a project'
</script>

<template>
  <div
    v-if="enrich"
    class="space-y-2"
  >
    <p class="text-small text-muted">
      In <span class="text-highlighted">{{ projectName(enrich.projectId) }}</span>:
    </p>
    <IdeaProposalDocDiff
      v-for="(document, index) in enrich.documents"
      :key="document.documentId ?? `new-${index}`"
      :document="document"
      @shown="(id, version) => emit('shown', id, version)"
    />
  </div>

  <div
    v-else-if="issues"
    class="space-y-2"
  >
    <p class="text-small text-muted">
      In <span class="text-highlighted">{{ projectName(issues.projectId) }}</span>, team <span class="font-mono text-highlighted">{{ issues.teamKey }}</span>:
    </p>
    <ul class="space-y-2">
      <li
        v-for="(issue, index) in issues.issues"
        :key="index"
        class="rounded-md border border-default p-3"
      >
        <p class="text-small font-medium text-highlighted">
          {{ issue.title }}
        </p>
        <p
          v-if="issue.description"
          class="line-clamp-4 whitespace-pre-wrap text-small text-toned"
        >
          {{ issue.description }}
        </p>
      </li>
    </ul>
  </div>

  <div
    v-else-if="project"
    class="space-y-2 rounded-md border border-default p-3"
  >
    <p class="text-small font-medium text-highlighted">
      {{ project.name }}
    </p>
    <p
      v-if="project.description"
      class="text-small text-muted"
    >
      {{ project.description }}
    </p>
    <p class="text-mini font-medium text-muted">
      Pitch
    </p>
    <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-sans text-small text-toned">{{ project.pitch }}</pre>
  </div>

  <div
    v-else-if="discard"
    class="rounded-md border border-default p-3"
  >
    <p class="text-mini font-medium text-muted">
      Reason
    </p>
    <p class="text-small text-toned">
      {{ discard.reason }}
    </p>
  </div>
</template>
