<script setup>
// What an unattended session will do (#724). Before a schedule's first run there is no
// conversation to read it from, and auto approve may be on, so the stored task is shown where the
// session is looked at. Compact by default: the waiting notice and the details menu are permanent
// chrome, and every line they take is one the conversation does not get.
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  text: { type: String, required: true },
  lines: { type: Number, default: 3 }
})
const expanded = ref(false)
const overflowing = ref(false)
// Opened and still longer than its cap: the text scrolls by itself and needs to take focus, or the
// keyboard cannot reach its last lines (#728 review).
const scrolls = ref(false)
const body = ref(null)
const bodyId = `session-task-${Math.random().toString(36).slice(2, 10)}`

// Measured rather than guessed from the length: whether the lines hold the text depends on the
// width it gets, which differs between the notice, the menu and a phone.
function measure() {
  const el = body.value
  if (!el) return
  const over = el.scrollHeight > el.clientHeight + 1
  if (expanded.value) scrolls.value = over
  else { overflowing.value = over; scrolls.value = false }
}
let observer = null
onMounted(() => {
  measure()
  if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(measure); observer.observe(body.value) }
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.text, async () => { expanded.value = false; await nextTick(); measure() })
watch(expanded, async () => { await nextTick(); measure() })
</script>

<template>
  <div class="session-task" data-session-task>
    <span class="task-label">Task</span>
    <!-- data-menu-scrolls: inside the ⋯ menu the arrow keys then scroll this text instead of
         moving between the menu's items. -->
    <p :id="bodyId" ref="body" class="task-text" :class="{ clamped: !expanded }" :style="{ '--task-lines': lines }" data-session-task-text
      :tabindex="scrolls ? 0 : null" :role="scrolls ? 'region' : null" :aria-label="scrolls ? 'Task, full text' : null"
      :data-menu-scrolls="scrolls ? '' : null">{{ text }}</p>
    <div v-if="overflowing || expanded || $slots.default" class="task-actions">
      <button v-if="overflowing || expanded" type="button" class="task-more" :aria-expanded="expanded ? 'true' : 'false'"
        :aria-controls="bodyId" data-session-task-toggle @click="expanded = !expanded">{{ expanded ? 'Show less' : 'Show all' }}</button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.session-task { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.task-label { font-size: 11px; font-weight: 700; color: var(--muted-3); }
.task-text { margin: 0; font-size: 12px; line-height: 1.5; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
.task-text.clamped { display: -webkit-box; -webkit-line-clamp: var(--task-lines); -webkit-box-orient: vertical; overflow: hidden; }
/* Opened, a long task scrolls inside itself instead of pushing the work area off screen. */
.task-text:not(.clamped) { max-height: 40vh; overflow-y: auto; }
.task-text:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }
.task-actions { display: flex; flex-wrap: wrap; gap: 4px 16px; }
.task-more, .task-actions :slotted(button) { align-self: flex-start; min-height: 24px; padding: 0; border: none; background: none; color: var(--accent); font-size: 12px; text-decoration: underline; }
/* 44 px on touch (#699) without taking 44 px of the notice: the extra height overlaps the
   neighbouring lines through the negative margin, which nothing there needs to be tapped. */
@media (pointer: coarse), (max-width: 760px) {
  .task-more, .task-actions :slotted(button) { min-height: 44px; margin: -10px -4px; padding: 0 4px; }
}
</style>
