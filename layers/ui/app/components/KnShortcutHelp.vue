<script setup lang="ts">
// Keyboard shortcut help sheet (?): every shortcut that works on the current screen,
// built from the command registry plus the hints components register for their own keys.
const open = useShortcutHelpOpen()
const sections = useShortcutSheet()

registerCommands('ui:help', {
  id: 'ui:help',
  label: 'Help',
  order: 95,
  items: [{ id: 'help-shortcuts', label: 'Keyboard shortcuts', icon: 'i-lucide-keyboard', shortcut: '?', onSelect: () => { open.value = true } }]
})
</script>

<template>
  <UModal
    v-model:open="open"
    title="Keyboard shortcuts"
    description="Shortcuts available on this screen"
    :ui="{ content: 'max-w-2xl', body: 'sm:p-4' }"
  >
    <template #body>
      <div class="columns-1 sm:columns-2 gap-6">
        <section
          v-for="section in sections"
          :key="section.id"
          class="mb-5 break-inside-avoid"
        >
          <h3 class="mb-1.5 text-xs font-medium text-muted">
            {{ section.label }}
          </h3>
          <dl class="space-y-0.5">
            <div
              v-for="row in section.rows"
              :key="row.label"
              class="flex items-center justify-between gap-3 py-1 text-sm"
            >
              <dt class="text-default">
                {{ row.label }}
              </dt>
              <dd class="flex shrink-0 items-center gap-1">
                <template
                  v-for="(alternative, index) in row.keys"
                  :key="index"
                >
                  <span
                    v-if="index > 0"
                    class="text-xs text-dimmed"
                  >or</span>
                  <UKbd
                    v-for="key in alternative"
                    :key="key"
                    :value="key"
                  />
                </template>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </template>
  </UModal>
</template>
