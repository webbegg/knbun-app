<script setup lang="ts">
import { canDeleteProjects } from '#layers/projects/shared/projects'
import { DOC_BODY_MAX, DOC_KINDS, DOC_TITLE_MAX } from '#layers/docs/shared/domain'
import type { DocKind, DocRevision, UpdateDocInput } from '#layers/docs/shared/domain'
import { ancestorsOf, buildDocTree } from '#layers/docs/shared/tree'
import { savedDraft, syncDraft } from '#layers/docs/shared/draft'
import type { Draft } from '#layers/docs/shared/draft'
import { SAVE_WAIT_MS, serialSaves } from '#layers/docs/shared/save-queue'

defineOptions({ name: 'DocPage' })

/** One document: breadcrumb, title, kind, Markdown body, sub-documents, history and comments. */
const route = useRoute()
const { slug, data: shell } = useCurrentWorkspace()
const { user } = useUserSession()
const id = computed(() => String(route.params.id ?? ''))
const { data: doc, error, isPending, refetch } = useDocQuery(slug, id)
// Its siblings in scope, for the breadcrumb and the sub-documents; asked once the document says which scope.
const { data: scopeDocs } = useDocsQuery(slug, () => doc.value ? doc.value.projectId ?? 'none' : undefined, () => doc.value !== undefined)
const { update, remove } = useDocMutations(slug)
const toast = useToast()

useHead({ title: () => doc.value?.title ?? 'Document' })

const project = computed(() => doc.value?.projectId ? shell.value?.projects.find(p => p.id === doc.value?.projectId) : undefined)
const ancestors = computed(() => doc.value ? ancestorsOf(scopeDocs.value ?? [], doc.value.id) : [])
const children = computed(() => buildDocTree((scopeDocs.value ?? []).filter(d => d.parentId === id.value)))

const errorOf = (cause: unknown) => (cause as { data?: { statusMessage?: string } }).data?.statusMessage
const isConflict = (cause: unknown) => (cause as { statusCode?: number }).statusCode === 409

// The body saves itself when focus leaves, like an issue's description. It remembers the
// version it was based on: once edited, a refetch or live update leaves it alone, and its
// save sends that old version, so someone else's newer text is refused, not overwritten.
const emptyDraft = (): Draft => ({ text: '', base: { body: '', version: 0 } })
const draft = ref<Draft>(emptyDraft())
// The page is reused from one document to the next: never carry one's text into another.
watch(id, () => {
  draft.value = emptyDraft()
})
const body = computed({
  get: () => draft.value.text,
  set: (text) => {
    draft.value = { ...draft.value, text }
  }
})
watch(() => doc.value && { body: doc.value.body, version: doc.value.version }, (server) => {
  if (server) {
    draft.value = syncDraft(draft.value, server)
  }
}, { immediate: true })

/** Reloads the document, dropping the local text. */
async function reload() {
  const { data } = await refetch()
  if (data) {
    draft.value = { text: data.body, base: { body: data.body, version: data.version } }
  }
}

/** Whether the page still shows document `docId` (a save may outlive a move to another one). */
const stillOn = (docId: string) => id.value === docId && doc.value?.id === docId

/**
 * Saves `patch`; true when it was saved. A body save is checked against the draft's base
 * version, anything else against the current one. Its result only touches the draft and
 * the conflict toast while the page still shows that document.
 */
async function save(patch: Omit<UpdateDocInput, 'version'>): Promise<boolean> {
  const current = doc.value
  if (!current) {
    return false
  }
  const version = patch.body !== undefined && !patch.restore ? draft.value.base.version : current.version
  try {
    const saved = await update.mutateAsync({ id: current.id, patch: { ...patch, version } })
    if (patch.body !== undefined && stillOn(current.id)) {
      draft.value = savedDraft(draft.value, saved.body, saved.version)
    }
    return true
  } catch (cause) {
    if (isConflict(cause) && stillOn(current.id)) {
      // Keep what was typed; Reload brings the newer text in its place. It stays until
      // acted on or closed: the choice decides what happens to the typed text.
      toast.add({
        id: 'doc-conflict',
        duration: 0,
        title: 'This document changed since you opened it',
        description: 'Your text is kept here. Reload to see the newer version (your unsaved text is replaced).',
        color: 'warning',
        icon: 'i-lucide-git-compare',
        actions: [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: () => void reload() }]
      })
    } else {
      toast.add({ title: `Could not save ${current.title}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
    }
    return false
  }
}

// Body saves run one at a time: a later one waits for the one in flight and is sent with
// the version it came back at. The same text in flight is not sent twice.
const queueBodySave = serialSaves(async (docId, text) => {
  if (!stillOn(docId)) {
    return false
  }
  return doc.value?.body === text ? true : save({ body: text })
})

/** Saves the body if it changed; true when there is nothing left unsaved. */
function saveBody(): Promise<boolean> {
  const current = doc.value
  if (body.value.length <= DOC_BODY_MAX) {
    toast.remove('doc-too-long')
  }
  if (!current || body.value === current.body) {
    return Promise.resolve(true)
  }
  if (body.value.length > DOC_BODY_MAX) {
    // It stays until the text fits: it is why the page won't save or let you leave.
    toast.add({
      id: 'doc-too-long',
      duration: 0,
      title: 'This document is too long to save',
      description: `Your text is kept here, but it isn't saved and you can't leave this page until it is ${DOC_BODY_MAX.toLocaleString()} characters or fewer.`,
      color: 'error',
      icon: 'i-lucide-circle-alert'
    })
    return Promise.resolve(false)
  }
  return queueBodySave(current.id, body.value)
}

// The document just deleted here: its text has nowhere to go, so leaving never waits for it.
let deletedId: string | undefined

// The 'too long' message goes as soon as the text fits, not at the next blur.
watch(() => body.value.length <= DOC_BODY_MAX, (fits) => {
  if (fits) {
    toast.remove('doc-too-long')
  }
})

/** Saves before leaving; a save that doesn't answer in time keeps the page and says so. */
async function saveBeforeLeaving() {
  if (deletedId !== undefined && deletedId === doc.value?.id) {
    return undefined
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), 2 * SAVE_WAIT_MS)
  })
  const saved = await Promise.race([saveBody(), timedOut])
  clearTimeout(timer)
  if (saved === 'timeout') {
    toast.add({ id: 'doc-save-slow', title: 'Still saving', description: 'The server hasn\'t answered yet. Your text is kept here; try again in a moment.', color: 'warning', icon: 'i-lucide-loader' })
    return false
  }
  return saved ? undefined : false
}
onBeforeRouteLeave(saveBeforeLeaving)
onBeforeRouteUpdate((to, from) => to.params.id === from.params.id ? undefined : saveBeforeLeaving())
// Closing or reloading the tab with unsaved text asks first.
function warnUnsaved(event: BeforeUnloadEvent) {
  if (doc.value && body.value !== doc.value.body) {
    event.preventDefault()
  }
}
onMounted(() => window.addEventListener('beforeunload', warnUnsaved))
onBeforeUnmount(() => window.removeEventListener('beforeunload', warnUnsaved))

const kinds = DOC_KINDS.map(k => ({ label: k.label, value: k.value, icon: k.icon }))

function restore(revision: DocRevision) {
  draft.value = { ...draft.value, text: revision.body }
  void save({ title: revision.title, body: revision.body, restore: true })
}

const historyOpen = ref(false)
const creatingChild = ref(false)

const canDelete = computed(() => doc.value !== undefined && (doc.value.createdBy?.id === user.value?.id || (shell.value !== undefined && canDeleteProjects(shell.value.role))))
const confirmingDelete = ref(false)
async function confirmDelete() {
  const current = doc.value
  if (!current) {
    return
  }
  try {
    await remove.mutateAsync(current.id)
    deletedId = current.id
    toast.remove('doc-too-long')
    toast.add({ title: `Deleted ${current.title}`, icon: 'i-lucide-trash-2' })
    await navigateTo(project.value ? `/${slug.value}/project/${project.value.id}` : `/${slug.value}/docs`)
  } catch (cause) {
    toast.add({ title: `Could not delete ${current.title}`, description: errorOf(cause), color: 'error', icon: 'i-lucide-circle-alert' })
  } finally {
    confirmingDelete.value = false
  }
}

registerCommands('docs:detail', () => ({
  id: 'doc',
  label: 'Document',
  order: 4,
  items: doc.value
    ? [
        { id: 'doc-new-child', label: 'Add sub-document', icon: 'i-lucide-file-plus', onSelect: () => { creatingChild.value = true } },
        { id: 'doc-history', label: 'Show history', icon: 'i-lucide-history', onSelect: () => { historyOpen.value = true } },
        ...canDelete.value
          ? [{ id: 'doc-delete', label: `Delete ${doc.value.title}…`, icon: 'i-lucide-trash-2', onSelect: () => { confirmingDelete.value = true } }]
          : []
      ]
    : []
}))
</script>

<template>
  <UDashboardPanel id="doc">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <nav
            aria-label="Breadcrumb"
            class="flex min-w-0 items-center gap-1.5 text-small"
          >
            <NuxtLink
              v-if="project"
              :to="`/${slug}/project/${project.id}`"
              class="truncate text-muted hover:text-highlighted"
            >{{ project.name }}</NuxtLink>
            <NuxtLink
              v-else
              :to="`/${slug}/docs`"
              class="text-muted hover:text-highlighted"
            >Documents</NuxtLink>
            <template
              v-for="ancestor in ancestors"
              :key="ancestor.id"
            >
              <UIcon
                name="i-lucide-chevron-right"
                class="size-3.5 shrink-0 text-dimmed"
              />
              <NuxtLink
                :to="`/${slug}/doc/${ancestor.id}`"
                class="truncate text-muted hover:text-highlighted"
              >{{ ancestor.title }}</NuxtLink>
            </template>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <span class="truncate text-highlighted">{{ doc?.title }}</span>
          </nav>
        </template>
        <template #right>
          <UButton
            v-if="doc"
            icon="i-lucide-history"
            label="History"
            color="neutral"
            variant="ghost"
            size="sm"
            @click="historyOpen = true"
          />
          <UButton
            v-if="canDelete"
            icon="i-lucide-trash-2"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Delete document"
            @click="confirmingDelete = true"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <p
        v-if="error"
        class="py-12 text-center text-muted"
      >
        Document not found.
      </p>
      <div
        v-else-if="isPending || !doc"
        class="mx-auto w-full max-w-3xl space-y-3 py-8"
      >
        <USkeleton class="h-8 w-1/2" />
        <USkeleton class="h-40 w-full" />
      </div>
      <div
        v-else
        class="mx-auto w-full max-w-3xl space-y-4 py-8"
      >
        <div class="flex items-center gap-2">
          <DocKindIcon :kind="doc.kind" />
          <IssueTitleField
            :title="doc.title"
            label="Document title"
            :maxlength="DOC_TITLE_MAX"
            class="flex-1"
            @save="save({ title: $event })"
          />
        </div>
        <div class="flex flex-wrap items-center gap-2 text-mini text-muted">
          <USelect
            :model-value="doc.kind"
            :items="kinds"
            size="xs"
            aria-label="Kind"
            class="w-36"
            @update:model-value="save({ kind: $event as DocKind })"
          />
          <span>
            Edited {{ formatRelativeTime(doc.updatedAt) }} by {{ doc.updatedBy?.name ?? 'a former member' }}
          </span>
          <UBadge
            v-if="doc.updatedBy?.kind === 'agent'"
            label="Agent"
            icon="i-lucide-bot"
            size="sm"
            color="neutral"
            variant="subtle"
          />
        </div>
        <DocEditor
          v-model="body"
          class="-mx-8 min-h-40"
          @blur="saveBody"
        />

        <section
          aria-label="Sub-documents"
          class="border-t border-default pt-4"
        >
          <div class="flex items-center justify-between pb-2">
            <h2 class="text-small font-medium text-highlighted">
              Sub-documents
            </h2>
            <UButton
              icon="i-lucide-file-plus"
              label="Add sub-document"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="creatingChild = true"
            />
          </div>
          <DocTree
            v-if="children.length"
            :nodes="children"
          />
        </section>

        <DocComments
          :doc-id="doc.id"
          class="border-t border-default pt-4"
        />
      </div>

      <DocHistory
        v-if="doc"
        v-model:open="historyOpen"
        :doc="doc"
        @restore="restore"
      />
      <DocCreateModal
        v-if="doc"
        v-model:open="creatingChild"
        :project-id="doc.projectId"
        :parent-id="doc.id"
        @created="childId => navigateTo(`/${slug}/doc/${childId}`)"
      />
      <UModal
        v-model:open="confirmingDelete"
        :title="`Delete ${doc?.title}?`"
        description="Its revisions and comments are deleted with it. This can't be undone."
      >
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              label="Cancel"
              @click="confirmingDelete = false"
            />
            <UButton
              color="error"
              label="Delete document"
              :loading="remove.isLoading.value"
              @click="confirmDelete"
            />
          </div>
        </template>
      </UModal>
    </template>
  </UDashboardPanel>
</template>
