<script setup>
// Stop for both composers (#686, owner): shown only while a turn runs. A disabled Stop at an idle
// prompt read as a control that was broken, so idle has no Stop at all. The button keeps its slot
// while hidden (visibility, not v-if): appearing at the start of a turn it would otherwise take its
// width from the model and account chips on a phone, which truncate, and their text jumped at
// every turn start and end. A hidden button is out of the tab order and the accessibility tree.
import { ref, watch } from 'vue'
const props = defineProps({ working: Boolean })
const button = ref(null)
// A focused Stop that hides at the turn's end would drop keyboard focus to the page body, and the
// next key press would go nowhere. The composer's text field is where the person continues. Runs
// before the render that hides and disables the button, while it still holds focus.
watch(() => props.working, (now, before) => {
  if (before && !now && button.value && document.activeElement === button.value)
    button.value.closest('.message-composer')?.querySelector('textarea')?.focus()
})
</script>
<template>
  <button ref="button" type="button" class="composer-stop" :class="{ idle: !working }" :aria-hidden="working ? undefined : 'true'"
    :tabindex="working ? undefined : -1" aria-label="Stop the agent" title="Stop the agent" :data-working="working ? 'true' : 'false'">
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" /></svg>
  </button>
</template>
<style scoped>
button.composer-stop { display: inline-flex; flex: none; align-items: center; justify-content: center; padding: 0; color: var(--danger); border-color: var(--border-3); }
button.composer-stop.idle { visibility: hidden; pointer-events: none; }
</style>
