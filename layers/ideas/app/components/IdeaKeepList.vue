<script setup lang="ts">
/**
 * The keep cards waiting for a click (M4 S10). The Ideas page shows them under the deck, so they
 * outlive the card that was decided; the idea's panel shows its own (`ideaId`), and the page hides
 * those while that panel is open (`except`).
 */
const props = defineProps<{ ideaId?: string | null, except?: string | null }>()
const { offers } = useKeepOffers()
const shown = computed(() => offers.value.filter(offer =>
  (props.ideaId === undefined || props.ideaId === null || offer.ideaId === props.ideaId)
  && (props.except === undefined || props.except === null || offer.ideaId !== props.except)))
</script>

<template>
  <div
    v-if="shown.length"
    class="space-y-3"
  >
    <IdeaKeepCard
      v-for="offer in shown"
      :key="offer.proposalId"
      :offer="offer"
    />
  </div>
</template>
